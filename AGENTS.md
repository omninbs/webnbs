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
- Rules derive design, and design feeds back into the rules: a derived interaction exposes a missing capability or concept, which reshapes the model and its rules instead of becoming a surface-only exception.
- Example: Track view has no track axis, so vertical drag derives transposition. That operation feeds back into the model as shared pitch editing, audition of the grabbed note, and a fixed axis priority, so every surface reads one rule rather than patching one gesture.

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

### Interaction derivation

Interaction is derived from the model, not copied per surface. The same gesture means what the current model makes meaningful, and the user is assumed to act with intent: a gesture is never treated as an accident merely because its old meaning disappeared.

- Global view vertical movement changes the owning track because tracks are the vertical axis there. Inside one track that axis has no logical target, so the note returns to its track.
- Track view has no track axis, so vertical movement means transpose. Horizontal movement means tick.
- One gesture cannot both move and transpose, so the axes have a deterministic priority: horizontal movement wins over transposition, and once an axis owns a drag it stays locked for that gesture.
- A transposition auditions the grabbed note, the note under the pointer when the drag starts, rather than the whole selection or an unrelated active note; the ear follows the hand.
- When an axis loses its old meaning, infer the next meaningful operation on that axis. When two operations conflict, state the priority once in the model rather than leaving it to each surface.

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
- A piano view points at one instrument or all, never a tick window or a layer set; Global piano is preview-only and track piano shows only its track. A dimmed note stays visible but unselectable and silent, enforced once in `PianoScope.focuses`.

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

### Track model

Goal: make tracks the only persisted musical containers and layers a derived editing view. The
document stays small and lossless in `.wnbs`; NBS and MIDI adapt to it; the interface edits tracks,
notes and clips without ever persisting a layer.

#### Data model

```ts
interface Note {
	id: number;
	tick: number; // track-local, negative and fractional ticks are legal
	instrument: number;
	key: number;
	velocity: number;
	pan: number;
	detune: number;
}

interface Clip {
	id: number;
	tick: number; // where the source track's tick 0 lands
	source: number; // referenced track id
}

interface Track {
	id: number;
	name: string;
	volume: number;
	pan: number;
	muted: boolean;
	exposed: boolean; // in the global arrangement and Global view
	notes: Note[];
	clips: Clip[];
}
```

- `Song.tracks` replaces `Song.layers`; notes carry no layer or track field. Ids are stable identities; selection references note and clip ids, never rows.
- `exposed: false` marks a template track: reachable from the NBS view dropdown and usable as a clip source, but excluded from the global arrangement, playback and NBS export. Deleting a track is separate from hiding it.
- Mute, volume and pan live on tracks; Solo, view state and cameras are session state, never document or undo state.

#### Extent and clips

- A track has a local timeline with tick 0 as origin; a note occupies `[tick, tick + 1)`.
- `extent(T)` is the minimal bounding box over own note intervals and mapped clip extents. A clip at `c.tick` referencing `S` contributes `[c.tick + extent(S).start, c.tick + extent(S).end)`. An empty track has no extent.
- A clip's length is derived from `extent(S)` and cannot be resized; editing `S` updates every clip. An empty source cannot be placed and the attempt is refused with feedback. Negative source ticks extend the clip left of its anchor.

#### Formatting

- Input is a track's direct items: notes as `[tick, tick + 1)` intervals and clips as mapped extents. Items on one derived layer must not overlap.
- Interval graphs are perfect: minimum layer count equals maximum simultaneous occupancy. Process by start tick and assign a free layer; open a new layer only when all are busy. This count is optimal.
- Among free layers, deterministic affinity prefers the same instrument with nearest key (`4 * min(abs(deltaKey), 24)`), penalises different instrument or mixing note/clip or changing clip source by `1000`, and penalises equal-start order inversion by `500`. Equal starts process higher notes, lower notes, clips, then id; remaining ties choose the lower layer.
- Layer count always wins over readability: no extra layer is opened for aesthetics. Formatting is pure and deterministic, `O(N * L)` per track with `L <= N`; only the edited track need be recomputed. Ids and selection survive layer changes.
- An empty track formats to no layers but keeps one placeholder row in Global view.
- The corpus behind these rules has 228 songs, 1,023,466 notes, 46.7 layers per song against 18.6 used, 6,420 empty layers and 160 songs with repeated layer names; layers are dense reusable allocations and continuity outranks pitch sorting.

#### Nested dependency

- A dependency edge runs host -> source when host contains a clip of source. The graph must stay acyclic.
- Source `B` is legal for new placement in host `A` iff `B != A`, `A` is not reachable from `B` along dependency edges, and `extent(B)` exists. Filtering all candidates for `A` traverses reverse edges once from `A` and excludes `A` plus every track depending on it (`O(V + E)`).
- Duplicate clips of one source are allowed and collapse to one edge. Cycles are refused with a reason. A referenced track cannot be deleted until its referrers drop the clip; setting `exposed: false` is always allowed.
- The edit border and `.wnbs` reads re-check missing sources and cycles, failing with a typed error. An existing clip whose source becomes empty contributes nothing and reappears when the source gains notes; new placement still requires a non-empty source.

#### Resolution and formats

- `resolveTrack(T)` recursively expands own notes and clips into effective events; ancestor volumes multiply, pans add, and any muted ancestor silences the chain. Playback uses resolved notes of exposed tracks; Solo is a session set of top-level track ids.
- NBS export writes exposed tracks only: resolve each top-level track, format the resolved notes through the same formatter, and write the top track's name, volume, pan and mute on those layers while folding nested settings into note fields. Quantisation happens only at the wire boundary and reports losses; negative ticks are dropped with a warning.
- NBS cannot carry clips, nesting, `exposed`, or expansion history. It therefore round-trips as flattened exposed tracks; a track corresponds to a run of consecutive NBS layers bounded by blank-named layers, so imports group each run into one track regardless of names or settings; when volume, pan or mute conflict within a run, the track keeps the neutral value and the layer's own effect is applied to its notes instead of being discarded (a lossy, convention-based recovery). MIDI import maps each voice group to one track.
- `.wnbs` stores tracks, notes, clips and `exposed` directly, plus extras; it stores no layers, extents, resolved notes or view state. Project version 2 is the only accepted version.

#### Interface

- `app/store/nbsView.ts` owns the session view: Global or a track id. Opening a document resets to Global; view state never enters undo or `.wnbs`. The dropdown order is Global, exposed tracks in order, then hidden templates.
- Global view tiles exposed tracks through the formatter with separator rows. It supports cross-track selection, copy/paste, delete, property edits and dragging: horizontal drag changes tick, vertical drag reassigns the track under the pointer and never assigns a layer. Derived layer rows are read-only; track controls belong to the track group. Placing adds to the row's track with the active instrument and key.
- Track view reuses the pitch-roll surface: key axis with piano gutter, ticks horizontally, velocity lane below, no derived layer rows. Vertical drag transposes, horizontal drag changes tick, horizontal movement wins when both axes move, and a transposition auditions the grabbed note; drawing uses the pointer's key. Duplicate notes at one tick and key remain in the multiset with a multiplicity marker.
- Track view's side panel holds track settings only: name, volume, pan, mute, `exposed`, delete and the clip list. Adding a clip lists only legal non-empty sources from the dependency filter; deleting a referenced track names its referrers and is refused.
- `PianoPage` shares `nbsView`: in Global state it previews all exposed tracks and refuses edits; in Track state it edits only that track. Both surfaces stay synchronized.
- The current NBS view is the edit scope: editing commands, select all, clipboard and assist read and write notes only from exposed tracks in Global view or the viewed track in Track view; hidden templates are edited only by entering their track view.

#### Ownership and status

- `core/song/types.ts` owns the shapes; `core/tracks/extent.ts` owns extents; `dependency.ts` legal sources and acyclicity; `format.ts` the formatter; `resolve.ts` expansion; `view.ts` temporary display rows for layer-shaped surfaces; `core/edit/ops.ts` exact-inverse track/note/clip operations.
- `core/nbs`, `core/midi` and `core/project` adapt the same track model and keep no parallel layer model. `engine/roll` receives layout and ids only, never the document or formatting state.
- Invariants: no persisted layer; formatted layer count equals maximum occupancy; clip graph acyclic with valid sources; hiding changes arrangement and export only; view state, Solo, formatted layers and resolved notes never enter undo or `.wnbs`.
- Implemented: track/clip model, formatter, dependency guard, resolution, edit ops, project/draft v2, NBS/MIDI adaptation, NBS view states and dropdown, Global separator rows with read-only secondary derived rows, track piano scope with read-only Global preview, horizontal-priority transpose drag auditioning the grabbed note, view-scoped editing commands, track multiplicity markers, and track settings with a legal-source clip list. Still open: spanning track-group panels in Global view, clip blocks and cross-track clip drag/copy in the grid, and a clip-aware clipboard.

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
