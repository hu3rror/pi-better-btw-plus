/**
 * Turn-level retry engine (issue #6, D9 seam): the classifier and the
 * injectable retry loop the fork's turn cycle wraps around `agent.prompt()`.
 *
 * The engine mirrors pi's turn retry semantics verbatim — the classification
 * tables are copied here (with their source annotations) rather than imported
 * so the engine stays a pure, pi-runtime-free module driven by fakes in
 * tests — "照抄语义，不发明私有协议". Table re-syncs against pi are
 * recorded in the ADR trail (docs/adr/).
 *
 * The loop is fully injected so tests drive it with a fake agent (scripted
 * attempt results) and a fake clock (recorded delays); the engine itself has
 * no overlay / TUI / pi-runtime dependency.
 */
import type { ProviderRetrySettings } from "./provider-retry.ts";

/** Assistant-message-shaped failure the classifier accepts (pi's message shape). */
export interface RetryableFailure {
  stopReason?: string;
  errorMessage?: string;
  usage?: { input?: number; output?: number; cacheRead?: number };
}


/** Non-retryable provider limit / billing exhaustion patterns (pi retry.js). */
function buildProviderErrorPattern(patterns: string[]): RegExp {
  return new RegExp(patterns.join("|"), "i");
}

const NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN = buildProviderErrorPattern([
  // OpenCode Go/free-tier limits returned as 429 JSON error types by OpenCode's
  // Zen API. These are subscription/account limits, not transient throttles.
  "GoUsageLimitError",
  "FreeUsageLimitError",
  // OpenCode Go subscription-limit text asks users to enable available-balance
  // usage after rolling/weekly/monthly limits are reached.
  "Monthly usage limit reached",
  "available balance",
  // Generic quota/budget/billing exhaustion. `insufficient_quota` is OpenAI's
  // quota/billing error code; the other strings cover common gateway wording.
  "insufficient_quota",
  "out of budget",
  "quota exceeded",
  "billing",
  // Sign in with ChatGPT: the subscription's shared usage limit, which resets
  // after hours rather than seconds.
  "subscription_sharing_usage_limit_exceeded",
  // Sign in with ChatGPT on a ChatGPT Business plan: a
  // usage limit set by the workspace admin. Only the admin can raise it.
  "subscription_sharing_workplace_individual_usage_limit_exceeded",
  // Zhipu/Z.ai (open.bigmodel.cn) error code 1308: the plan's usage limit is
  // reached, sent as HTTP 429. It resets after hours, not seconds (#11537).
  '"code"\\s*:\\s*"?1308(?![0-9])',
  // Google AI Ultra plan: the monthly allowance shared by all plan models, and
  // a model the plan does not include (a 429 with a limit of zero). The first
  // is Google's own allowance text; the others are hints
  // api/google-interactions-errors.ts adds to Google's text, which may read
  // "429 ... rate limit exceeded".
  "reached (?:your monthly|today's) .*?(?:allowance|limit)",
  "Monthly Google AI Ultra allowance reached",
  "is not available on the Google AI Ultra plan",
]);

const RETRYABLE_PROVIDER_ERROR_PATTERN = buildProviderErrorPattern([
  // Generic provider load, HTTP status, and server-side transient failures.
  "overloaded",
  // "server_busy" / "servers are currently busy" provider errors
  // are retried instead of ending the turn (issue #10543).
  "server_busy",
  "servers are currently busy",
  "currently experiencing high demand",
  // "Selected model is at capacity" provider errors are retried
  // instead of ending the turn (issue #10278).
  "model is at capacity",
  // A request that waited too long in the provider's queue, e.g. sference's "waited 73.4s in
  // queue, reaching this model's admission ceiling of 60s; retry after the hinted delay".
  "admission ceiling",
  "rate.?limit",
  "too many requests",
  // formatBedrockError uses this prefix for ThrottlingException.
  "^throttling error:",
  // OpenAI 429 `slow_down` (Codex) and Alibaba Qwen throttle wording (#12240, #2952).
  "rate increased too quickly",
  // Status codes must not be part of a longer word or number, e.g. a request
  // id or byte count (#11057). 520, 524 and 525 are Cloudflare's: an unknown
  // error, a timeout, and a failed TLS handshake between Cloudflare and the
  // provider's origin, usually while it restarts.
  "(?<![a-z0-9])(?:429|500|502|503|504|520|524|525)(?![a-z0-9])",
  // Also matches "The service is temporarily unavailable" (#10965).
  "service.?(?:is.?)?(?:temporarily.?)?unavailable",
  // Gateway wording such as "The provider is temporarily unavailable. Retry shortly." (#12227).
  // "temporarily" is required: a plain "provider unavailable" is often a lasting routing error.
  "provider.?(?:is.?)?temporarily.?unavailable",
  "server.?error",
  "internal.?error",
  // Wrapper/provider text for transient upstream failures, including OpenRouter
  // "Provider returned error" responses (#2264) and gateway wording such as
  // "The upstream provider returned an error" (#10842).
  "provider.?returned.?(?:an.?)?error",
  // Anthropic's internal error, which it sends as HTTP 500 before streaming and as an event
  // without a status once the stream has started, e.g. {"type":"error","error":{"type":
  // "api_error","message":"Unable to complete this request right now. Please try again."}}.
  // Gateways that copy Anthropic's format use it for their own upstream failures as well.
  '"type"\\s*:\\s*"api_error"',
  "exceeded request buffer limit while retrying upstream",
  // Gateway failure relaying the upstream response stream, sent as an OpenAI
  // Responses `response.failed` event without an error code (#10920).
  "unable to forward upstream",
  // Other gateway upstream failures relayed as `response.failed` error codes
  // (#10920).
  "upstream.?request.?failed",
  "upstream_stream_read_error",
  "stream was interrupted",
  "http/?2 stream failed",
  // e.g. "upstream_error: upstream SSE stream failed" (#12605).
  "upstream.?sse.?stream.?failed",
  // Network, proxy, and fetch transport failures. This includes OpenAI Codex
  // raw-fetch failures such as "upstream connect", "connection refused", and
  // "reset before headers" (#733), plus OpenRouter connection drops (#3317).
  "network.?error",
  "connection.?error",
  "connection.?refused",
  "connection.?lost",
  // A gateway's mid-stream drop, e.g. "Connection closed." (#12064).
  "connection.?closed",
  "other side closed",
  "fetch failed",
  // node-fetch system errors, e.g. the Google ADC OAuth token refresh used by
  // google-vertex. The reason is often empty (#10996).
  "request to \\S+ failed, reason:",
  "getaddrinfo",
  // Bare Node socket error codes, e.g. "read ECONNRESET", "write EPIPE", or
  // "connect ETIMEDOUT 1.2.3.4:443" when a transport reports only the code (#12128).
  // The codes must not be part of a longer identifier.
  "(?<![a-z0-9_])(?:ECONNRESET|ECONNABORTED|ECONNREFUSED|ETIMEDOUT|EPIPE)(?![a-z0-9_])",
  "connection reset by peer",
  "ENOTFOUND",
  "EAI_AGAIN",
  "upstream.?connect",
  "reset before headers",
  "socket hang up",
  "socket connection was closed",
  "timed? out",
  "timeout",
  "terminated",
  // Claude 5.6 and later output that never matched a strict schema. The request is valid and a new
  // attempt can succeed; Anthropic's adapter also sends the session's preferred strict tools non-strict.
  "schema_enforcement_failed",
  // WebSocket transports can report close/error text instead of HTTP/fetch text.
  "websocket.?closed",
  "websocket.?error",
  // Codex 60-minute WebSocket lifetime limit, as code `websocket_connection_limit_reached` or as
  // text "Responses websocket connection limit reached". A retry opens a fresh connection (#12124).
  "websocket.?connection.?limit.?reached",
  // Premature stream endings from SDKs and transports. Anthropic can throw
  // "stream ended without ..." and "Anthropic stream ended before message_stop"
  // (#4433); Bedrock/Smithy can throw an HTTP/2 no-response error (#3594).
  "ended without",
  "stream ended before message_stop",
  "stream ended before a terminal response event",
  "http2 request did not get a response",
  // An OpenAI-compatible stream that ended with `finish_reason: "error"`, which OpenRouter
  // sends when its provider fails mid-stream; see `mapStopReason` in openai-completions.ts.
  "provider finish_reason: error",
  // Mistral's `finish_reason: "error"` for a transient server failure; see `mapChatStopReason`
  // in mistral-conversations.ts (#10487).
  "provider stopped with: error",
  // Gemini's transient `MALFORMED_RESPONSE` stop on native google-generative-ai and google-vertex
  // adapters (#12622).
  "provider stopped with: malformed_response",
  // OpenRouter: "Provider returned an empty response", and its wrapper for a provider that
  // gave up, e.g. "Upstream error from Relace: The model stopped before completing the response."
  "returned an empty response",
  "stopped before completing the response",
  // Codex CLI mid-stream disconnect, relayed by proxies that wrap the Codex CLI,
  // e.g. "stream disconnected before completion: stream closed before response.completed" (#11057).
  "stream disconnected before completion",
  // Magpie gateway relaying a dropped upstream Anthropic stream, e.g.
  // "Claude Code's stream from Anthropic was cut short after the reply had begun" (#11879).
  "cut short after the reply had begun",
  // Gateway mid-stream failures relayed as SSE `event: error` frames without a
  // status code, e.g. "The provider ended the response before it was complete." (#12227).
  "ended the response before it was complete",
  "connection to the provider was reset",
  "reported a failure while generating the response",
  // Node ERR_HTTP2_STREAM_CANCEL: the HTTP/2 session died before the request was
  // sent, e.g. after the Bedrock SDK's 5-minute session timeout (#10379).
  "pending stream has been canceled",
  // Provider-requested retry delay cap failures should flow through the outer
  // retry policy so callers can surface/abort the backoff (#1123).
  "retry delay",
  // Explicit retry guidance emitted mid-stream by OpenAI Responses and Bedrock
  // stream exceptions (#6019).
  "you can retry your request",
  "try your request again",
  "please retry your request",
  // recursive: "Unable to process request. Repeat the request later."
  "repeat the request later",
  // gRPC based providers (e.g. NVIDIA NIM)
  "ResourceExhausted",
  // Sign in with ChatGPT: usage or user data temporarily unavailable. Usage
  // failures can arrive mid-stream without an HTTP 503 in the message.
  "subscription_sharing_usage_unavailable",
  "subscription_sharing_user_unavailable",
]);

/**
 * Context-overflow error patterns (pi overflow.js). The engine reimplements
 * the fork's retry decision on top of these, so overflow never retries (it is
 * handled by compaction in the main session and shown as a final error here).
 */
const OVERFLOW_PATTERNS = [
  /prompt (?:is )?too long/i, // Anthropic + z.ai token overflow ("Prompt too long")
  /prompt exceeds max length/i, // z.ai CN endpoint token overflow
  /(?<![a-z0-9_])request_too_large(?![a-z0-9_])/i, // Anthropic request byte-size error code, not a longer identifier
  /decoded body exceeds \d+ bytes/i, // OpenCode Go request byte-size limit, sent as HTTP 400
  /input is too long for requested model/i, // Amazon Bedrock
  /exceeds the context window/i, // OpenAI (Completions & Responses API)
  /exceeds (?:the )?(?:model'?s )?maximum context length(?: of [\d,]+ tokens?|\s*\([\d,]+\))/i, // OpenAI-compatible proxies (LiteLLM)
  /context window exceeded/i, // LiteLLM pre-call check (ContextWindowExceededError)
  /input token count.*exceeds the maximum/i, // Google (Gemini)
  /maximum prompt length is \d+/i, // xAI (Grok)
  /reduce the length of the messages/i, // Groq
  /maximum context length is \d+ tokens/i, // OpenRouter (most backends)
  /exceeds (?:the )?maximum allowed input length of [\d,]+ tokens?/i, // OpenRouter/Poolside
  /input \(\d+ tokens\) is longer than the model'?s context length \(\d+ tokens\)/i, // Together AI
  /exceeds the limit of \d+/i, // GitHub Copilot
  /exceeds the available context size/i, // llama.cpp server
  /greater than the context length/i, // LM Studio
  /context window exceeds limit/i, // MiniMax
  /exceeded model token limit/i, // Kimi For Coding
  /too large for model with \d+ maximum context length/i, // Mistral
  /prompt has [\d,]+ tokens?, but the configured context size is [\d,]+ tokens?/i, // DS4 server
  /model_context_window_exceeded/i, // z.ai non-standard finish_reason surfaced as error text
  /prompt too long; exceeded (?:max )?context length/i, // Ollama explicit overflow error
  /range of input length should be/i, // DashScope / Qwen Token Plan
  /context[_ ]length[_ ]exceeded/i, // Generic fallback
  /too many tokens/i, // Generic fallback
  /token limit exceeded/i, // Generic fallback
  // HTTP 413 means request-size overflow regardless of provider or body text
  // (overflow.js): match raw SDK errors and formatProviderError's
  // prefix, not a status mentioned in the body.
  /^(?:[\w -]+ API error \(413\):|413(?:\s|:|$))/i,
  // Cerebras: 400/413 with no body. pi gates this on provider ===
  // "cerebras" (CEREBRAS_BODYLESS_OVERFLOW_PATTERN); the fork matches
  // unconditionally (ADR 0007) — a bodyless 400/413 never retries either way
  // (a bodyless 400 is neither overflow nor retryable in pi, so the
  // outcome is the same no-retry on either path).
  /^4(?:00|13)\s*(?:status code)?\s*\(no body\)/i,
];

/**
 * Non-overflow patterns excluded from overflow detection (pi overflow.js):
 * throttling/rate-limit text that would otherwise match an overflow pattern
 * (e.g. Bedrock "ThrottlingException: Too many tokens, please wait...").
 */
const NON_OVERFLOW_PATTERNS = [
  /^(Throttling error|Service unavailable):/i, // AWS Bedrock non-overflow errors
  /rate limit/i, // Generic rate limiting
  /too many requests/i, // Generic HTTP 429 style
];

export type RetryableInput = RetryableFailure | Error | string | null | undefined;

function toRetryableFailure(error: RetryableInput): RetryableFailure | null {
  if (error == null) return null;
  if (typeof error === "string") return { stopReason: "error", errorMessage: error };
  if (error instanceof Error) return { stopReason: "error", errorMessage: error.message };
  if (typeof error === "object") return error;
  return null;
}

/** isContextOverflow mirror (pi-ai dist/utils/overflow.js). */
function isContextOverflow(message: RetryableFailure, contextWindow?: number): boolean {
  if (message.stopReason === "error" && message.errorMessage) {
    const isNonOverflow = NON_OVERFLOW_PATTERNS.some((p) =>
      p.test(message.errorMessage as string),
    );
    if (
      !isNonOverflow &&
      OVERFLOW_PATTERNS.some((p) => p.test(message.errorMessage as string))
    ) {
      return true;
    }
  }
  // Case 2: silent overflow (z.ai style) — successful but usage exceeds context.
  if (contextWindow && message.stopReason === "stop") {
    const inputTokens = (message.usage?.input ?? 0) + (message.usage?.cacheRead ?? 0);
    if (inputTokens > contextWindow) return true;
  }
  // Case 3: length-stop overflow (Xiaomi MiMo style) — the server truncates
  // oversized input to fit the context window, leaving no room for output.
  if (contextWindow && message.stopReason === "length" && message.usage?.output === 0) {
    const inputTokens = (message.usage?.input ?? 0) + (message.usage?.cacheRead ?? 0);
    if (inputTokens >= contextWindow * 0.99) return true;
  }
  return false;
}

/** isRetryableAssistantError mirror (pi-ai dist/utils/retry.js). */
function isRetryableAssistantError(message: RetryableFailure): boolean {
  if (message.stopReason !== "error" || !message.errorMessage) return false;
  if (NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN.test(message.errorMessage)) return false;
  return RETRYABLE_PROVIDER_ERROR_PATTERN.test(message.errorMessage);
}

/**
 * Classify a failed turn as retryable, mirroring pi-coding-agent's
 * `agent-session` decision order (overflow branch first, then the
 * retryable branch): transient provider errors (overloaded / rate limit / 5xx /
 * transport) retry; context overflow, aborts, non-error stops, and
 * quota/billing exhaustion never do. Overflow wording wins when a message
 * also carries retryable wording — the overflow check runs first, exactly
 * like pi's agent-session overflow branch precedes the retryable branch.
 * When the caller knows the model's
 * context window it can be passed to also catch silent overflow (pi's
 * `isContextOverflow` cases 2/3); the fork's wiring binds it via the
 * injected `classify` when it is available.
 */
export function classifyRetryable(
  error: RetryableInput,
  contextWindow?: number,
): boolean {
  const failure = toRetryableFailure(error);
  if (!failure) return false;
  if (isContextOverflow(failure, contextWindow)) return false;
  return isRetryableAssistantError(failure);
}


export interface RetryPolicy {
  enabled: boolean;
  maxRetries: number;
  baseDelayMs: number;
  /**
   * Backoff ceiling (`retryDelayMs`): exponential delays are capped
   * here so long retry runs stay responsive; pi reads it from
   * `settings.retry.maxAgentDelayMs` and defaults to 60s
   * ({@link DEFAULT_MAX_AGENT_RETRY_DELAY_MS}).
   */
  maxAgentDelayMs?: number;
  /**
   * HTTP-layer retry knobs (`settings.retry.provider`, spec #20 D4): consumed
   * only by the overlay's stream assembly (injectProviderRetry) — pi's
   * streamSimple retries at the request layer before any assistant message
   * exists. The turn loop (runWithRetry) never reads this block.
   */
  provider?: ProviderRetrySettings;
}

export interface RetryAttemptInfo {
  /** Retry number, 1-based (the n-th retry after the original failed attempt). */
  attempt: number;
  maxAttempts: number;
  /** Backoff for this retry: `baseDelayMs * 2^(attempt-1)`, capped at
   * `maxAgentDelayMs` (default 60s). */
  delayMs: number;
  errorMessage: string;
}

export interface RunWithRetryOptions {
  /** Runs one turn attempt and resolves with its result (the fake agent in tests). */
  attempt: () => Promise<unknown>;
  /**
   * Retryability decision for a result; defaults to `classifyRetryable`.
   * Injected so tests can classify arbitrary shapes and the wiring can bind
   * the model's context window.
   */
  classify?: (result: unknown) => boolean;
  /**
   * Backoff sleep; injected for a fake clock. Defaults to {@link sleep}.
   * Must settle (resolve or reject) when `signal` aborts — the engine treats
   * an aborted signal after the wait as "stop retrying, return the last error".
   */
  delay?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Cancellation (Esc): interrupts the backoff wait. */
  signal?: AbortSignal;
  /** Called before each backoff wait (e.g. to render "Retrying (attempt n)…"). */
  onAttempt?: (info: RetryAttemptInfo) => void | Promise<void>;
  policy: RetryPolicy;
}

/** pi's DEFAULT_MAX_AGENT_RETRY_DELAY_MS: agent backoff ceiling when
 * `settings.retry` sets no maxAgentDelayMs. */
export const DEFAULT_MAX_AGENT_RETRY_DELAY_MS = 60_000;

/** Abortable setTimeout sleep, mirroring pi's retry sleep behavior. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function abortError(): Error {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function extractErrorMessage(result: unknown): string {
  if (
    typeof result === "object" &&
    result !== null &&
    "errorMessage" in result
  ) {
    const errorMessage = (result as { errorMessage?: unknown }).errorMessage;
    if (typeof errorMessage === "string" && errorMessage.length > 0) {
      return errorMessage;
    }
  }
  if (typeof result === "string" && result.length > 0) return result;
  if (result instanceof Error && result.message.length > 0) return result.message;
  return "Unknown error";
}

/**
 * Run one turn attempt with bounded retry, mirroring pi's turn retry loop
 * (`retryAssistantCall` + `_prepareRetry`):
 *
 * - A non-retryable result (success, abort, overflow, quota, …) returns as-is;
 * - a retryable failure retries up to `policy.maxRetries` times with
 *   `baseDelayMs * 2^(n-1)` backoff capped at `policy.maxAgentDelayMs`
 *   (default 60s, pi parity), emitting `onAttempt` before each wait;
 * - budget exhaustion returns the final error result unchanged;
 * - an aborted `signal` interrupts the backoff wait — an abort that lands
 *   before a wait is scheduled skips it entirely — and returns the last
 *   error result (so "Esc cancel" and "budget exhausted" are isomorphic —
 *   the wiring shows the final error either way);
 * - `policy.enabled === false` runs a single attempt with zero overhead
 *   (no classify / delay / onAttempt).
 *
 * A thrown rejection from `attempt` propagates to the caller (pi's stream
 * encodes failures as messages instead of throwing; the fork's wiring decides
 * how to surface its own throws).
 */
export async function runWithRetry(options: RunWithRetryOptions): Promise<unknown> {
  const { attempt, signal, onAttempt } = options;
  const policy = options.policy;
  const classify =
    options.classify ?? ((result: unknown) => classifyRetryable(result as RetryableInput));
  const delay = options.delay ?? sleep;

  const maxAttempts = policy.enabled ? (policy.maxRetries ?? 0) : 0;
  const baseDelayMs = policy.baseDelayMs ?? 0;

  let result: unknown = await attempt();
  let retryCount = 0;
  while (retryCount < maxAttempts && classify(result)) {
    // Esc may have fired between the failed attempt and this decision point:
    // skip scheduling a wait that would be interrupted immediately.
    if (signal?.aborted) return result;
    retryCount++;
    // retryDelayMs: exponential backoff with an overflow guard,
    // capped at maxAgentDelayMs (default 60s).
    const rawDelay = baseDelayMs * 2 ** (retryCount - 1);
    const safeDelay = Number.isSafeInteger(rawDelay) ? rawDelay : Number.MAX_SAFE_INTEGER;
    const delayMs = Math.min(safeDelay, policy.maxAgentDelayMs ?? DEFAULT_MAX_AGENT_RETRY_DELAY_MS);
    await onAttempt?.({
      attempt: retryCount,
      maxAttempts,
      delayMs,
      errorMessage: extractErrorMessage(result),
    });
    try {
      await delay(delayMs, signal);
    } catch (error) {
      if (signal?.aborted) return result;
      throw error;
    }
    if (signal?.aborted) return result;
    result = await attempt();
  }
  return result;
}
