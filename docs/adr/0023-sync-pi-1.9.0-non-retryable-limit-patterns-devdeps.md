# Sync to pi 1.9.0: non-retryable limit patterns re-synced, devDeps bumped

The host pi moved 1.8.0 → 1.9.0 (npm latest), so this ADR records the
re-verification obligation from ADR 0009 and the sync pattern for the 1.9.0
series. pi 1.9.0 has **no breaking changes**, and none on this extension's
import surface: the SDK typecheck gate exits 0 unchanged and the full suite
passes against the installed 1.9.0. The behavior-relevant drift is in pi-ai's
`dist/utils/retry.js`, where three non-retryable limit patterns were added
under the Google AI Ultra sign-in feature.

## Decision

- **`retry.js` non-retryable limit table gains three patterns, verbatim** from
  pi-ai 1.9.0 `dist/utils/retry.js`: `reached (?:your monthly|today's)
  .*?(?:allowance|limit)`, `Monthly Google AI Ultra allowance reached`, and
  `is not available on the Google AI Ultra plan`. The first is Google's own
  allowance text; the other two are hints `api/google-interactions-errors.ts`
  adds to Google's text, which may itself read "429 ... rate limit exceeded"
  (and would otherwise match the retryable `rate.?limit`). **Behavior-affecting**:
  a Google AI Ultra monthly-allowance or plan-exclusion 429 previously retried
  with backoff in the side chat and now ends the turn as a final error,
  matching the main session (ADR 0013 parity rationale).
- **`overflow.js` mirror unchanged, verbatim in sync**: no overflow or
  non-overflow pattern changed in 1.9.0; the fork's intentional extra
  `/^4(?:00|13)\s*(?:status code)?\s*\(no body\)/i` (ADR 0007) remains the only
  deviation.
- **Seams re-verified against the 1.9.0 dist** (the ADR 0009 upgrade
  obligation):
  - pi-tui `dist/tui.js` (`resolveOverlayLayout`, `parseSizeValue`),
    `dist/utils.js`, `dist/word-navigation.js`, `dist/keys.js`,
    `dist/components/editor.js`: **byte-identical** to 1.8.0 — the
    overlay-layout mirror (ADR 0004) and the word-navigation transcription
    (ADR 0017) are current. The only changed pi-tui files are `dist/fuzzy.js`
    and its `.d.ts`/maps, which the fork does not use.
  - pi-agent-core `dist/`: **byte-identical** to 1.8.0.
  - pi-coding-agent `dist/core/extensions/runner.js`: `getAllRegisteredTools`
    is still a prototype method (L418), so the runner patch (ADR 0009) still
    intercepts.
  - pi-coding-agent `dist/core/sdk.js` `buildRequestOptions` (L193–203, the
    retry `??` chain L200–202, `identity` L205) and `streamFn` (L261–262) are
    byte-identical to 1.8.0 — `provider-retry.ts`'s comment refs stay accurate.
  - pi-coding-agent `agent-session.js` `_isRetryableError` sits at L3184–3188
    (shifted by the one-line `outputSchema` addition to `getAllTools`) and
    still checks overflow first, then retryable — `classifyRetryable`'s
    decision order is current.
  - pi-ai `dist/utils/retry.js` and `dist/utils/overflow.js` are the only
    mirrored pi-ai files; both were diffed in full. The other 1.9.0 pi-ai
    changes (new `google-interactions*` API, `google-shared`, `auth/helpers`,
    `bedrock-converse-stream`) do not touch this extension.
- **Import surface unchanged**: every specifier still resolves against 1.9.0 —
  the four bare specifiers, `@earendil-works/pi-ai/compat`, and the test's
  `@earendil-works/pi-tui/dist/word-navigation.js` (pi-tui has no `exports`
  map; the file is unchanged).
- **devDependencies bumped** `^1.8.0` → `^1.9.0` for all four
  `@earendil-works/pi-*` packages; `bun run typecheck` is green against 1.9.0
  and the full suite passes (465 tests, +3 non-retryable fixture wordings).

## Considered options

- **Skip the new non-retryable patterns (keep the 1.8.0 table)** (rejected): the
  fork's tables must match pi verbatim ("照抄语义，不发明私有协议"); without
  them the side chat retries a monthly-allowance 429 that the main session ends.
- **Import `isRetryableAssistantError` from pi-ai instead of the transcribed
  table** (rejected, same as ADRs 0010/0016/0022): the D9 seam keeps the retry
  engine pi-runtime-free, driven by fakes in tests.

## Adopted: `Model.label` / `Model.rank` in the fork model picker

The 1.9.0 adoption survey's only candidate on this extension's surface.
`BaseModel` gained `label?: string` (a short note such as `preset` or
`hf cache`) and `rank?: number` (lower sorts first among similar entries), both
absent from the 1.8.0 types.

- **`label` rendered** as `id · label` in the picker's item label, the same
  ` · <label>` form `/model` uses (`model-selector.js:282`). A model without a
  label keeps the bare id, so nothing changes for providers that set none.
- **`rank` sorts the fallback catalogue only** — `buildModelChoices` orders the
  `modelRegistry.getAvailable()` list by provider, then `rank`, then id,
  copying pi's `--list-models` sort (`cli/list-models.js:39`). **Scoped order is
  preserved**: `--models` / `enabledModels` is an explicit user-ordered set, and
  re-sorting it by rank would override that choice.
- **Not copied**: the interactive `/model` selector does not sort its list by
  rank at all (current model, then default, then provider;
  `model-selector.js:184-202`), it applies rank only as a fuzzy-search penalty
  (`model-search.js:13-16`). The side chat's picker has no fuzzy search — its
  `SelectList` filter is a prefix match on `provider\0id` — so the `--list-models`
  ordering is the one that carries over.

## Consequences

- Runtime behavior change: a Google AI Ultra allowance-exhaustion or
  plan-exclusion 429 now ends the side-chat turn instead of retrying; verified
  at the `classifyRetryable` unit level (fixtures). Live behavior
  `[NEEDS MANUAL VERIFICATION]`.
- Adopted (runtime, display + ordering): the fork picker shows each model's
  `label` and lists the catalogue in `--list-models` order, so a llama.cpp
  cached copy or draft model sorts below its preset and carries its note.
  Scoped lists keep their configured order. Covered at the unit and
  picker-render level (`test/model-switch.test.ts`: "fallback is ordered by
  provider, then rank, then id", "scoped order is preserved, not re-sorted by
  rank", "a model's label renders next to its id, and only then"); the rendered
  picker against a live llama.cpp provider `[NEEDS MANUAL VERIFICATION]`.
- README.md / README.zh-CN.md compatibility notes now pin pi 1.9.0.
- A release is warranted per the fork's sync-release convention; releases
  follow the repo's release flow, not this sync.
