# Sync to pi 1.11.0: retryable schema pattern re-synced, seam line refs updated, devDeps bumped

The host pi moved 1.9.0 → 1.11.0 (npm `dist-tags.latest`, cross-checked
against GitHub release `v1.11.0`), so this ADR records the re-verification
obligation from ADR 0009 for the 1.11.0 series. pi 1.10.0 has one breaking
change (the codemode tool's `reachesTools` no longer returns tools) that does
not touch this extension's surface: the fork registers commands, not codemode
tools. pi 1.11.0 has no Breaking Changes section. The real typecheck gate and
the full test suite both exit 0 against the target packages.

## Decision

- **`retry.js` retryable table gains one pattern, verbatim** from pi-ai 1.11.0
  `dist/utils/retry.js`: `schema_enforcement_failed`. Claude 5.6+ output that
  never matched a strict schema sends this stop reason; the request itself is
  valid and a new attempt can succeed. **Behavior-affecting**: such an
  assistant error previously ended the side-chat turn and now retries with
  backoff, matching the main session (ADR 0013 parity rationale).
- **`overflow.js` mirror unchanged, verbatim in sync**: pi-ai `dist/utils/overflow.js`
  is byte-identical between 1.9.0 and 1.11.0; the fork's intentional extra
  `no body` rule (ADR 0007) remains the only deviation.
- **Seams re-verified against the 1.11.0 dist** (ADR 0009 upgrade obligation):
  - pi-tui `dist/tui.js` `resolveOverlayLayout` and `parseSizeValue` are
    byte-identical to 1.9.0; the overlay-layout mirror (ADR 0004) stays
    current. Their line numbers shifted, so the comments in
    `srcs/overlay-layout.ts` now cite `resolveOverlayLayout` at L1345/L1353
    and the `maxHeight` clamp at L1349-1350.
  - pi-tui `dist/word-navigation.js` is byte-identical to 1.9.0; the local
    transcription (ADR 0017) stays current.
  - pi-tui changed files are `autocomplete.js`, `components/box.js`,
    `components/editor.js`, `components/markdown.js`,
    `components/scroll-view.js`, `components/spacer.js`, `fuzzy.js`,
    `tui-main-screen.js`, `tui.js`, `undo-stack.js`, `utils.js` (no removed
    files) — upstream rendering/perf/autocomplete fixes on the public entry;
    no API used by the fork changed.
  - pi-agent-core root entry types are unchanged; no API used by the fork changed.
  - pi-coding-agent `dist/core/extensions/runner.js` `getAllRegisteredTools`
    is still a prototype method (L418), so the runner patch (ADR 0009) still
    intercepts.
  - pi-coding-agent `dist/core/sdk.js`: `buildRequestOptions` now spans
    L185-204 (retry chain L192-195, `identity` L197) and `streamFn` L256-257;
    the fork's provider-retry `??` order still matches, comments updated.
  - pi-coding-agent `dist/core/agent-session.js` `_isRetryableError`
    (L3238-3244) still checks context overflow before the retryable table,
    matching `classifyRetryable` order.
- **Adoption survey**: changed non-breaking entries in 1.10.0/1.11.0 (new
  `ModelRuntime.dispose()`, `ToolDefinition.directCallError`, provider
  classifier/image API fields, `pi.registerPendingNamespace`,
  `markdown.showLinkUrls`, path normalization) do not touch surface the fork
  uses; no candidate adopted.

## Consequences

- Runtime behavior change: an assistant error containing
  `schema_enforcement_failed` now retries in the side chat instead of ending
  the turn; verified at the `classifyRetryable` unit level (fixture added).
  Live behavior `[NEEDS MANUAL VERIFICATION]`.
- Type-only/comment changes: seam line references updated; no runtime effect.
- README.md / README.zh-CN.md compatibility notes now pin pi 1.11.0;
  devDependencies bumped to `^1.11.0` and `bun.lock` refreshed.
- Suite state: `bun run typecheck` exits 0; `bun run test` 468 pass, 0 fail,
  0 skip (21 files). Import surface verified against 1.11.0 `exports` maps
  and `dist` files (deep import `dist/word-navigation.js` present; pi-tui has
  no `exports` map).
- A release is warranted per the fork's sync-release convention; releases
  follow the repo's release flow, not this sync.
