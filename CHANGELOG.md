# Changelog

## [1.12.0] - 2026-12-26

### Features

- Sync to pi 1.12.0: devDependencies bumped to `^1.12.0`; import surface and internal mirrors re-verified against the new dist.

### Docs-Chore

- Compatibility notes in README pin pi 1.12.0.
- Add ADR 0025 (pi 1.12.0 sync and seam re-verification).

## [1.11.0] - 2026-12-24

### Features

- Sync to pi 1.11.0: devDependencies bumped to `^1.11.0`; import surface and internal mirrors re-verified against the new dist.

### Fixes

- Assistant errors with `schema_enforcement_failed` now retry in the side chat — matching pi-ai 1.11.0's retryable table — instead of ending the turn immediately.

### Docs-Chore

- Compatibility notes in README pin pi 1.11.0.
- Add ADR 0024 (pi 1.11.0 sync, retryable schema pattern, seam line references).

## [1.9.0] - 2026-12-10

### Features

- Sync to pi 1.9.0: devDependencies bumped to `^1.9.0`; import surface and internal mirrors re-verified against the new dist.
- The fork model picker (`Ctrl+L`) shows each model's `label` next to its id (`gemma-3-12b · preset`) and lists the catalogue in `--list-models` order — provider, then `rank`, then id — so pi's demoted entries (a llama.cpp cache copy, a preset's draft model) sort below their original. Scoped lists (`--models` / `enabledModels`) keep their configured order.

### Fixes

- Three Google AI Ultra plan limits no longer retry in the side chat — a monthly or daily allowance hit, the `Monthly Google AI Ultra allowance reached` wording, and a model the plan excludes — they now end the turn as final errors, matching pi-ai 1.9.0's non-retryable table.

### Docs-Chore

- Compatibility notes in README pin pi 1.9.0.
- Add ADR 0023 (pi 1.9.0 sync and the `label` / `rank` adoption).

## [1.8.0] - 2026-12-05

### Features

- Side-chat usage now reaches the main session: every assistant response the fork produces (errored and aborted ones included) is written through `pi.appendUsage` with kind `btw`, so its tokens and cost appear in the footer totals and the `/session` breakdown. A fallback-served response is attributed to the model that actually answered (`responseModel`), matching pi's own cost grouping.
- Sync to pi 1.8.0: devDependencies bumped to `^1.8.0`; import surface and internal mirrors re-verified against the new dist.

### Fixes

- Three new retryable provider-failure wordings retry in the side chat (Bedrock's `Throttling error:` prefix, `upstream_error: upstream SSE stream failed`, Gemini's `provider stopped with: malformed_response`) — matching pi-ai 1.8.0's table.
- `decoded body exceeds <n> bytes` (OpenCode Go request-size limit) classifies as context overflow, matching pi-ai 1.8.0's table.

### Docs-Chore

- Compatibility notes in README pin pi 1.8.0.
- Add ADR 0022 (pi 1.8.0 sync and `appendUsage` adoption).

## [1.7.7] - 2026-12-02

### Fixes

- Read-only-lane violations now count once per assistant response, not once per tool call: a single response with several parallel absent-tool calls (e.g. two `bash` attempts while answering "explain this command") no longer aborts the turn before any lane reminder reaches the model — the escalated abort now fires only after a second response that still goes out of lane despite the injected base reminder.

## [1.7.6] - 2026-12-01

### Features

- Sync to pi 1.7.0: devDependencies bumped to `^1.7.0`; import surface and internal mirrors re-verified against the new dist.

### Fixes

- Thirteen new retryable provider-failure wordings retry in the side chat (admission ceiling, Qwen/Codex rate spikes, Cloudflare 525, provider temporarily unavailable, Anthropic `api_error` events, OpenRouter/Mistral `finish_reason: "error"`, empty responses, SSE error frames, "repeat the request later") — matching pi-ai 1.7.0's tables.
- `request_too_large` overflow detection now uses word boundaries, so the same text embedded in a longer identifier no longer misclassifies as context overflow (#12438).
- Right-click paste no longer double-pastes on vscode and Tabby terminals, which paste the clipboard themselves (pi #12406); the `Ctrl+V`/`Alt+V` bindings are unaffected.

### Docs-Chore

- Compatibility notes in README pin pi 1.7.0.
- Add ADR 0020 (pi 1.7.0 sync) and ADR 0021 (right-click paste guard).
## [1.7.5] - 2026-11-21

### Features

- Sync to pi 1.6.0: devDependencies bumped to `^1.6.0`; import surface re-verified against the new types.

### Fixes

- Five new retryable provider-failure wordings retry in the side chat: gateway drops surfaced as `Connection closed.`, bare Node socket codes (`ECONNRESET`/`EPIPE`/etc.) and `connection reset by peer`, the Codex WebSocket 60-minute connection limit, and streams `cut short after the reply had begun`.
- Editor-selection helpers return a copy of the rendered lines when no selection is active, adapting to pi-tui 1.6.0's `readonly` render contract.

### Docs-Chore

- Compatibility notes in README pin pi 1.6.0.
- Add ADR 0019 (pi 1.6.0 sync).

## [1.7.4] - 2026-11-04

### Features

- Sync to pi 1.5.0: devDependencies bumped to `^1.5.0`; import surface re-verified against the new types.
- New integration test wires the real classifier into `runWithRetry`.

### Fixes

- Zhipu/Z.ai usage-limit errors (code 1308) no longer retry in the side chat.
- LiteLLM context-overflow failures no longer retry in the side chat.

### Docs-Chore

- Stale pi version stamps removed from comments; retry tables now match pi-ai 1.5.0 order exactly.
- Compatibility notes in README pin pi 1.5.0.
- Add ADR 0018 (pi 1.5.0 sync).
