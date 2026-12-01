# Sync to pi 1.7.0: retry tables re-synced (13 retryable patterns, overflow word boundary), devDeps bumped

The host pi moved 1.6.0 → 1.7.0 (npm latest, 2026-11-27), so this ADR records
the re-verification obligation from ADR 0009 and the sync pattern for the
1.7.0 series. pi 1.7.0 has **no breaking changes on this extension's import
surface**: the SDK typecheck gate (tsconfig `paths` mapped to the unpacked
1.7.0 packages) exits 0 with zero errors, and the full suite (455 tests)
passes against the installed 1.7.0. The behavior-relevant drift is again in
pi-ai's `dist/utils/retry.js` / `dist/utils/overflow.js`, where the
transcribed classification tables gained patterns under Fixed (semantic
changes hiding under Fixed, per the sync checklist), plus one overflow
pattern tightened with word boundaries.

## Decision

- **`retry.js` mirror gains thirteen retryable patterns, verbatim** from
  pi-ai 1.7.0 `dist/utils/retry.js`, each in upstream's position: the queue
  `"admission ceiling"`, Qwen/Codex `"rate increased too quickly"` (#12240),
  `525` added to the bounded HTTP status set (Cloudflare TLS-handshake
  failures), gateway `"provider.?(?:is.?)?temporarily.?unavailable"` (#12227,
  "temporarily" required), the Anthropic `'"type"\s*:\s*"api_error"'` event
  regex (HTTP 500 before streaming, event mid-stream), OpenRouter/Mistral
  `"provider finish_reason: error"` / `"provider stopped with: error"`,
  `"returned an empty response"` / `"stopped before completing the
  response"`, the SSE error-frame trio `"ended the response before it was
  complete"` / `"connection to the provider was reset"` / `"reported a
  failure while generating the response"` (#12227), and `"repeat the request
  later"`. **Behavior-affecting**: these provider failures previously ended
  the side-chat turn as final errors; they now retry with backoff, matching
  the main session (ADR 0013/0015's parity rationale).
- **`overflow.js` mirror tightens `request_too_large` with word boundaries,
  verbatim**: `/(?<![a-z0-9_])request_too_large(?![a-z0-9_])/i` (#12343,
  #12438), so an unrelated error code embedded in a longer identifier (e.g.
  `plugin_request_too_large`) no longer classifies as context overflow. For
  `classifyRetryable` alone the outcome is unchanged either way (both paths
  end the turn), but the table stays verbatim-transcribed per the fork's
  mirror contract.
- **Two upstream comment syncs** in the same tables (the
  `connection.?closed` and `stream disconnected before completion` comments
  reworded upstream; provenance kept verbatim).
- **Seams re-verified against the 1.7.0 dist** (the ADR 0009 upgrade
  obligation):
  - pi-tui `dist/word-navigation.js`, `dist/tui.js` (`resolveOverlayLayout`,
    `parseSizeValue`), `dist/keys.js`, `dist/utils.js`: **byte-identical** —
    the fork's word-navigation transcription (ADR 0017), overlay-layout
    mirror (ADR 0004), and inlined helpers are current.
  - pi-tui `dist/tui-alt-screen.js`: right-click-paste dedup extended from
    vscode to also Tabby (#12406) via a `terminalPastesOnRightClick()`
    TERM_PROGRAM check. **Not mirrored**: the fork's overlay-level right-click
    paste (issue #7) reads the clipboard and inserts via bracketed paste
    itself; on a Tabby terminal that also pastes on right-click, the fork's
    paste path has the same double-paste hazard — flagged for the adoption
    survey, not fixed in this sync.
  - pi-tui `dist/components/editor.js`: autocomplete apply/confirm extracted
    into `confirmAutocomplete()`/`applySelectedCompletion()` (protected/
    private; no public surface change) and prompt-history re-adds move to the
    most recent position instead of dropping consecutive duplicates — both
    reach the fork at runtime through its `Editor` use; not mirrored.
  - pi-coding-agent `dist/core/extensions/runner.js`: `getAllRegisteredTools`
    is still a prototype method (L417), so the runner patch (ADR 0009) still
    intercepts; `dist/core/sdk.js` `buildRequestOptions` (L193–203, the retry
    `??` chain L200–203) and `streamFn` (L261–262) are line-for-line
    unchanged from 1.6.0 — `provider-retry.ts`'s comment refs stay accurate.
  - pi-ai `dist/utils/retry.js` `sleep()` abort handling reworked (listener
    cleanup + reject instead of resolve-on-abort): the fork's own
    `sleep` (retry.ts) already matches the new semantics — no change.
  - pi-coding-agent `agent-session.js` `_isRetryableError` still checks
    overflow first, then retryable (L3149–3153) — `classifyRetryable`'s
    decision order is current. The new `isRecoverableLength` compact-and-retry
    branch (L2538–2548) belongs to the main session's compaction, which the
    fork does not have.
  - New public exports (pi-ai decision/image API types, pi-tui
    `program-resume`): additive, unused by the fork. pi-coding-agent 1.6.1/1.7.0
    setting removals (`showCacheMissNotices`, telemetry) do not touch the
    fork's `SettingsManager` use.
- **devDependencies bumped** `^1.6.0` → `^1.7.0` for all four
  `@earendil-works/pi-*` packages; `bun run typecheck` is green against
  1.7.0 (both the mapped-target gate and the repo gate after `bun install`)
  and the full suite passes (455 tests, +13 retryable fixture wordings for
  the new patterns).

## Considered options

- **Skip the new patterns (keep the 1.6.0 tables)** (rejected): the fork's
  tables must match pi verbatim ("照抄语义，不发明私有协议"); the additions
  are pi 1.7.0 deliberate fixes (#12206, #12227, #12240) and the fork's
  retry decision would otherwise diverge from the main session's.
- **Import `isContextOverflow`/`isRetryableAssistantError` from pi-ai instead
  of the transcribed tables** (rejected, same as ADRs 0010/0016): the D9 seam
  keeps the retry engine pi-runtime-free, driven by fakes in tests.
- **Adopt the Tabby/vscode right-click-paste dedup guard** (not adopted in
  this sync): the fork's paste path has the same double-paste hazard on
  terminals that paste on right-click; a local `TERM_PROGRAM` guard would
  mirror pi's unexported `terminalPastesOnRightClick()`. Left to the
  adoption survey for a deliberate decision — a sync commit carries only the
  parity re-sync.
- **Adopt `isRecoverableLength` semantics** (not adopted): the fork has no
  auto-compaction to retry into; a length-stop stays a final result there.

## Consequences

- Runtime behavior change (adopted): provider failures reading "admission
  ceiling", "rate increased too quickly", Cloudflare 525, "The provider is
  temporarily unavailable", Anthropic `api_error` events, OpenRouter/Mistral
  `finish_reason: "error"`, empty responses, SSE error frames, and "repeat
  the request later" now retry in the side chat's turn loop instead of
  ending the turn; verified at the `classifyRetryable` unit level (fixtures).
  End-to-end behavior in a live session `[NEEDS MANUAL VERIFICATION]`.
- README.md / README.zh-CN.md compatibility notes now pin pi 1.7.0.
- A release is warranted per the fork's sync-release convention; releases
  follow the repo's release flow, not this sync.
