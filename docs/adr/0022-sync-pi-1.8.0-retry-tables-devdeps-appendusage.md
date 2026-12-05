# Sync to pi 1.8.0: retry/overflow tables re-synced, devDeps bumped, `pi.appendUsage()` adopted

The host pi moved 1.7.0 → 1.8.0 (npm latest), so this ADR records the
re-verification obligation from ADR 0009 and the sync pattern for the 1.8.0
series. pi 1.8.0 has **no breaking changes on this extension's import
surface**: the SDK typecheck gate exits 0 and the full suite passes against the
installed 1.8.0. The behavior-relevant drift is in pi-ai's
`dist/utils/retry.js` / `dist/utils/overflow.js`, where three retryable
patterns and one overflow pattern were added under Fixed/Added (semantic
changes hiding under Fixed, per the sync checklist).

## Decision

- **`retry.js` mirror gains three retryable patterns, verbatim** from pi-ai
  1.8.0 `dist/utils/retry.js`, each in upstream's position: `"^throttling
  error:"` (Bedrock `ThrottlingException` prefix from `formatBedrockError`),
  `"upstream.?sse.?stream.?failed"` (#12605, e.g. `upstream_error: upstream
  SSE stream failed`), and `"provider stopped with: malformed_response"`
  (#12622, Gemini's transient `MALFORMED_RESPONSE` stop on the native
  google-generative-ai / google-vertex adapters). **Behavior-affecting**: these
  provider failures previously ended the side-chat turn as final errors; they
  now retry with backoff, matching the main session (ADR 0013/0015 parity
  rationale).
- **`overflow.js` mirror gains one overflow pattern, verbatim**:
  `/decoded body exceeds \d+ bytes/i` (OpenCode Go request byte-size limit,
  sent as HTTP 400). Not observable through `classifyRetryable`, which maps
  both "overflow" and "not retryable" to `false`; mirrored for the transcription
  contract only.
- **`pi.appendUsage()` adopted** (the 1.8.0 adoption-survey item): the fork's
  in-memory session carries assistant-message usage nowhere the main session
  can see it, so the side chat's tokens/cost stayed out of the footer and
  session totals. `ForkTurnRunnerOptions.onUsage` fires on each fork-produced
  assistant `message_end` with `{provider, model: responseModel ?? model,
  usage}`; `SideChatOverlayOptions.onUsage` passes it through; `index.ts` wires
  `pi.appendUsage({ kind: "btw", ...record })`. The record reports **every**
  assistant message, errored/aborted included, because pi's own accounting sums
  all of them (`getSessionStats`, `getUsageCostBreakdown`); `responseModel` is
  folded into `model` because pi's cost breakdown attributes by
  `responseModel ?? model` (an OpenRouter `auto` request therefore bills to the
  model that actually served it). `ForkUsageRecord` mirrors the three fields via
  `Extract<AgentMessage, {role: "assistant"}>` instead of importing
  `UsageRecord`: the D9 seam keeps the runner free of pi-runtime imports.
- **Seams re-verified against the 1.8.0 dist** (the ADR 0009 upgrade
  obligation):
  - pi-tui `dist/tui.js` (`resolveOverlayLayout`, `parseSizeValue`),
    `dist/utils.js`, `dist/word-navigation.js`: **byte-identical** to 1.7.0 —
    the overlay-layout mirror (ADR 0004) and the word-navigation transcription
    (ADR 0017) are current.
  - pi-tui `dist/keys.js`: control-character handling now covers DEL and the C1
    range through a new `isControlCodepoint()`; `dist/components/editor.js`
    drops its `shift+backspace` / `shift+delete` fallbacks (the keymap decides).
    Both reach the fork through its public `Editor` / `matchesKey` use; not
    mirrored.
  - pi-coding-agent `dist/core/extensions/runner.js`: `getAllRegisteredTools`
    is still a prototype method (L418), so the runner patch (ADR 0009) still
    intercepts. `dist/core/sdk.js` `buildRequestOptions` (L193–203, the retry
    `??` chain L200–203) and `streamFn` (L261–262) are unchanged from 1.7.0 —
    `provider-retry.ts`'s comment refs stay accurate.
  - pi-coding-agent `agent-session.js` `_isRetryableError` (L3183–3187) still
    checks overflow first, then retryable — `classifyRetryable`'s decision order
    is current.
- **devDependencies bumped** `^1.7.0` → `^1.8.0` for all four
  `@earendil-works/pi-*` packages; `bun run typecheck` is green against 1.8.0
  and the full suite passes (465 tests, +3 retryable fixture wordings, +4
  usage-reporting fixtures).

## Considered options

- **Skip the new retry/overflow patterns (keep the 1.7.0 tables)** (rejected):
  the fork's tables must match pi verbatim ("照抄语义，不发明私有协议"); the
  additions are pi 1.8.0 deliberate fixes (#12605, #12622) and the fork's retry
  decision would otherwise diverge from the main session's.
- **Import `isContextOverflow` / `isRetryableAssistantError` from pi-ai instead
  of the transcribed tables** (rejected, same as ADRs 0010/0016): the D9 seam
  keeps the retry engine pi-runtime-free, driven by fakes in tests.
- **Write the usage record through the fork's own `SessionManager`** (rejected):
  the fork's session is in-memory and discarded on close, so its usage entries
  never reach the main session's totals; `appendUsage` is the API built for
  exactly this.
- **Report only successful assistant messages** (rejected): pi's
  `getSessionStats` adds every assistant message's `usage` without filtering on
  `stopReason`, so a partial response costs real tokens in the main session and
  must be counted the same way here.

## Consequences

- Runtime behavior change (adopted): provider failures reading "Throttling
  error:", an upstream SSE stream failure, or Gemini's
  `provider stopped with: malformed_response` now retry in the side chat's turn
  loop instead of ending the turn; verified at the `classifyRetryable` unit
  level (fixtures). End-to-end behavior in a live session
  `[NEEDS MANUAL VERIFICATION]`.
- Side-chat tokens and cost now appear in the main session's footer totals and
  `/session` breakdown under the `btw` usage kind; the numbers grow (expected).
  Live-session confirmation `[NEEDS MANUAL VERIFICATION]`.
- README.md / README.zh-CN.md compatibility notes now pin pi 1.8.0.
- A release is warranted per the fork's sync-release convention; releases
  follow the repo's release flow, not this sync.
