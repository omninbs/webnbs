# AGENTS.md

## Project

webnbs is a browser NBS (Minecraft Note Block Studio) editor, rebuilt from `miaunoteblock` as a
pure-frontend single-page application: Preact + TypeScript + Vite, hand-written CSS, no backend.

## Hard rules

- Never change `version` or `name` in `package.json` without explicit user approval.
- No backend, no network at runtime beyond fetching the app's own assets.
- Do not add a CSS framework, a state-management library or a UI kit. The point of the rewrite is
  that these are ours.
- Keep the dependency direction in `docs/architecture.md`: `core` → `engine` → `app` → `ui`, never a
  step back up the chain, and never a skip that touches `ui` from below. `ui` may import an engine
  entry only to mount a browser surface (canvas, download, draft); wiring stays in `app`.
- One owner per concern: a module that owns a value is the only writer of it.
- Do not add tests unless the user asks.
- Never write code through the shell: no heredocs, no `python3 - <<EOF`, no `sed -i`. Use the edit
  and write tools. Shell is for inspecting, building and running.
- The local history is one commit: `git commit --amend` it, never add a second one.

## Models

These are the shapes the code must keep. A new feature fits an existing model or extends it; it does
not grow a parallel one.

### Time

- There is exactly one time value: a fractional tick. `app/store/transport.ts` `position` is the
  only writer, and `seek()` never rounds.
- The audio transport keeps `anchor.tick` fractional so sound and picture share the clock, but its
  scheduling cursor is always `Math.ceil(anchor.tick)`: notes are indexed by whole tick, so a
  fractional cursor plays nothing.
- Surfaces never keep a clock of their own. `roll.playheadTick` is a render value written from
  `setPosition`; `_getDisplayTick()` returns it unchanged; no interpolation, no smoothing.
- A timeline drag (ruler or playhead, mouse or touch, every window) is a scrub: pointer x →
  fractional tick → `onSeek` → store. Pause and stop freeze the exact fractional value; they do not
  floor, round or seek.
- Mouse wheel zooms, middle and right drags pan. The ruler is time, never panning.

### Register (音域)

- A note sits on `axis = key + instrumentBaseOffset(instrument)`; an instrument's band is
  `[33, 57]` shifted by the same offset.
- The band in view is the union of the bands of the instruments present in scope. With the
  instrument filter on, it is the active instrument's band alone.
- The register only dims rows outside the band (`paintRegisterDim`). It must never clamp, centre or
  otherwise move the camera; `refreshSpan()` recomputes the band and nothing else.
- Every writer of `onlyCurrent`, `activeInstrument`, `song` or scope must call `refreshSpan()`
  (scope changes go through `fit()`); a stale band is the bug users report as "音域不对".
- Notes outside the band stay visible and dimmed. Hidden = unselectable = silent; that rule lives in
  `PianoScope` (`contains` for layers, `focuses` for the instrument filter).

### Segments

- A segment is a set of layers, not a tick window: clips may share ticks. Note membership is
  `note.layer ∈ layers`; the same predicate drives paint, hit test, edits and playback.

## Verification

- `npx tsc --noEmit` after every change. The formatter (or the surrounding file) owns layout.
- Dev server: `http://127.0.0.1:5173`. Headless browser:
  `/usr/bin/chromium --headless=new --remote-debugging-port=<port> --user-data-dir=<fresh dir>
  --autoplay-policy=no-user-gesture-required --mute-audio --no-first-run about:blank`,
  driven over CDP.
- Drag with `Input.dispatchMouseEvent`, not with `dispatchEvent(new PointerEvent(...))`: the canvas
  calls `setPointerCapture`, which throws on an inactive pointer, so synthetic events die before the
  gesture starts.
- Read state from the DOM (`#progress-time`) or from canvas pixels. Taking a screenshot forces a
  frame; rAF does run headless, but a page with no frames produced can stay unpainted.
- Start chromium in the background with `& echo $! > /tmp/<name>.pid` and kill that PID. Never
  `pkill -f <pattern>` with a pattern that also appears in the running shell command: it kills the
  shell itself (exit 143).
- Probes live in `probe.html` + one `src/probe-*.ts`, stay out of git, and are deleted before the
  commit. `--virtual-time-budget` and HMR stale modules are both traps: when runtime disagrees with
  the code, hard-reload before debugging.

## Pitfalls already hit

- Removing the round/floor from the audio scheduler cursor silences playback completely.
- An integer `position` plus canvas-side interpolation makes the playhead jump backwards on pause
  (回弹); the fix is fractional time end to end, not a better tween.
- Making the ruler pan the camera splits time into two owners; users read that as broken.
- `src/styles/theme.css` is dead code: the live tokens are in `styles/legacy/01-base.css`, and the
  Blender palette mostly lives in literal colours.
- The piano window takes `selection` as a `Set<number>`, not an array.
- `keymap.ts` owns shortcuts; `space` is transport toggle and `Esc` stops.

## Code style

- Doc comment shape: one-line summary, blank line, then purpose and contract as two short
  paragraphs. No implementation detail in comments.
- Order declarations abstract to concrete.
- At most three levels of nesting inside a function; two preferred.
- Prefer a cohesive routine over many tiny helpers.
- Formatting is decided by the file you are editing and by the compiler: match the surrounding
  style, then run `npx tsc --noEmit` before claiming a change works.
- Commit messages: `<type>: <description>`, at most 50 characters, English, imperative, no trailing
  period. Types: feat, fix, docs, style, refactor, test, chore, revert. Use `wip` while a task is
  still in progress.

## Working with the reference

`../miaunoteblock` is the legacy implementation and the behaviour oracle: when a detail of the NBS
format or an interaction is unclear, read it there. `docs/research/` holds the inventories taken
from it. Copy behaviour, never copy structure.
