# Right-click paste guard on self-pasting terminals (vscode/Tabby)

Adopted from the pi 1.7.0 sync's adoption survey (ADR 0020 deferred it as a
deliberate decision). pi 1.7.0 added `terminalPastesOnRightClick()` to
pi-tui's `tui-alt-screen.js` (#12406): vscode and Tabby forward the
right-click to mouse-tracking apps **and** paste the clipboard themselves, so
pi's synthetic right-click paste duplicated theirs. pi keeps the helper
unexported; this fork transcribes it verbatim (`RIGHT_CLICK_PASTING_TERMINALS`
+ `terminalPastesOnRightClick()` in `side-chat-overlay.ts`), same as its other
pi-internal mirrors.

## Decision

- Guard the **gesture path only**: the `case "paste"` action in
  `applyGestureAction` (right-click paste, issue #7) skips the synthetic paste
  when `terminalPastesOnRightClick()`. The keyboard bindings (`Ctrl+V` /
  `Alt+V`) stay unguarded — terminals do not self-paste on those keys.
- The guard applies on all platforms: the fork's gesture paste is not
  Windows-only (unlike pi's own synthesized right-click paste, which is), so
  the platform check from pi's `handleRightClickPaste` is not part of this
  transcription.
- Tests neutralize `TERM_PROGRAM` at module top (`paste.test.ts`,
  `fullscreen-mouse.test.ts`) so the suites do not depend on the terminal
  `bun test` runs in; four new cases pin vscode / Tabby (guarded), xterm
  (unguarded), and keyboard-paste-under-vscode.

## Considered options

- **Guard inside `pasteFromClipboard`** (rejected): the keyboard path shares
  that method; the hazard is mouse-only, so the guard is too.
- **Do nothing** (rejected): on vscode/Tabby the fork's right-click paste
  doubles the text — the exact bug pi fixed for its own paste.

## Consequences

- Behavior change: on vscode/Tabby terminals, right-click over the editor no
  longer synthesizes a paste (the terminal's own paste lands instead);
  `Ctrl+V` / `Alt+V` are unaffected. Verified at unit level (fixtures with
  `TERM_PROGRAM` set/unset); on a real vscode/Tabby terminal
  `[NEEDS MANUAL VERIFICATION]`.
- The guard is a verbatim transcription; if pi renames or extends the
  terminal set, the sync mirror check re-diffs it.
