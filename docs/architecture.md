# Architecture

rsnbs is a browser NBS (Minecraft Note Block Studio) editor: a single-page, pure-frontend app.
Everything that matters happens on the device — parsing, editing, playback, saving. There is no
server, no account and no upload path.

This document is the contract between layers. Code may change freely; a layer boundary or a
dependency direction may not, without editing this file first.

## Layers

```
ui/          Preact components, styles. Reads store signals, calls commands, mounts engine surfaces.
   |  depends on
app/         Application state (signals), commands, keymap, i18n, engine wiring.
   |  depends on
engine/      Browser engines: roll renderer, audio, WAV render, file IO, draft storage. No Preact.
   |  depends on
core/        Pure domain: song model, edit ops, history, NBS and MIDI codecs. No DOM.
```

Rules that keep the dependency arrow one-way:

| Rule | Reason |
| --- | --- |
| `core/` imports nothing outside `core/` | The domain must be testable and reusable in a worker or a CLI. |
| `engine/` may import `core/`, never `app/` or `ui/` | Engines take plain options and callbacks; they do not know that a store exists. |
| `app/` may import `core/` and `engine/`, never `ui/` | Commands are the only place state changes; UI is a projection of state. |
| `ui/` may import `app/` and `core/`, and an engine entry only to mount a browser surface | A canvas, an object URL or a draft write is presentation; store wiring stays in `app/`. |
| Nothing imports `ui/` | No layer may depend on presentation. |

## Module contracts

Each module below owns one concern and exposes it through a narrow interface. Ownership is
exclusive: no other module may write its state.

### `core/song`

`types.ts` is the document model; `song.ts` builds and queries it. A note's identity is `id`, and
one `(tick, layer)` slot holds one note, which is all the file format can carry. `Song.length` is
data, never the truth about content — prefer `contentLength()`. `palette.ts` owns
the instrument colour and gain tables, so the canvas, the mixer and the audio engine colour and
level a note the same way. `time.ts` owns the tick-to-bar-and-beat conversion: `TICKS_PER_BEAT` is
four whatever the time signature, `barBeat(tick, timeSignature)` returns one-based bars and beats,
a tick inside a beat reports the beat it started in, and a negative tick clamps to the song start,
so every readout of one position divides the same way.

### `core/edit`

`applyOp(song, op)` and `applyOps(song, ops)` return `{ song, inverse }`. An operation that cannot
describe its inverse is not expressible, which is what makes every edit path undoable.
`createHistory(song, { limit })` owns the current song plus the undo/redo stacks and notifies
subscribers once per change; the stack keeps the newest 200 steps by default.

Batch a user gesture into one operation: one drag, one paste, one transpose is one undo step.
`applyOps` folds a list into a single `{ kind: 'batch' }` inverse, and `commit(op | ops[])` is the
only door into the document.

### `core/nbs`

`.nbs` codec, both directions; every entry point is async because the compression streams are.

`rsnbs.ts` is a port of the `rsnbs` crate (0.1.12, MIT), kept as one self-contained module: the
header, notes keyed by tick and layer, layers and custom instrument slots, read and written field
by field in the format's own layout. It imports nothing, so it can be lifted out whole. The writer
emits version 6, the newest, which is the version a note can address a custom instrument slot in;
the reader accepts 0 to 6. Text is UTF-8 with the crate's Windows-1252 as a fallback, so a name in
a non-Latin script round-trips.

`index.ts` is the seam to `core/song`: it unwraps the gzip container, converts between the wire
model and the document model, and is the only place that knows the editor's ranges — the custom
instrument base, `MAX_SONG_TICKS`, the detune limit.

- `parseNbs(bytes, { onWarning })` — accepts gzip-wrapped and plain files, and every format
  version from 0 to 6. Values outside the documented ranges are clamped and reported through the
  optional warning sink, deduplicated and capped, rather than throwing. A truncated note, layer or
  instrument list keeps what was read. A truncated header, a gzip body that will not inflate and a
  note past `MAX_SONG_TICKS` are fatal and raise `NbsFileError`, which is the one thing a caller
  has to catch; a note the format has no slot for is reported when the song is written instead.
- `serializeNbs(song, { onWarning })` — writes format version 6, gzip-compressed.
- `serializeNbsPlain(song, { onWarning })` — the same bytes without the compression wrapper.

Fields with no home in the model — the auto-save flag and interval, the editing statistics, the
song-origin string — are parsed by the port and dropped by the adapter, which is what the legacy
writer did too.

### `core/midi`

Standard MIDI File both ways, synchronously and without a DOM.

- `parseMidi(bytes)` reads the file layout only (`MidiFile`: tracks, notes, tempos, the opening
  time signature, programs); it builds no song.
- `midiToSong(bytes)` returns `{ song, warnings }`. One layer per simultaneous voice, one
  instrument per track, one tempo for the whole file, channel 10 read as the kick, snare and click;
  every value the model cannot hold is reported as a warning rather than dropped in silence. Ticks
  land on the song's sixteenth grid and the tempo is read off the file's opening one, so a file this
  codec wrote comes back on the same ticks at the same speed; a drum track names its drum in the
  program its drum channel opens with, so a percussion instrument round-trips.
- `songToMidi(song)` writes a format 1 file: a conductor track, then one track per layer carrying
  its name, pan and program, with a percussion layer on the drum channel. One song tick becomes a
  sixteenth note, so the file lasts as long as the song does. Ticks, keys, velocities and
  instruments round-trip; pan, detune and layer volume do not. Timing no variable-length quantity
  can hold raises `MidiExportError` rather than writing a file that plays wrong.

Structural damage is fatal and reported as a `MidiFileError`; a value the model cannot hold is a
warning, so a readable file always opens.

### `core/project` (in progress)

A project file carries what `.nbs` cannot, without a second document model. `format.ts` defines the
versioned JSON document `{ format: 'rsnbs-project', version: 1, savedAt, song, extras }`: `song` is
the existing model written field by field, and `extras` is an open typed bag for data with no NBS
field, lyrics first. `codec.ts` exposes `serializeProject(document)` and `parseProject(text)`, the
latter returning `{ document, warnings }`.

A read rejects an unknown version and a field of the wrong type with a typed error, falls back to
defaults for missing optional fields, preserves fields it does not know, and reseeds ids so a loaded
document never collides with notes already open. A write orders keys stably, so two saves of one
document are byte-identical.

The module is not on `main` yet. The contract is recorded here so the file codec, the commands and
the docs agree while the lane that adds it lands.

### `engine/roll`

Canvas surface: one camera, one painter, one note index, one gesture machine. The app creates a
surface per canvas and hands it a `RollSurfaceOptions` object:

| Member | Role |
| --- | --- |
| `getSong`, `getCamera` | Read-only document and camera, re-read on every frame and every hit test. |
| `setCamera(patch)` | The only camera writer; the app clamps the patch against the viewport and repaints. |
| `getSelection`, `getActiveLayer`, `isPlaying` | What to highlight, where new notes land, whether to keep repainting. |
| `getLoopRange?` | Loop window to shade; defaults to the song's own loop fields. |
| `onAddNote`, `onMoveNotes`, `onDeleteNotes`, `onSelect`, `onSeek`, `onZoomAt` | Intents, reported when a gesture produces them, not per frame. |

The surface owns the backbuffer, the playhead tick and transient gesture state, and mutates
nothing else. It repaints only when invalidated or while the host reports playback, and it scales
the backbuffer to a device pixel budget instead of trusting `devicePixelRatio`. It never imports a
store. A key the focused canvas acts on is consumed there, so the global keymap only sees keys no
surface claimed.

`camera.ts` owns the pixel mapping. The key column and the ruler are part of it, so `tickToX`,
`xToTick`, `keyToY` and `yToKey` add and subtract that origin themselves and no caller keeps an
offset of its own; the same file holds the pure `fitCamera` and `clampCamera` every camera writer
uses.

The painter keeps no colour of its own: it draws with the canvas palette, resolved once at mount
from the custom properties in `styles/theme.css`.

### `engine/audio`

Sampler plus transport, as two factories.

- `createAudioEngine({ volume })` — decodes the twenty bundled OGG samples, plays one note at an
  absolute `AudioContext` time, steals the oldest voice past its ceiling, and exposes
  `ready`, `playNote`, `registerInstrument`, `unregisterInstrument`, `onNoteStarted`,
  `setMasterVolume`, `stopAll`, `activeVoices`, `currentTime`, `dispose`. Pitch is the playback
  rate, so no synthesis or soundfont is involved.
- `instruments.ts` is the bank behind custom slots: `createCustomInstrumentBank()` with
  `register`/`remove`/`get`, addressed by `20 + slot`. A registration carries decoded audio, a base
  key and a trim; `customPlaybackRate(key, baseKey)` is
  `noteBlockPitch(key) / noteBlockPitch(baseKey)`, so a slot sounds at the same pitch law as a
  vanilla one. Tuning is clamped to key `0`–`87` and gain `0`–`1`, a vanilla id is refused, the
  twenty-slot table stays untouched, and a slot with no registered audio stays silent rather than
  borrowing an instrument it is not.
- `createTransport(engine, { getNotes, tempo, loop, onPositionChange })` — the audio clock:
  `start`, `stop`, `seek`, `setTempo`, `setLoop`, `position`. A scheduled pass queues every onset
  up to the lookahead, wraps the loop range at its end, and reports the derived tick through
  `onPositionChange`; a late wake skips the ticks the clock already passed instead of bursting
  them together.

Audio time is the master clock; the picture follows it, never the other way round.

### `engine/export`

`exportSongToWav(song, options)` is the one call the app makes: `render.ts` schedules the song into
an `OfflineAudioContext` with the same samples, pitch law and gain the sampler uses, and `wav.ts`
encodes the channels as 16-bit PCM RIFF bytes. `wavBlob(bytes)` only labels those bytes; naming the
file and clicking the download stay with the app.

A song longer than `MAX_RENDER_SECONDS` (ten minutes) rejects with `RenderLimitError` before any
buffer is allocated: the ceiling refuses the export rather than truncating the audio.

The renderer masters at `44_100` Hz stereo by default, because pan is per note. Each voice is
scaled by instrument gain, velocity and its layer's volume, then panned per note; playback applies
the same gain without the layer volume. It reports a fraction through `onProgress`, rejects with an
`AbortError` when its `signal` aborts, and defaults to every note on an unlocked layer, since an
engine cannot know which layers the mixer holds silent; the session's solo set does not apply. It
reads no wall clock, so the same song always renders the same samples. There is no lossy encoder;
WAV is the only format written.

### `engine/io`

`files.ts` opens and saves user files through the browser only: a picker, a dropped `File`, and a
download object URL. `storage.ts` keeps one crash-recovery draft in `localStorage` under
`rsnbs.draft`, written on a debounce and read once at boot; it is never the source of truth, and
every failure degrades to "no draft".

### `app/store`

One signal per concern, and the owner of every mutable value the interface shares:

| Store | Owns |
| --- | --- |
| `document` | Song revision, undo/redo availability, dirty flag, file name. `commit(op \| ops[])`, `undo`, `redo`, `loadSong` and `markSaved` are its own mutators; `commit` is the only door into the song. |
| `selection` | `selectedNotes` (ids), `activeNote`, `activeLayer`, `currentInstrument`, with `selectRange`/`selectOnly`/`pickNote`/`toggleSelected`/`addToSelection`/`clearSelection` and the derived `selectionCount`. |
| `viewport` | `camera`, `rollViewport`, `CAMERA_LIMITS`, `setCamera`, `zoomAt`. `setCamera` is the one door into the camera: it clamps tick, key and scale against the roll viewport and the content length, so no caller invents a bound. |
| `transport` | `playing`, `position` (ticks) and `followPlayhead`; the store's `play/pause/stop/seek` mutators are the only writers and `app/playback.ts` is their only caller, so a surface only reads. `loopEnabled` is a view of `song.loop.enabled`, not a value of its own. |
| `instruments` | The custom instrument audio the session decoded: `customInstruments` with `addInstrument`/`removeInstrument`, and `isInstrumentLoaded` for surfaces that flag a silent slot. A registration lists as soon as it is added and turns `decoded` when the engine has its buffer; a failed decode leaves the slot as it was. |
| `mixer` | Which layers may sound right now: `soloedLayers`, a session set of layer ids that never enters undo, and the derived `audibleLayers`/`audibleNotes`. Mute is `Layer.locked` in the document and solo overrides it, so a row the panel draws as silent is exactly a row the transport skips. Ids rather than indices, so reordering a layer cannot silence a row that merely moved. |
| `ui` | The dialog stack (`openDialog`/`closeDialog`), toasts, and the persisted preferences under `rsnbs.preferences`; master volume is a preference and is only pushed into the sampler, never stored twice. |

`app/playback.ts` owns the single audio engine and transport instance and is the only place the
transport store and the audio clock meet: position flows audio → store, and only an explicit seek
writes back. It also wires the document and the mixer to the clock: the transport reads
`audibleNotes` from `app/store/mixer.ts`, so a muted layer and a layer soloed out stay silent without
the engine knowing that layers exist. Effects push the master volume preference into the sampler
and the loop range into the clock, so the preference and the document are the only owners of those
values.

Loop belongs to the document: `song.loop` enables it, it round-trips through `.nbs`, and the
`transport.toggleLoop` command writes it as a metadata edit, which makes the switch undoable. The
roll shades the window from the same fields, and playback wraps from tick 0 to `loop.time`, falling
back to the content length when that is `0`. `loop.count` reaches the transport as a repeat cap, so a limited loop stops instead of wrapping forever; `app/store/viewport.ts` owns both cameras (`gridCamera` and the roll's) and `view.fit` frames whichever surface is showing.
yet repeat the window that many times.

### `app/commands`

The single dispatcher for every user action (`file.open`, `edit.undo`, `edit.quantise`,
`transport.play`…). Commands are plain functions registered in one registry with an id, a label key
and an optional enablement predicate; `runCommand(id)` is what the menus, the buttons and the
keymap call, so a feature is never wired twice.

`app/keymap.ts` holds the physical-key to command-id table as data, so the shortcut help lists the
same bindings the listener uses. The listener ignores keys typed into an editable field and every
binding while a dialog is open, so a modal owns Escape.

### `app/editing`

The edit actions the surfaces share. `notes.ts` exposes `addNoteAt`, `moveNotes`, `deleteNotes` and
`setNoteFields`: each builds the matching edit op, commits exactly one undo step, and reads the
document and the selection when it runs, so it never keeps a song, an id list or a copy of a note.
`clipboard.ts`, `transform.ts` and `selection.ts` hold the other paths — copy, cut, paste, transpose,
nudge, quantise, velocity scaling, duplicate removal and id survival — as pure functions whose ops
the commands commit. Adding, pasting and dragging replace the note standing on an occupied slot in
the same undo step, so no path can place a second note on one slot.

### `app/i18n`

`t(key, params)` reads the current locale signal and interpolates `{name}` placeholders. Locale
files are plain objects keyed by `area.thing` (`menu.file.open`, `status.notes`), English falls
back first and the key itself last. Adding a locale is adding data, not code; the active locale is
kept in `localStorage` under `rsnbs.locale`.

### `ui`

Components only. A component may hold transient presentation state (hover, an open menu, a rename
draft), never document state; solo is session state in the mixer store, not in a component, and not
in the document, because the format has no field for it.

Styling is hand-written CSS: tokens from `styles/theme.css`, one stylesheet per component
directory, no utility framework. `ui/primitives` is the shared control set; nothing else redefines
a button, a field or a dialog frame. `useGestureCommit` there is the one way a drag of a control
becomes a single commit instead of one per pointer move: it opens on the pointer press that precedes
the control, stages the values the drag produces, and writes the last one when the pointer lifts or
cancels or the window blurs. A control that emits without a drag commits immediately.

## Interaction model

The UI follows a dense desktop-tool model: a top bar with menus and transport, a dock on each
side, one canvas surface in the middle, a status bar at the bottom. Docks keep a fixed width on a
wide window and become slide-over sheets below 820 px, opened from the top bar; resizing and
collapsing a dock are not built yet. Every destructive action is undoable rather than confirmed.

## What the rewrite deliberately drops

| Dropped | Why |
| --- | --- |
| FastAPI backend, auto-update, vendor cache | Pure frontend; static hosting only. |
| Vendor soundfonts and SpessaSynth for note playback | NBS playback is sampler-based; MIDI fidelity is a later, separate concern. |
| Global mutable `window.*` modules | Replaced by explicit imports and stores. |
| Per-view private song copies | One document, many projections. |
| Runtime DOM localization observer | Rendering goes through components, so text is data. |
