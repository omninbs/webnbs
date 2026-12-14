# AGENTS.md

webnbs is a browser NBS (Minecraft Note Block Studio) editor, rebuilt from `miaunoteblock` as a pure-frontend single-page application: Preact + TypeScript + Vite, hand-written CSS, no backend.

## Hard rules

- Never change `version` or `name` in `package.json` without explicit user approval.
- No backend, no network at runtime beyond fetching the app's own assets.
- Keep the dependency direction: `core` -> `engine` -> `app` -> `ui`, never a step back up the chain, and never a skip that touches `ui` from below. `core` touches no DOM, `engine` no store, `app` no components; `ui` may import an engine entry only to mount a browser surface (canvas, download, draft), and wiring stays in `app`.
- The camera lives in the mounted canvas alone; opening a document calls `resetView()`, fitting is an explicit command floored at `0.5`.
- One owner per concern: a module that owns a value is the only writer of it.
- Do not add tests unless the user asks.
- Stay exactly one commit ahead of remote: `git commit --amend` folds every change into it, until the user explicitly asks for a push.

## Models

- Model first: a feature finds the model it belongs to, and logic with no model behind it is a design bug, not a shortcut.
- One concern per model, one copy of its rule: the model states its contract and enforces it at its border, so no caller re-checks.
- A feature reuses, extends or reshapes a model, never answers the same question with a parallel structure; reshaping is a refactor that lands in the model itself.
- The model follows the phenomenon, not its callers: when a feature will not fit, the model is wrong, so fix it everywhere at once.

## Preferences

- Write in ASCII: a typographic glyph becomes its ASCII equivalent, and a dash never serves as punctuation.

## Design

Componentised, modular and object-oriented, following good paradigms and styles.

### Interface

- The shell imitates Blender's layout on purpose, and everything on screen is composed from one standardised component set: a panel, a list or a dialog is assembled, never drawn by hand.
- The sidebar is icon-only page tabs (entries, NBS view, ..., settings), and a page is the unit of navigation.
- The entries page carries everything that is not an editor surface: file operations, global operations, metadata editing.
- Interaction logic follows Blender as well, so a user meets one behaviour instead of a per-screen invention.
- Every operation earns feedback, the invalid ones included: an action that is refused says so and never passes silently.

### Hints

- Hint bubbles provide real-time feedback for the changes an operation makes.
- A hint bubble uses the event's trigger position as its anchor and normally shows below the anchor, or at a free position around it when below does not fit; with no anchor or for a global event it shows in the bottom breadcrumb position.
- For mouse or tap operations the anchor follows the pointer; for keyboard or input operations the anchor sits at the centre of where the event occurs.

### Time

- Time is one float, the current tick; negative and arbitrarily fractional values are legal. NBS, MIDI and MGSong refuse a negative tick with a warning; `.wnbs` keeps it exactly.
- The audio transport keeps `anchor.tick` fractional so sound and picture share the clock, but schedules at `Math.ceil(anchor.tick)`: notes are indexed by whole tick.
- Surfaces hold no clock: `roll.playheadTick` is written by `setPosition` and `_getDisplayTick()` returns it unchanged. A timeline drag is a scrub (pointer x -> fractional tick -> `onSeek` -> store), and pause or stop freezes that exact value.
- The app clock is `app/store/transport.ts`, and `seek()` stores the tick exactly; the extent is `contentStart()`...`contentLength()`, never `0`...`length`.
- Tick 0 is the origin: every column left of it is a lead-in, dimmed alike on the grid, the ruler and the velocity lane of both surfaces (`ORIGIN_SHADE`).
- A fit frames the song (every tick and every note row), taking the default row height while the song stays in its register band and zooming out just enough beyond it.

### Register

- The register model is `src/core/music/register.ts`: a `Register` answers an instrument's shift, band, row, key and rate, and `registersOf(song)` supplies the song's table with custom base keys included.
- A key is the format's own pitch number, a row is that key shifted by the instrument. They are different spaces (`PitchKey`, `Row`) and are never compared: legality belongs to the key, position to the row.
- The playable window is the key window 33-57 for every instrument, so a row is in range exactly when it lies in its own instrument's band. A note is judged by the instrument that plays it, never by the view's active instrument.
- A pitch name is read from the row; the rate law reads the key, is owned once by `register.ts` and clamped to `[0.5, 2]` for engine and export alike.
- The band in view is the active instrument's band and only dims (`paintRegisterDim`): it never clamps, centres, scrolls or rejects a row.
- Out of range is a red fill with a red label, never a corner badge, decided while painting, so a preview carries its verdict from the first frame.
- A view points at one instrument or all, never a tick window or a layer set; a dimmed note stays visible but unselectable and silent, enforced once in `PianoScope.focuses`.

### Audio

The one goal of playback is to sound as Minecraft does: a command block playing at the listener. Every rule below serves that goal, and a rule that serves anything else is wrong.

| Rule | Value |
| --- | --- |
| Voice | one note = one sample, one source per strike; tails overlap |
| Pitch | `0.5*2^((key-33)/12)`, clamped `[0.5, 2]` |
| Level | the sample's own amplitude; no distance fall-off, no instrument gain |
| Pan | equal power, no correction; a centred note is 0.707 per side |
| Jitter | 0.04 tick peak, hashed from the note; +/-4 / +/-2 / +/-1 ms at 10 / 20 / 40 ticks per second |
| Limiter | OpenAL Soft's output limiter, the same port in both paths |
| Late note | later than 50 ms is dropped, never collapsed onto now |
| Export | the same sample, pitch, level, pan, jitter and limiter as playback |

### Text

- Every visible string is an id in `app/i18n/ui-text`; `en-US.ts` fixes the id space, so a typo fails `tsc`.
- Every locale is a complete `Record<TextKey, string>`: a missing entry fails the build, and nothing falls back to English or renders `undefined`. Chinese exists only in `zh-CN.ts`; code, comments, docs and UI copy are English.
- The canvas engine never imports the app; it labels its drawing through the `WebNBSI18n` port installed in `main.tsx`.

### Project file

- `.wnbs` is the editor's own project file: one JSON object (`format: "webnbs-project"`) that holds the song exactly (negative ticks included) plus extras such as lyrics. `src/core/project` writes and validates it, `src/engine/io/project.ts` owns the extension.
- The writer fixes every key order and sorts the extras, so two saves of one document are byte-identical and a diff shows only real changes; the reader accepts the current version alone and fails with a typed error otherwise.
- It exists to save state and nothing else: not an export, not a share format, and no promise that another tool can read it.
- The format is in rapid development and must keep the cleanest shape: no legacy fields, no migrations, no compatibility branch. A better shape always beats a file already on disk, and compatibility becomes a question only when the user raises it.

## Verification (lessons)

- `npx tsc --noEmit` after every change; the formatter owns layout.
- Dev server at `http://127.0.0.1:5173`; headless chromium is `/usr/bin/chromium --headless=new --remote-debugging-port=<port> --user-data-dir=<fresh dir> --autoplay-policy=no-user-gesture-required --mute-audio --no-first-run about:blank`, driven over CDP, started detached and killed by its own PID, never `pkill -f` a pattern that also matches the shell command.
- Drag with `Input.dispatchMouseEvent`, not `dispatchEvent(new PointerEvent(...))`: the canvas calls `setPointerCapture`, which throws on an inactive pointer, so synthetic events die before the gesture starts.
- Read state from the DOM (`#progress-time`) or canvas pixels; a screenshot forces a frame a headless page may otherwise never paint. Probes live in `probe.html` + one `src/probe-*.ts`, stay out of git and vanish before the commit; `--virtual-time-budget` and stale HMR modules are traps, so hard-reload when runtime disagrees with the code.

## Code style

- Doc comment shape: one-line summary, blank line, then purpose and contract as two short paragraphs. No implementation detail in comments.
- Order declarations abstract to concrete.
- At most three levels of nesting inside a function; two preferred.
- Prefer a cohesive routine over many tiny helpers.
- Formatting is decided by the file you are editing and by the compiler: match the surrounding style, then run `npx tsc --noEmit` before claiming a change works.
- Commit messages: `<type>: <description>`, at most 50 characters, English, imperative, no trailing period. Types: feat, fix, docs, style, refactor, test, chore, revert. Use `wip` while a task is still in progress.

## Working with the reference

`../MiauNoteBlock` is the legacy implementation and the behaviour oracle: when a detail of the NBS format or an interaction is unclear, read it there. Copy behaviour, never copy structure.
