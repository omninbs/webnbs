# Roadmap

Every behaviour the previous editor has, one row each, grouped by area; the status says whether this
repository has it yet.

Legacy paths: a bare file name, `modules/…` or `views/…` is relative to `../miaunoteblock/src/static/js/`;
anything starting with `src/` or `server/` is relative to the legacy root. A row marked **Done**
names the file in this repository's `src/` that implements the behaviour; a row marked **Missing**
names the legacy file that holds it, so the port has a starting point. **Partial** names the file
this repository has and, in the same cell, the part of the legacy behaviour still missing.
**Deliberately dropped** means the rewrite decided against the behaviour, and
`docs/architecture.md` records why.

`docs/research/` holds the inventories these rows are drawn from; when a row and the research
disagree, the code wins.

## Where the port stands

`docs/fidelity.md` is the current, line-by-line measurement of this table: 204 capability rows,
65 present, 48 partial, 82 missing, 9 deliberately dropped, with 5 blockers. Read it before
picking a row here; it cites the legacy line and the rsnbs owner, and it is kept honest by being
re-derived from the source rather than updated from this list.

| Area | State after the first four waves |
| --- | --- |
| Codec, MIDI, WAV, project JSON, compression | Text-faithful to the format, offline tests green, loop and save semantics corrected |
| Shell | Menu bar with live commands, transport cluster, editor-type tabs, status bar with a tool switch |
| NBS grid and piano roll | Rulers, fixed 24 px rows, three line weights, gutter, fit-to-content; tools draw/select/erase |
| Panels and dialogs | Blender-style section headers and 22 px rows; dialogs still thin on options |
| Persistence | Draft autosave, unsaved guard on open and unload, save clears the draft |
| Not started | Audio lanes, find/replace, segment editing tools, mobile touch gestures, six locales |

## Import and export

| Behaviour | Status | rsnbs | Legacy |
| --- | --- | --- | --- |
| Read `.nbs`, format versions 0–6, clamping reported as warnings | Done | `src/core/nbs/rsnbs.ts` | `nbs_client.js` (`_parseNBS`) |
| Write `.nbs` in the newest format version | Done | `src/core/nbs/rsnbs.ts` (`writeSong`) | `nbs_client.js` (`_writeNBS`) |
| Gzip container on read and write | Done | `src/core/nbs/index.ts` | — (the legacy codec stores plain bytes) |
| Custom instrument slots round-trip (name, sound, key, press key) | Done | `src/core/nbs/index.ts` (`toWireInstruments`) | `nbs_client.js` (`customInstruments`) |
| Open by picker and by drag-and-drop, save as a download | Done | `src/engine/io/files.ts`, `src/ui/shell/App.tsx` | `modules/27-file-io.js` |
| Custom instrument registry with bundled audio assets and tuning | Partial | `src/engine/audio/instruments.ts`, `src/app/store/instruments.ts`, `src/ui/dialogs/InstrumentDialog.tsx` — user audio per slot with base key and trim; no bundled instrument library | `modules/16-custom-inst.js`, `custom_instruments.js` |
| MIDI import (channels, tracks, tempo, drum mapping) | Done | `src/core/midi/import.ts`, `src/app/commands/actions.ts` (`file.importMidi`) | `modules/28-midi-dialog.js`, `nbs_client.js` (`_convertMidiToNBS`) |
| Lyrics / segments / audio JSON import and export | Missing | — | `modules/23-json-io.js` |
| Song pack (`.mnb`, `.zip`) with metadata and instrument assets | Missing | — | `modules/33-export.js` (`exportNBS('mnb')`) |
| WAV and MP3 render export | Partial | `src/engine/export/render.ts`, `src/engine/export/wav.ts`, `src/app/commands/actions.ts` (`file.exportWav`) — WAV only | `modules/33-export.js` (`renderSongToBlob`), `audio_render.js` |
| Batch export with `manifest.json` | Missing | — | `modules/33-export.js` (`runBatchExport`) |
| Instrument backup zip | Missing | — | `modules/33-export.js` (`exportInstrumentBackup`) |
| `.mgsong` export | Missing | — | `modules/37-mgsong-export.js` |
| Desktop shell and embed bridges | Missing | — | `modules/40-desktop-bridge.js`, `modules/41-embed.js` |
| SoundFont / SpessaSynth timbre preview and fitting | Deliberately dropped | — | `soundfont_loader.js`, `spessa_player.js` |
| CDN synthesiser fallback | Deliberately dropped | — | `src/index.html` (WebAudioTinySynth script) |
| Backend song routes and progress callbacks | Deliberately dropped | — | `server/app.py`, `api_client.js` |

Both codecs discard the same fields the model has no home for: the auto-save flag and interval, the
five editing-statistic counters and the song-origin string.

The standard MIDI writer (`src/core/midi/export.ts`, `file.exportMidi`) has no row here: the
previous editor only built a clipboard `.mid` for FL Studio (`docs/research/nbs.md`), never a file
the user saves, so the writer is an addition rather than a port.

## Editing

| Behaviour | Status | rsnbs | Legacy |
| --- | --- | --- | --- |
| Place a note by clicking the grid (active layer, current instrument) | Done | `src/engine/roll/gestures.ts`, `src/ui/shell/RollView.tsx` | `piano_roll.js` (`_placeNoteAt`) |
| Move notes by dragging, and by arrow keys (shift = bar or octave) | Done | `src/engine/roll/gestures.ts` | `piano_roll.js` (`_finalizeDragMove`) |
| Delete the selection | Done | `src/app/keymap.ts`, `src/app/commands/actions.ts` | `piano_roll.js` (`deleteSelected`) |
| Marquee selection with shift to add | Done | `src/engine/roll/gestures.ts` | `piano_roll.js` (`_getNotesInRect`) |
| Seek by clicking or dragging the ruler | Done | `src/engine/roll/gestures.ts` | `piano_roll.js` (`onTimelineSeek`) |
| Pan (space or middle drag) and zoom at the cursor | Done | `src/engine/roll/gestures.ts`, `src/app/store/viewport.ts` | `piano_roll.js` (`_onWheel`) |
| Note properties: instrument, velocity, pan, detune | Done | `src/ui/panels/InspectorPanel.tsx`, `src/app/editing/notes.ts` | `piano_roll.js` (`updateNote`) |
| Song metadata: name, author, description, tempo, time signature | Done | `src/ui/panels/InspectorPanel.tsx` | `modules/07-tabs.js`, `modules/26-piano-keyboard.js` |
| Undo and redo, one step per gesture, batched ops | Done | `src/core/edit/history.ts`, `src/app/store/document.ts`, `src/ui/primitives/useGestureCommit.ts`, `src/app/editing/notes.ts` | `modules/02-history.js` |
| Copy, cut and paste with relative timing and pitch | Done | `src/app/editing/clipboard.ts` | `modules/13-clipboard.js` |
| Transpose, nudge, quantise, scale velocity | Done | `src/app/editing/transform.ts`, `src/app/commands/editing.ts` | `modules/12-keyboard.js`, `piano_roll.js` |
| Remove notes that share a tick and a layer | Done | `src/app/editing/transform.ts` (`dropDuplicates`) | `nbs_client.js` (`dedupeReorderNotes`) |
| Layer mixer: rename, volume, pan, mute, solo mark, duplicate, reorder, delete | Done | `src/ui/panels/TracksPanel.tsx`, `src/ui/panels/layerOps.ts` | `piano_roll.js` (`_hitTestTrackPanel`) |
| Tool modes: brush, eraser, select | Missing | — | `piano_roll.js` (`_placeBrushNote`, `_eraseAt`) |
| Middle-drag sweep erase | Missing | — | `piano_roll.js` (`_middleEraseStart`) |
| Right-click context menus | Missing | — | `piano_roll.js` (`_onContextMenu`) |
| Audition a note when it is clicked | Missing | — | `piano_roll.js` (selection plays the note) |
| Alt+wheel pitch adjust of the selection | Missing | — | `piano_roll.js` (`_tryWheelPitchAdjust`) |
| Duplicate the selection in place | Missing | — | `piano_roll.js` (`duplicateSelected`) |
| Select inside a layer, invert, filter by instrument | Missing | — | `piano_roll.js` (`selectNotesInLayer`, `filterSelectionByInstrument`) |
| Solo actually silences the other layers | Done | `src/app/store/mixer.ts`, `src/app/playback.ts` | `modules/14-playback.js` (note filtering per track) |
| Layer volume scales playback | Missing | — | `modules/14-playback.js` (velocity times track volume) |
| Flash a track row while its notes sound | Missing | — | `piano_roll.js` (`setTrackHighlight`, `clearTrackHighlights`), `audio_engine.js` (`addNoteStartedListener`) |

## Playback

| Behaviour | Status | rsnbs | Legacy |
| --- | --- | --- | --- |
| Sampler playback: one transposed sample per note, pan and detune | Done | `src/engine/audio/engine.ts` | `audio_engine.js` (`playMinecraftNote`) |
| Lookahead scheduling on the audio clock | Done | `src/engine/audio/transport.ts` | `modules/14-playback.js` (`scheduleNotes`) |
| Play, pause, stop, seek | Done | `src/app/playback.ts`, `src/app/commands/actions.ts` | `modules/14-playback.js` |
| Tempo edits heard during playback | Done | `src/app/playback.ts` | `modules/14-playback.js` (`syncPlaybackClockTempo`) |
| Position and bar readout | Done | `src/core/song/time.ts`, `src/ui/shell/StatusBar.tsx`, `src/ui/panels/InspectorPanel.tsx` | `modules/14-playback.js` (progress UI) |
| Loop switch in the UI (the transport already wraps a range) | Done | `src/app/commands/actions.ts` (`transport.toggleLoop`), `src/ui/panels/InspectorPanel.tsx` | `modules/14-playback.js` (`wrapPlayback`) |
| Editing the song loop fields (enabled, count, time) | Partial | `src/ui/panels/InspectorPanel.tsx`, `src/app/commands/actions.ts` (`transport.toggleLoop`) — enabled and end time editable, loop count carried but not exposed | `modules/07-tabs.js`, `modules/33-export.js` |
| Follow the playhead while playing | Done | `src/app/follow.ts`, `src/ui/shell/RollView.tsx` | `modules/14-playback.js` (follow setting) |
| Region playback: start at the region, stop after it | Missing | — | `modules/14-playback.js` (`regionStartPlay`, `regionStopAfter`) |
| Double-speed and reverse playback | Missing | — | `modules/14-playback.js` (`_playbackRate`, `_playbackReverse`) |
| Metronome with a countdown | Missing | — | `modules/12-keyboard.js` |
| Master volume reaches the engine | Done | `src/app/playback.ts`, `src/engine/audio/engine.ts` (`setMasterVolume`) | `audio_engine.js` (master gain) |
| Highlight sounding notes on the roll | Missing | — | `modules/14-playback.js` (`highlightPlayingNotes`) |
| Stop at the end of the song | Missing | — | `modules/14-playback.js` (`getSongLengthTicks`) |

## Automation features

| Behaviour | Status | rsnbs | Legacy |
| --- | --- | --- | --- |
| Crash-recovery draft of the open document | Done | `src/engine/io/storage.ts`, `src/ui/shell/App.tsx` | `modules/34-autosave.js` |
| Segment model: lanes, capture, compose, split, merge | Missing | — | `modules/03-segment-model.js`, `modules/05-segments.js` |
| Automatic segment splitting and duplicate-lane merging | Missing | — | `modules/04-segment-split.js` (`runSegSplit`) |
| Segment timeline view | Missing | — | `views/segment_view.js`, `modules/22-segment-ui.js` |
| Pitch/time piano window per segment | Missing | — | `segment_piano_window.js`, `views/piano_roll_view.js` |
| Lyrics lanes and lyric clip editing | Missing | — | `modules/21-lyrics.js`, `modules/35-lyrics-quick.js` |
| Audio lanes and clips on the timeline | Missing | — | `modules/22-audio.js` |
| Lossy song compression with a quality estimate and audit | Missing | — | `nbs_client.js` (`compressSongCore`, `compressSongEstimate`), `compress_est.js` |
| Find and replace panel | Missing | — | `modules/11-find.js` |
| Assist panel with sustain and segment helpers | Missing | — | `modules/10-assist.js` |
| Performance and record mode with countdown | Missing | — | `modules/12-keyboard.js`, `src/index.html` (`#performance-setup-popup`) |
| Keyboard piano input (letter and numpad ranges) | Missing | — | `modules/26-piano-keyboard.js` |
| MIDI track and timbre tools | Missing | — | `modules/29-midi-tracks.js`, `modules/30-timbre.js` |
| Several documents open as tabs, each with its own view state | Missing | — | `modules/07-tabs.js` |
| Project storage: IndexedDB documents, history list, quota cleanup | Missing | — | `modules/32-storage.js` |

## UI surfaces

| Behaviour | Status | rsnbs | Legacy |
| --- | --- | --- | --- |
| Shell: top bar with menus and transport, docks, canvas, status bar | Done | `src/ui/shell/App.tsx`, `TopBar.tsx`, `StatusBar.tsx` | `src/index.html`, `modules/08-app-init.js` |
| Command registry, keymap and shortcut help | Done | `src/app/commands/`, `src/app/keymap.ts`, `src/ui/dialogs/ShortcutsDialog.tsx` | `modules/12-keyboard.js` |
| Preferences dialog (master volume, track highlight, language) | Done | `src/ui/dialogs/PreferencesDialog.tsx` | `src/index.html` (settings, general tab) |
| About dialog | Done | `src/ui/dialogs/AboutDialog.tsx` | `src/index.html` (`#about-popup`) |
| Confirm dialog component | Done | `src/ui/dialogs/ConfirmDialog.tsx` | `modules/01-dialogs.js` (`showAppConfirm`) |
| Toasts | Done | `src/app/store/ui.ts`, `src/ui/primitives/Toast.tsx` | `modules/18-toast.js` |
| Localization machinery: keyed dictionaries, signal switch, fallback | Done | `src/app/i18n/index.ts` | `i18n.js` |
| Dialog stack with Escape ordering | Done | `src/app/store/ui.ts`, `src/ui/dialogs/DialogHost.tsx` | `modules/01-dialogs.js` (dialog stack) |
| Ten locales | Missing | — | `i18n.js` (locale list) |
| Settings surface: theme, wallpaper, note display, timeline options | Missing | — | `src/index.html` (`#settings-popup`) |
| Note display configuration (icons, octave labels, grid opacity) | Missing | — | `piano_roll.js` (`setNoteDisplayConfig`) |
| Ruler and timeline options, progress minimap | Missing | — | `piano_roll.js` (`setTimelinePosition`, `_miniMapCanvas`) |
| Colour theme and background personalization | Missing | — | `src/static/css/modules/01-base.css`, `modules/36-color-picker.js` |
| Resizable and collapsible docks | Missing | — | `piano_roll.js` (`setPanelCollapsed`, `updatePanelWidth`) |
| Responsive and mobile layout (drawer, floating buttons, touch gestures) | Partial | `src/ui/shell/App.tsx`, `src/ui/shell/DockToggle.tsx`, `src/ui/shell/shell.css` — docks become sheets below 820 px; no floating buttons or touch-only gestures | `modules/20-mobile.js`, `src/static/css/modules/05-responsive.css` |
| Welcome screen with recent files | Missing | — | `src/index.html` (`#welcome-screen`), `modules/34-autosave.js` |
| Confirmation dialogs on destructive actions | Deliberately dropped | — | `modules/01-dialogs.js` (`showAppConfirm`) |
| DOM localization observer over static markup | Deliberately dropped | — | `i18n.js` (`translateSubtree`, `startObserving`) |

## Verification

The project has no automated test suite. These are the checks it relies on today:

| Check | Command | What it proves | When |
| --- | --- | --- | --- |
| Type check | `npx tsc --noEmit` (`npm run typecheck`) | Every module type-checks across all four layers | Before each commit |
| Static build | `npx vite build` (`npm run build`) | Imports resolve and the app bundles into `dist/` | Before each commit |
| `.nbs` codec round trip | A hand-bundled probe in `/tmp` | Parse → serialize → parse returns the same song | Occasionally, by hand |

Absent today, and therefore not proven by any check:

- **No automated tests.** `package.json` has no test script and the repository holds no test file, so no behaviour is pinned by a repeatable assertion.
- **No browser smoke test.** Nothing opens the built app in a browser during verification, so gestures, audio, canvas painting and the responsive shell are only checked by hand.
- **No continuous integration.** The type check and the build run on a developer's machine, not on a merge gate.
- **No lint gate.** ESLint is installed and configured in `package.json`, but no script runs it.
- **The `/tmp` codec probe is not reproducible from the repository.** It is bundled by hand against one worktree's `src/`, so no documented command recreates it.
