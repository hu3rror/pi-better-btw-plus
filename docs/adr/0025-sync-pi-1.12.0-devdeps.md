# Sync to pi 1.12.0: no surface drift, devDeps bumped

The host pi moved 1.11.0 → 1.12.0 (npm `dist-tags.latest`,
cross-checked against GitHub release `v1.12.0`), so this ADR records the
re-verification obligation from ADR 0009 for the 1.12.0 series. pi 1.12.0
has no Breaking Changes section; its Changed and Fixed entries cover the
Radius MCP install description, Google AI Ultra sign-in error wording, a
`semver` 7.8.6 ReDoS fix, and the bash timeout message. None touch this
extension's surface.

## Decision

- **Mirrors unchanged, verbatim in sync**: pi-ai `dist/utils/retry.js`,
  `dist/utils/overflow.js`, and `dist/compat.js`/`.d.ts` are byte-identical
  between 1.11.0 and 1.12.0. The fork's retry/overflow tables and
  `clampThinkingLevel` use stay current.
- **Seams re-verified against the 1.12.0 dist** (ADR 0009 upgrade
  obligation):
  - pi-tui `dist/` is byte-identical to 1.11.0; `dist/tui.js`
    (`resolveOverlayLayout`, `parseSizeValue`) and
    `dist/word-navigation.js` keep the overlay-layout mirror (ADR 0004) and
    word-navigation transcription (ADR 0017) current; existing line
    references remain valid.
  - pi-agent-core `dist/` is byte-identical to 1.11.0.
  - pi-coding-agent `dist/core/sdk.js` (provider-retry `??` chain),
    `dist/core/extensions/runner.js` (`getAllRegisteredTools` prototype
    method, ADR 0009), and `dist/core/agent-session.js`
    (`_isRetryableError` order) are byte-identical to 1.11.0; existing
    line references remain valid.
- **Import surface unchanged**: every specifier resolves against 1.12.0 —
  top-level entries for `pi-agent-core`, `pi-coding-agent`, `pi-ai`, and
  `pi-tui` (no `exports` map) exist; `@earendil-works/pi-ai/compat` is
  still in the `exports` map; the deep import
  `pi-tui/dist/word-navigation.js` is present in `dist`. A typecheck
  mapped to the unpacked 1.12.0 packages exits 0.
- **Adoption survey**: 1.12.0 adds no API or feature on the extension's
  surface. Changed `.d.ts` files (`pi-ai` auth types, lazy bedrock/oauth
  entries, `utils/version`; `pi-coding-agent` `core/client-identity`)
  are outside the extension's imports; `pi-agent-core` and `pi-tui` types
  are unchanged. No candidate to adopt, decline, or watch.
- **devDependencies bumped** `^1.11.0` → `^1.12.0` for all four
  `@earendil-works/pi-*` packages; `bun.lock` refreshed.

## Consequences

- No runtime or type changes in extension source; source comments and line
  references remain valid.
- README.md / README.zh-CN.md compatibility notes now pin pi 1.12.0.
- Verification after bump: `bun run typecheck` exits 0; `bun run test`
  468 pass, 0 fail, 0 skip (21 files).
- A release is warranted per the fork's sync-release convention; releases
  follow the repo's release flow, not this sync.
