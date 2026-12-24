import { describe, expect, test } from "bun:test";
import {
  classifyRetryable,
  runWithRetry,
  sleep,
  type RetryAttemptInfo,
  type RetryPolicy,
} from "../srcs/retry.ts";


const err = (errorMessage: string) => ({ stopReason: "error", errorMessage });
const ok = () => ({ stopReason: "stop", content: [] });
const aborted = (errorMessage = "cancelled") => ({
  stopReason: "aborted",
  errorMessage,
});

function fakeDelay(record: number[]): (ms: number) => Promise<void> {
  return async (ms) => {
    record.push(ms);
  };
}

interface RunOutcome {
  attempts: unknown[];
  delays: number[];
  notices: RetryAttemptInfo[];
  result: unknown;
}

async function run(
  results: unknown[],
  options: {
    policy?: Partial<RetryPolicy>;
    delay?: (ms: number, signal?: AbortSignal) => Promise<void>;
    signal?: AbortSignal;
    classify?: (result: unknown) => boolean;
  } = {},
): Promise<RunOutcome> {
  const attempts: unknown[] = [];
  const delays: number[] = [];
  const notices: RetryAttemptInfo[] = [];
  const result = await runWithRetry({
    attempt: async () => {
      const value =
        attempts.length < results.length
          ? results[attempts.length]
          : results[results.length - 1];
      attempts.push(value);
      return value;
    },
    classify: options.classify,
    delay: options.delay ?? fakeDelay(delays),
    signal: options.signal,
    onAttempt: (info) => {
      notices.push(info);
    },
    policy: {
      enabled: true,
      maxRetries: 3,
      baseDelayMs: 2000,
      ...options.policy,
    },
  });
  return { attempts, delays, notices, result };
}


describe("classifyRetryable", () => {
  test("transient provider errors are retryable (overloaded / rate limit / 5xx)", () => {
    const retryable = [
      "The model is overloaded, please try again later",
      "The model is currently experiencing high demand",
      "Selected model is at capacity",
      "waited 73.4s in queue, reaching this model's admission ceiling of 60s; retry after the hinted delay",
      "rate increased too quickly, please slow down",
      "server_busy",
      "servers are currently busy",
      "rate limit reached, slow down",
      "429 Too Many Requests",
      "500 Internal Server Error",
      "502 Bad Gateway",
      "503 Service Unavailable",
      "504 Gateway Timeout",
      "520 Cloudflare error",
      "524 A Timeout Occurred",
      "525 SSL Handshake Failed",
      "upstream service unavailable",
      "internal server error",
      "Provider returned error",
      "The upstream provider returned an error",
      "The service is temporarily unavailable",
      "The provider is temporarily unavailable. Retry shortly.",
      "Unable to forward upstream stream",
      "network error while talking to upstream",
      "connection refused",
      "connection lost",
      '{"type":"error","error":{"type":"api_error","message":"Connection closed."}}',
      '{"type":"error","error":{"type":"api_error","message":"Unable to complete this request right now. Please try again."}}',
      "fetch failed",
      "getaddrinfo ENOTFOUND api.example.com",
      "read ECONNRESET",
      "write EPIPE",
      "connection reset by peer",
      "socket hang up",
      "timed out",
      "request timeout",
      "websocket closed unexpectedly",
      "websocket_connection_limit_reached",
      "Responses websocket connection limit reached",
      "stream ended before message_stop",
      "provider finish_reason: error",
      "provider stopped with: error",
      "provider stopped with: malformed_response",
      "schema_enforcement_failed",
      "Throttling error: Too many tokens, please wait before trying again.",
      "Provider returned an empty response",
      "Upstream error from Relace: The model stopped before completing the response.",
      "stream disconnected before completion: stream closed before response.completed",
      "Claude Code's stream from Anthropic was cut short after the reply had begun",
      "The provider ended the response before it was complete.",
      "connection to the provider was reset",
      "reported a failure while generating the response",
      "upstream request failed",
      "upstream_stream_read_error",
      "stream was interrupted",
      "http/2 stream failed",
      "upstream_error: upstream SSE stream failed",
      "request to https://oauth2.googleapis.com/token failed, reason: connect ETIMEDOUT",
      "pending stream has been canceled",
      "Unable to process request. Repeat the request later.",
    ];
    for (const message of retryable) {
      expect(classifyRetryable(err(message))).toBe(true);
    }
  });

  test("status codes embedded in longer numbers/words are not retryable (#11057)", () => {
    // retry.js bounds status codes with (?<![a-z0-9])...(?![a-z0-9])
    // so a request id or byte count no longer false-matches a status code.
    for (const message of [
      "4291",
      "HTTP 5000 error",
      "error code 50213",
      "bytes=504123",
      "task-520x",
    ]) {
      expect(classifyRetryable(err(message))).toBe(false);
    }
    expect(classifyRetryable(err("429 Too Many Requests"))).toBe(true);
    expect(classifyRetryable(err("500 Internal Server Error"))).toBe(true);
  });

  test("quota / billing exhaustion is not retryable", () => {
    const nonRetryable = [
      "insufficient_quota",
      "quota exceeded for this month",
      "out of budget",
      "billing error on your account",
      "Monthly usage limit reached",
      "GoUsageLimitError: free tier exhausted",
      "subscription_sharing_usage_limit_exceeded",
      "subscription_sharing_workplace_individual_usage_limit_exceeded",
      '{"error":{"code":"1308","message":"Your account has reached its usage limit"}}',
      '{"code":1308,"message":"usage limit reached"}',
      "You have reached your monthly Google AI Ultra allowance",
      "Monthly Google AI Ultra allowance reached",
      "429 model gemini-4-hydrogen is not available on the Google AI Ultra plan",
    ];
    for (const message of nonRetryable) {
      expect(classifyRetryable(err(message))).toBe(false);
    }
  });

  test("context overflow is not retryable", () => {
    const overflow = [
      "prompt is too long: 213462 tokens > 200000 maximum",
      "prompt too long",
      "Prompt too long",
      '{"code":"1261","message":"Prompt too long"}',
      "413 {\"error\":{\"type\":\"request_too_large\"}}",
      "Your input exceeds the context window of this model",
      "Requested token count exceeds the model's maximum context length of 131072 tokens",
      "The input token count (1196265) exceeds the maximum number of tokens allowed",
      "This model's maximum prompt length is 131072 but the request contains 537812 tokens",
      "Please reduce the length of the messages or completion",
      "This endpoint's maximum context length is 200000 tokens. However, you requested about 250000 tokens",
      "prompt token count of 99999 exceeds the limit of 200000",
      "the request exceeds the available context size",
      "too many tokens for the context window",
      "token limit exceeded",
      "context length exceeded",
      "invalid params, context window exceeds limit",
      "litellm.ContextWindowExceededError: Context Window exceeded for given call.",
      "Prompt has 300000 tokens, but the configured context size is 200000 tokens",
      '{"code":"1261","message":"Prompt exceeds max length"}',
      "Prompt exceeds max length",
    ];
    for (const message of overflow) {
      expect(classifyRetryable(err(message))).toBe(false);
    }
  });

  test("z.ai bare wording via an Error normalization path is never retried", () => {
    expect(classifyRetryable(new Error("Prompt too long"))).toBe(false);
    expect(classifyRetryable(new Error('{"code":"1261","message":"Prompt too long"}'))).toBe(false);
  });

  test("overflow wording wins over retryable wording (checked first, pi order)", () => {
    for (const message of [
      "Prompt too long, 500 Internal Server Error",
      "500 Internal Server Error: Prompt too long",
      "prompt is too long: 500 (retry your request)",
    ]) {
      expect(classifyRetryable(err(message))).toBe(false);
    }
  });

  test("rate-limit text is excluded from overflow detection (NON_OVERFLOW)", () => {
    expect(
      classifyRetryable(
        err("429 Too Many Requests: token limit exceeded, please retry your request"),
      ),
    ).toBe(true);
  });

  test("aborted and non-error results are never retryable", () => {
    expect(classifyRetryable(aborted())).toBe(false);
    expect(classifyRetryable(ok())).toBe(false);
    expect(classifyRetryable({ stopReason: "length", errorMessage: "x" })).toBe(
      false,
    );
    expect(classifyRetryable({ stopReason: "toolUse" })).toBe(false);
  });

  test("an error result without an errorMessage is not retryable", () => {
    expect(classifyRetryable({ stopReason: "error" })).toBe(false);
    expect(classifyRetryable(err(""))).toBe(false);
  });

  test("nullish and shapeless inputs are not retryable", () => {
    expect(classifyRetryable(null)).toBe(false);
    expect(classifyRetryable(undefined)).toBe(false);
    expect(classifyRetryable({})).toBe(false);
  });

  test("an Error or a plain string is normalized to an error message", () => {
    expect(classifyRetryable(new Error("service unavailable"))).toBe(true);
    expect(classifyRetryable("rate limit exceeded")).toBe(true);
    expect(classifyRetryable(new Error("prompt is too long"))).toBe(false);
    expect(classifyRetryable(new Error("auth failed"))).toBe(false);
  });

  test("silent overflow via usage + contextWindow is excluded (parity with pi)", () => {
    const silentOverflow = {
      stopReason: "stop",
      usage: { input: 200000, cacheRead: 0, output: 0 },
    };
    expect(classifyRetryable(silentOverflow, 128000)).toBe(false);
    expect(classifyRetryable(silentOverflow)).toBe(false);
  });
});

describe("runWithRetry with the real classifier", () => {
  const classify = (result: unknown) =>
    classifyRetryable(result as Parameters<typeof classifyRetryable>[0], 0);

  test("Zhipu 1308 ends the turn after one attempt", async () => {
    const outcome = await run(
      [err('{"code":1308,"message":"usage limit reached"}')],
      { classify },
    );
    expect(outcome.attempts).toHaveLength(1);
    expect(outcome.delays).toEqual([]);
  });

  test("LiteLLM context overflow ends the turn after one attempt", async () => {
    const outcome = await run(
      [
        err(
          "litellm.ContextWindowExceededError: Context Window exceeded for given call.",
        ),
      ],
      { classify },
    );
    expect(outcome.attempts).toHaveLength(1);
    expect(outcome.delays).toEqual([]);
  });

  test("retryable wording still retries up to the cap", async () => {
    const outcome = await run([err("The model is overloaded")], { classify });
    expect(outcome.attempts).toHaveLength(4);
    expect(outcome.delays).toEqual([2000, 4000, 8000]);
  });
});


describe("runWithRetry", () => {
  test("success on the first attempt: no backoff, no status", async () => {
    const success = ok();
    const outcome = await run([success]);
    expect(outcome.result).toBe(success);
    expect(outcome.attempts).toHaveLength(1);
    expect(outcome.delays).toEqual([]);
    expect(outcome.notices).toEqual([]);
  });

  test("a non-retryable failure returns immediately", async () => {
    const overflow = err("prompt is too long: 300000 tokens > 200000 maximum");
    const outcome = await run([overflow]);
    expect(outcome.result).toBe(overflow);
    expect(outcome.attempts).toHaveLength(1);
    expect(outcome.delays).toEqual([]);
    expect(outcome.notices).toEqual([]);
  });

  test("an aborted result is terminal and never retried", async () => {
    const outcome = await run([aborted()]);
    expect((outcome.result as { stopReason?: string }).stopReason).toBe("aborted");
    expect(outcome.attempts).toHaveLength(1);
    expect(outcome.delays).toEqual([]);
  });

  test("retryable failures retry with exponential backoff, then succeed", async () => {
    const f1 = err("overloaded");
    const f2 = err("503 Service Unavailable");
    const success = ok();
    const outcome = await run([f1, f2, success], {
      policy: { baseDelayMs: 1000 },
    });
    expect(outcome.result).toBe(success);
    expect(outcome.attempts).toEqual([f1, f2, success]);
    expect(outcome.delays).toEqual([1000, 2000]);
    expect(outcome.notices.map((n) => n.attempt)).toEqual([1, 2]);
    expect(outcome.notices.map((n) => n.maxAttempts)).toEqual([3, 3]);
    expect(outcome.notices.map((n) => n.delayMs)).toEqual([1000, 2000]);
    expect(outcome.notices.map((n) => n.errorMessage)).toEqual([
      "overloaded",
      "503 Service Unavailable",
    ]);
  });

  test("budget exhausted returns the final error", async () => {
    const f = err("overloaded");
    const outcome = await run([f], { policy: { maxRetries: 3, baseDelayMs: 1000 } });
    expect(outcome.attempts).toHaveLength(4);
    expect(outcome.result).toBe(f);
    expect(outcome.delays).toEqual([1000, 2000, 4000]);
    expect(outcome.notices).toHaveLength(3);
  });

  test("backoff is capped at maxAgentDelayMs", async () => {
    const f = err("overloaded");
    const outcome = await run([f], {
      policy: { maxRetries: 5, baseDelayMs: 1000, maxAgentDelayMs: 2000 },
    });
    expect(outcome.delays).toEqual([1000, 2000, 2000, 2000, 2000]);
    expect(outcome.notices.map((n) => n.delayMs)).toEqual([1000, 2000, 2000, 2000, 2000]);
  });

  test("backoff defaults to the 60s ceiling without maxAgentDelayMs", async () => {
    const f = err("overloaded");
    const outcome = await run([f], {
      policy: { maxRetries: 2, baseDelayMs: 1_000_000 },
    });
    expect(outcome.delays).toEqual([60000, 60000]);
  });

  test("cancel during the backoff wait returns the last error without more attempts", async () => {
    const ctrl = new AbortController();
    const f = err("overloaded");
    const outcome = await run([f], {
      signal: ctrl.signal,
      delay: async () => {
        ctrl.abort();
      },
    });
    expect(outcome.result).toBe(f);
    expect(outcome.attempts).toHaveLength(1);
    expect(outcome.notices).toHaveLength(1);
  });

  test("a pre-aborted signal still lets the first attempt run (cancel owns the wait, not the turn)", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const f = err("overloaded");
    const outcome = await run([f], { signal: ctrl.signal });
    expect(outcome.attempts).toHaveLength(1);
    expect(outcome.result).toBe(f);
    expect(outcome.delays).toEqual([]);
  });

  test("an injected classifier makes the loop shape-agnostic", async () => {
    const outcome = await run(["retryable", "retryable", "done"], {
      classify: (result) => result === "retryable",
      policy: { maxRetries: 5, baseDelayMs: 10 },
    });
    expect(outcome.result).toBe("done");
    expect(outcome.attempts).toEqual(["retryable", "retryable", "done"]);
    expect(outcome.delays).toEqual([10, 20]);
  });

  test("enabled=false runs a single attempt with zero overhead", async () => {
    const f = err("overloaded");
    const outcome = await run([f], {
      policy: { enabled: false },
      classify: () => {
        throw new Error("classify must not run when retry is disabled");
      },
      delay: () => {
        throw new Error("delay must not run when retry is disabled");
      },
    });
    expect(outcome.attempts).toHaveLength(1);
    expect(outcome.result).toBe(f);
    expect(outcome.notices).toEqual([]);
  });

  test("a delay rejection that is not an abort propagates", async () => {
    await expect(
      run([err("overloaded")], {
        delay: async () => {
          throw new Error("clock exploded");
        },
      }),
    ).rejects.toThrow("clock exploded");
  });
});


describe("sleep", () => {
  test("resolves after its delay", async () => {
    const start = Date.now();
    await sleep(5);
    expect(Date.now() - start).toBeGreaterThanOrEqual(4);
  });

  test("rejects when the signal aborts before the delay elapses", async () => {
    const ctrl = new AbortController();
    const pending = sleep(60_000, ctrl.signal);
    ctrl.abort();
    await expect(pending).rejects.toThrow();
  });

  test("rejects immediately when the signal is already aborted", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(sleep(60_000, ctrl.signal)).rejects.toThrow();
  });
});
