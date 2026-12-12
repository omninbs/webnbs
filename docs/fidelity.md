# Fidelity audit

A decision-ready gap inventory between the legacy editor (`../miaunoteblock`) and this repository,
surface by surface, plus the model-level violations this audit could prove and the ten fixes worth
doing first.

## How to read this

**Paths.** A legacy citation without a prefix (`piano_roll.js:5316`) is relative to
`../miaunoteblock/src/static/js/`. An rsnbs citation is relative to this repository's `src/`.

**Status.**

| Status | Meaning |
| --- | --- |
| `yes` | Present and reachable from the interface. Every `yes` was confirmed by reading the rsnbs file named in the owner column, not by trusting `docs/roadmap.md`. |
| `partial` | Present but bounded: a mode, an option, a reach path or a code path is missing. |
| `missing` | Absent from rsnbs. |
| `dropped` | Deliberately not ported; `docs/architecture.md` records why. Do not schedule these without a decision to reverse that. |

**Severity.**

| Severity | Meaning |
| --- | --- |
| `blocker` | Data loss or corruption, or a primary workflow that cannot be completed at all. |
| `major` | A capability most sessions touch, or a divergence a user will notice in normal use. |
| `minor` | A rarely used capability, or polish. |

**Lanes.** Each row names the lane that should own the fix. A lane owns these directories:

| Lane | Owns |
| --- | --- |
| `model` | `core/song`, `core/edit`, `app/store`, `app/editing` |
| `codec` | `core/nbs`, `core/midi`, `core/project` |
| `roll` | `engine/roll`, `engine/trackview` |
| `audio` | `engine/audio`, `app/playback`, `app/follow` |
| `export` | `engine/export` |
| `panels` | `ui/panels`, `ui/dialogs`, `ui/primitives` |
| `shell` | `ui/shell`, `ui/shell/shell.css`, `app/commands`, `app/keymap` |
| `storage` | `engine/io` |
| `i18n` | `app/i18n` |

**Method.** Legacy behaviour was read from the modules and `index.html`, not from
`docs/research/`; the research inventories were used only as an index into the legacy code (and
were spot-checked against it, with two corrections recorded in §17). rsnbs status was established by
grepping and reading every file named in an owner column, including the ones the roadmap does not
mention (`src/core/compress/`, `src/core/lyrics/`, `src/core/segments/`, `src/core/project/`,
`src/engine/trackview/`, `src/app/store/viewmode.ts`). `docs/roadmap.md` is stale in both
directions; §17 lists the rows this audit contradicts.

**Snapshot.** Several lanes share this working tree and were landing while the audit was written, so
a handful of rows describe code that changed mid-audit. Those rows say `in flight` in the status cell
and name the file that moved; re-check one against the tree before scoping it. The files that moved
under this audit were `src/app/store/tool.ts`, `src/app/editing/notes.ts`, `src/ui/shell/menu-items.ts`,
`src/ui/shell/MenuBar.tsx`, `src/ui/shell/TopBar.tsx`, `src/ui/shell/StatusBar.tsx`,
`src/ui/shell/RollView.tsx`, `src/ui/shell/TrackView.tsx`, `src/ui/panels/*` and
`src/engine/trackview/gestures.ts`. Citations into those files name the construct as well as the
line, because the line may have moved by the time you read this: find the symbol, not the number.

## Summary

204 capability rows across thirteen surfaces: 65 present, 48 partial, 82 missing, 9 deliberately
dropped. Of the 132 rows that carry a severity, 5 are blockers, 51 major and 76 minor.

| Surface | Rows | yes | partial | missing | dropped | blocker | major | minor |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1. Shell and chrome | 23 | 8 | 8 | 5 | 2 | 0 | 3 | 10 |
| 2. Canvas — NBS grid view | 19 | 9 | 4 | 6 | 0 | 0 | 2 | 9 |
| 3. Canvas — piano roll | 23 | 6 | 3 | 14 | 0 | 0 | 9 | 8 |
| 4. Panels (docks) | 17 | 9 | 6 | 2 | 0 | 0 | 5 | 3 |
| 5. Dialogs | 18 | 1 | 5 | 12 | 0 | 0 | 7 | 10 |
| 6. Files and persistence | 11 | 2 | 4 | 3 | 2 | 3 | 3 | 1 |
| 7. Playback | 19 | 8 | 2 | 8 | 0 | 1 | 5 | 4 |
| 8. Editing | 18 | 6 | 5 | 7 | 0 | 0 | 2 | 10 |
| 9. Import and export | 21 | 7 | 5 | 5 | 3 | 1 | 2 | 7 |
| 10. Project data: segments, lyrics, audio lanes | 10 | 1 | 2 | 7 | 0 | 0 | 9 | 0 |
| 11. Automation, tools and utilities | 8 | 0 | 1 | 6 | 1 | 0 | 2 | 5 |
| 12. Mobile and touch | 9 | 2 | 2 | 5 | 0 | 0 | 1 | 6 |
| 13. i18n | 10 | 6 | 1 | 2 | 1 | 0 | 1 | 3 |

What the counts say:

- **The document surface is the weak half of the editor.** The piano roll has 14 missing rows and 9
  major ones; project data (segments, lyrics, audio lanes) has one `yes` in ten rows, and it is only
  the project file carrying the data.
  The shell and the NBS grid, by contrast, are mostly present — the port went wide before it went deep.
- **Three of the five blockers are one afternoon's work in the file path**: save never marks the
  document saved, a load never asks about unsaved work, and a stale draft takes over boot (§6). The
  other two are the same single defect seen twice — the loop field means one thing to the codec and
  another to playback (§7, §9, V1) — so fixing V1 clears two blockers at once.
- **Dialog-driven features are the largest silent gap** (12 missing, 7 major): compression, MIDI
  import, find/replace, segment split, custom-instrument resolution and the settings tabs all exist
  as capability without a surface to steer them.
- **i18n and mobile are cheap wins**, not structural gaps, and both are already modelled correctly.

---

## 1. Shell and chrome

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Top bar with file/save, undo/redo buttons, song title, tempo, clock+beat readout, right icon row | `index.html:45-119`, `08-app-init.js` | partial, in flight | `ui/shell/TopBar.tsx:34-110` — menu bar (`MenuBar`), transport (play-pause, stop, loop, tempo, bar·beat + ticks), view tabs, locale; no save button, no undo/redo buttons, no song title in the bar (`:26-28` keeps it in `document.title`) | minor | shell |
| Menu bar as data, one command per entry | not in legacy (toolbar buttons + flyouts) | yes | `ui/shell/menu-items.ts:25-96`, `ui/shell/MenuBar.tsx:44-130`, `app/commands/index.ts:12-33` | — | shell |
| `File` menu: new / open / save / MIDI import / MIDI export / WAV | `index.html:45-56`, `27-file-io.js`, `33-export.js` | yes | `ui/shell/menu-items.ts:25-40`, `app/commands/actions.ts:124-216` | — | shell |
| Project file entries in the File menu | legacy has no project file | yes (addition) | `ui/shell/menu-items.ts:32-34`, `app/commands/project.ts:69-74` | — | shell |
| Edit mode switch (NBS / segment / piano) | `index.html:239-243`, `views/view_manager.js:150-160` | partial | `ui/shell/ViewTabs.tsx`, `app/store/viewmode.ts:17-26` — two tabs (grid, piano); no segment timeline mode | major | shell |
| Instrument selector in the status bar (colour dot + name, opens the instrument menu) | `index.html:262-266`, `17-instrument-ui.js` | partial, in flight | the instrument `<Select>` in the inspector note section (`ui/panels/InspectorPanel.tsx`, the `INSTRUMENT_OPTIONS` select); no status-bar selector | minor | panels |
| Status bar: note count, tick/total, play state | `index.html:236-265` | yes, in flight | `ui/shell/StatusBar.tsx:57-79` (dirty dot, notes, layers, selection, bar·beat + ticks, px/tick); the transport buttons moved to the top bar | — | shell |
| Status bar: voice count (sounding voices) | `index.html:232-235`, `audio_engine.js:1284` | missing | `engine/audio/engine.ts:66` exposes `activeVoices()`, no surface reads it | minor | shell |
| Status bar: playhead time as `mm:ss;mmm` and beat-progress chips | `index.html:80-105` | missing | `ui/shell/StatusBar.tsx:68-75` shows bar/beat and ticks only; `core/song/time.ts:22-30` has no seconds conversion | minor | shell |
| Undo/redo reachable as buttons | `index.html:57-66` | partial | menu entries + `edit.undo`/`edit.redo` bindings only; `ui/shell/TopBar.tsx:98-107` has no undo/redo control, and the dirty dot lives in the status bar (`ui/shell/StatusBar.tsx:58-62`) | minor | shell |
| Font/icon/colour token system, light/dark theme switch | `01-base.css:13-233` | partial | `styles/theme.css` tokens; one theme | minor | shell |
| Settings dialog: 4 tabs (general, editor, display, personalisation) | `index.html:472-969` | partial | `ui/dialogs/PreferencesDialog.tsx` — volume, track highlight, language only | major | panels |
| About dialog | `index.html:972-1010` | yes | `ui/dialogs/AboutDialog.tsx` | — | panels |
| Shortcut help generated from the binding table | legacy has no help surface | yes (addition) | `ui/dialogs/ShortcutsDialog.tsx:90-118`, `app/keymap.ts:78-84` | — | shell |
| Command palette / quick action search | not in legacy | missing (addition not built) | — | minor | shell |
| Resizable and collapsible docks | `piano_roll.js:8363` (`setPanelCollapsed`), `09-piano-roll.js` | partial | `ui/shell/DockToggle.tsx` opens a sheet below 820 px; no drag-resize, no collapse | minor | shell |
| Welcome screen with recent files and resume hint | `index.html:1782-1849`, `34-autosave.js` | missing | — (`src/main.tsx:41-45` restores the draft silently instead) | major | shell |
| Toast notifications (info / error / progress) | `18-toast.js:20-100` | partial | `app/store/ui.ts:43-49`, `ui/primitives/Toast.tsx` — text + tone, no progress toast | minor | panels |
| Centre pop-tip (top-centre pill) | `18-toast.js:71-100` | missing | — | minor | panels |
| Confirm dialog before a destructive action | `01-dialogs.js:96-190` | dropped | `ui/dialogs/ConfirmDialog.tsx` exists but nothing opens it; destruction is undoable instead | — | — |
| Modal stack with Escape ownership | per-dialog hand-rolled (`01-dialogs.js:23-58`) | yes (addition) | `app/store/ui.ts:32-41`, `ui/dialogs/DialogHost.tsx:37-52` | — | panels |
| Editable-field and dialog guards on global keys | `12-keyboard.js:920-980` | yes | `app/keymap.ts:57-85` | — | shell |
| Read-only mode (embed) | `41-embed.js`, `state.readonly` | dropped | — | — | — |

## 2. Canvas — NBS grid view

The rsnbs NBS grid (`engine/trackview`) is the legacy NBS canvas: x is ticks, y is layer
(`piano_roll.js:1532-1534`, "1 tick = 1 cell, 1 layer = 1 cell"). The legacy track list was painted
inside that canvas (`17-instrument-ui.js:371-374`); rsnbs renders it as a DOM dock instead, which is
an accepted divergence (§15).

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Row-per-layer grid, one note per (tick, layer) cell | `piano_roll.js:8512-8645` | yes | `engine/trackview/painter.ts:97-200` | — | roll |
| Place a note by clicking an empty cell | `piano_roll.js:5795`, `7142` | yes | `engine/trackview/gestures.ts:146`, `ui/shell/TrackView.tsx:57-60` | — | roll |
| Select a note, shift to add, marquee drag | `piano_roll.js:5481-5505`, `3755-3770` | yes | `engine/trackview/gestures.ts`, `ui/shell/TrackView.tsx:63-72` | — | roll |
| Drag notes to move, one undo step per drag | `piano_roll.js:3916-3988` | yes | `engine/trackview/gestures.ts`, `app/editing/notes.ts:47-75` for the tick axis | — | roll |
| Drag a selection across rows (layer rewrite) | `piano_roll.js:3988-4120` | yes, in flight | `app/editing/notes.ts:84-116` (`moveNotesInGrid`), forwarded by `ui/shell/TrackView.tsx:61`; when the audit started the logic lived in the component beside a near-copy of `moveNotes` (V8) | minor | model |
| Arrow-key nudge with shift = bar/octave | `piano_roll.js:1223-1239`, `12-keyboard.js` | partial | `engine/trackview/gestures.ts` + `app/keymap.ts:28-33` — shift steps bar/octave on the roll; the grid surface has its own key path | minor | roll |
| Delete the selection | `12-keyboard.js:1159` | yes | `app/keymap.ts:33-34`, `ui/shell/TrackView.tsx:62` | — | shell |
| Pan by space-drag or middle-drag | `piano_roll.js:5021-5031`, `5293-5304` | yes | `engine/trackview/gestures.ts` (pan mode), `engine/trackview/surface.ts` | — | roll |
| Wheel scroll; ctrl+wheel zoom at the cursor | `piano_roll.js:5855-5882` | yes | `engine/trackview/gestures.ts`, `engine/trackview/camera.ts:zoomCameraAt` | — | roll |
| Independent horizontal / vertical zoom (axis locks, `Ctrl+=`, `Alt+=`) | `piano_roll.js:8051-8084` (`setZoomAxis`, `resetZoomAxis`), `12-keyboard.js:1040-1064` | partial | `engine/trackview/camera.ts` one uniform scale per axis pair; `app/store/viewport.ts:43-62` scales both axes by one factor | minor | roll |
| Ruler seek by click and drag | `piano_roll.js:5093-5101`, `5716-5735` | yes | `engine/trackview/gestures.ts` (ruler hit → seek) | — | roll |
| Drag the playhead line itself | `piano_roll.js:5103-5125` | missing | — | minor | roll |
| Track panel painted in the canvas with mute/solo/volume knob/reorder | `17-instrument-ui.js`, `piano_roll.js:6928`, `9374` | partial | DOM dock instead: `ui/panels/TracksPanel.tsx` (all actions present, no canvas knobs) | minor | panels |
| Flash a row while its notes sound | `piano_roll.js:4492-4506`, `14-playback.js:597` | missing | `preferences.trackHighlight` (`app/store/ui.ts:55`) is written by the UI and read by nothing; `engine/audio/engine.ts:61,185` exposes `onNoteStarted` with no subscriber | major | audio |
| Highlight sounding notes on the grid | `piano_roll.js:4454`, `14-playback.js:972` | missing | `engine/audio/engine.ts:61` (`onNoteStarted`), unused | major | audio |
| Note icons / pitch labels / index numbers drawn in cells | `piano_roll.js:10960` (`setNoteDisplayConfig`) | partial | `engine/trackview/painter.ts` draws blocks and the row gutter name only | minor | roll |
| Timeline minimap with progress | `piano_roll.js:1142-1215` | missing | — | minor | roll |
| Grid opacity / background material / wallpaper | `01-base.css:631-710`, `36-color-picker.js` | missing | — | minor | shell |
| Edge auto-scroll while dragging a note | `piano_roll.js:7876` (`_startEdgeAutoScroll`) | missing | `engine/trackview/gestures.ts` has no scroll timer | minor | roll |

## 3. Canvas — piano roll

The rsnbs piano surface (`engine/roll`) is the legacy *piano window* engine
(`segment_piano_window.js`), not the legacy NBS canvas: rows are keys, not layers. Its legacy
counterpart has a velocity lane, live note resize and axis-locked zoom, and is scoped per segment;
rsnbs runs one instance over the whole song.

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Key-axis grid with key column, octave rows, ruler | `segment_piano_window.js:1664-1733` | yes | `engine/roll/painter.ts:489,551` (`paintKeyColumn`, `paintRuler`) | — | roll |
| Click an empty cell to place a note at the active layer | `segment_piano_window.js:2653-2673`, `piano_roll.js:7142` | yes | `engine/roll/gestures.ts:215`, `ui/shell/RollView.tsx:50` | — | roll |
| Audition a note when it is clicked | `piano_roll.js:5481-5505` | yes | `ui/shell/RollView.tsx:53-62` → `app/playback.ts:94-103` (`auditionPicked`) | — | audio |
| Click a key in the key column to audition and to set the pitch new notes land on | `segment_piano_window.js:2598` (`previewKey`), `piano_roll.js:7579` (`setSelectedKey`) | missing | `engine/roll/hit.ts:30,134` returns `{type:'keys'}` and `engine/roll/gestures.ts:160` discards it; notes always land on `KEY_CENTER` (`app/editing/notes.ts:25`) | major | roll |
| Draw tool: drag to place a run of notes | `segment_piano_window.js:2653` (`beginDraw`) | missing | `engine/roll/gestures.ts:215` places one note per click | major | roll |
| Eraser tool and drag-erase | `piano_roll.js:5232-5236`, `segment_piano_window.js` erase tool | missing | no erase tool on either surface; `engine/roll/gestures.ts:76` has modes `idle/pan/move/marquee/seek` only | major | roll |
| Select tool (click toggles, drag = additive marquee) | `piano_roll.js:5213-5230` | partial, in flight | `app/store/tool.ts:10-15` with a status-bar switch (`ui/shell/StatusBar.tsx:47-54`) and the grid honouring it (`engine/trackview/gestures.ts:43-44,146`); the piano roll still has no tool (`ui/shell/RollView.tsx` reads no tool) | major | roll |
| Brush tool (place at a fixed pitch while dragging) | `piano_roll.js:5238-5258`, `7214` | missing | `app/store/tool.ts:10` has only `draw`/`select`; no fixed-pitch drag on either surface | minor | roll |
| Middle-drag sweep erase | `piano_roll.js:7446` (`_middleEraseStart`) | missing | middle button = pan (`engine/roll/gestures.ts:142`) | minor | roll |
| Right-click context menu (note and timeline variants) | `piano_roll.js:5316`, `15-tracks.js:335-607` | missing | no `contextmenu` listener anywhere in `src/` | major | roll |
| Alt+wheel pitch adjust of a hovered selection | `piano_roll.js:5808` (`_tryWheelPitchAdjust`) | missing | `engine/roll/gestures.ts:221-233` handles ctrl/pan only | minor | roll |
| Duplicate the selection in place (`Ctrl+D`) | `piano_roll.js:8007`, `13-clipboard.js:298` | missing | `app/editing/clipboard.ts` has copy/cut/paste only | major | model |
| Select all, select inside a layer, filter by instrument | `piano_roll.js:7721`, `7729`, `7750` | partial | `edit.selectAll` (`app/commands/actions.ts:157-163`); the other two are missing, and the unused `invertSelection` (`app/editing/selection.ts:41`) suggests the family was started | major | model |
| Velocity lane under the grid, drag to set velocity | `segment_piano_window.js:3081-3101` | missing | — | major | roll |
| Resize a note (draw a sustained run) by dragging its right edge | `segment_piano_window.js:2794` (`beginResizeNote`) | missing | notes are one cell; no sustain editing (`core/song/types.ts:15-31` has no duration, matching NBS) | minor | roll |
| Grid snap cycling (`cycleGrid`, `setGrid`) | `segment_piano_window.js` `cycleGrid` | missing | — | minor | roll |
| Pinch zoom on a touch screen | `piano_roll.js:5972-6000`, `segment_piano_window.js:2393-2418` | missing | `engine/roll/surface.ts:183` only widens the drag threshold for touch | minor | roll |
| Playhead drag, marquee, drag preview | `segment_piano_window.js:1369-1387` | yes | `engine/roll/gestures.ts:173-219`, `engine/roll/painter.ts:611,622` (`paintPlayhead`, `paintMarquee`) | — | roll |
| Loop window shading | `piano_roll.js:1336-1343` | partial | `engine/roll/painter.ts:166,358` (`paintLoop`) shades the window, but the window itself is mis-modelled (V1) | major | codec |
| Segment band shading behind the grid | `22-segment-ui.js` | yes (rsnbs shape) | `engine/roll/painter.ts:164,306` (`paintSegmentBands`), `ui/shell/RollView.tsx:49` (`getSegments`) | — | roll |
| Note velocity visible on the note block itself | `piano_roll.js` velocity shading | yes, in flight | `engine/roll/painter.ts:415,456` (`velocityAlpha`) tones a block by its velocity; the grid painter does not | — | roll |
| Note animation on hit (pulse/scale) | `piano_roll.js:4203-4227` (animated notes) | missing | — | minor | roll |
| Sustain preview while placing | `piano_roll.js` sustain preview | missing | — | minor | roll |

## 4. Panels (docks)

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Track list: name, note count, mute, solo | `15-tracks.js:114-305`, `17-instrument-ui.js` | yes, in flight | `ui/panels/TracksPanel.tsx` (the layer row: swatch, name, note count, M/S buttons) | — | panels |
| Track volume fader and pan field, one undo step per drag | `15-tracks.js:261` (`setTrackVolume`), track-panel volume knob | yes, in flight | `ui/panels/TracksPanel.tsx` (the volume/pan pair, both through `gesture.change`), `ui/primitives/useGestureCommit.ts` | — | panels |
| Rename a track inline | `15-tracks.js:123` (`updateTrackName`) | yes, in flight | `ui/panels/TracksPanel.tsx:193` and the draft field around it | — | panels |
| Add / duplicate / reorder / delete a track | `15-tracks.js:48-260` | yes | `ui/panels/layerOps.ts:36-87`, `ui/panels/TracksPanel.tsx:61-67,201` | — | panels |
| Track lock flag | `nbs_client.js` lock byte, `15-tracks.js` (`getLayerLock`) | partial | `Layer.locked` is read by the mixer as mute (`app/store/mixer.ts:19-28`) and written by the M button; no separate lock | minor | panels |
| Solo silences the other layers | `14-playback.js:539-556` | yes | `app/store/mixer.ts:16-42`, `app/playback.ts:32` | — | audio |
| Inspector: song name / author / description / tempo / time signature | `07-tabs.js`, `26-piano-keyboard.js` song info | yes, in flight | `ui/panels/InspectorPanel.tsx` (the song `DockSection`: `TextRow`s, tempo and time-signature fields) | — | panels |
| Inspector: position readout, loop switch, loop end | `07-tabs.js:167-174` | partial, in flight | `ui/panels/InspectorPanel.tsx:243-256` — loop start is hard-coded to 0 (`:243`), loop count is not exposed (V1); the top bar also carries a loop button (`ui/shell/TopBar.tsx:57-66`) | major | codec |
| Inspector: note instrument / key / velocity / pan / detune / layer / tick, multi-selection extents | `piano_roll.js:7587-7840` (`updateNote`), `15-tracks.js:861-887` | yes, in flight | `ui/panels/InspectorPanel.tsx` (the note `DockSection`: instrument select, then key/velocity/pan/detune/layer/tick fields) | — | panels |
| Instrument selector arms the next note and retunes the selection | `17-instrument-ui.js`, `15-tracks.js:861` | yes | `ui/panels/InspectorPanel.tsx:184` (`currentInstrument.value = instrument` then `patchNotes`) | — | panels |
| Selection readouts (count, tick and key range, transposition) | `piano_roll.js` selection state | yes (addition) | `ui/panels/InspectorPanel.tsx` (the selection `DockSection` readouts) | — | panels |
| Segment list: create, rename, retime, delete, jump | `03-segment-model.js`, `22-segment-ui.js` | partial | `ui/panels/SegmentsPanel.tsx`, `app/commands/segments.ts:94-147`, `app/store/segments.ts:41-65` — no retime surface in the panel even though `retimeSegmentTo` exists (`app/store/segments.ts:53`) | major | model |
| Segment lanes with mute/solo/volume/height/colour | `03-segment-model.js:160-170` | missing | segments in rsnbs are name + range only (`core/segments/types.ts:12-21`) | major | model |
| Lyrics dock: add, delete, retime, jump, text edit | `21-lyrics.js`, `35-lyrics-quick.js` | partial | `ui/panels/LyricsPanel.tsx`, `app/store/lyrics.ts` — one line per tick, no lanes, no per-character clips, and text commits per keystroke (V12) | major | panels |
| Lyrics overlay shown during playback | `index.html:267-270`, `21-lyrics.js` | partial | `ui/panels/LyricsPanel.tsx:27,74` highlights the current row in the dock; no overlay | minor | panels |
| Extra lane rows (lyric/audio strips) interleaved in the track column | `piano_roll.js:1616-1673` (`_rowLayout`) | missing | — | minor | roll |
| Playback settings section (master volume, track highlight) | `15-tracks.js:510-600` | partial, in flight | `ui/panels/TracksPanel.tsx` (the playback section: volume slider + `trackHighlight` toggle) — both controls exist, the highlight toggle has no effect (§2) | major | audio |

## 5. Dialogs

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| About | `index.html:972-1010` | yes | `ui/dialogs/AboutDialog.tsx` | — | panels |
| Custom instrument management: import audio, name, colour, base key, preview, remove | `index.html:1189-1400`, `16-custom-inst.js`, `17-instrument-ui.js` | partial | `ui/dialogs/InstrumentDialog.tsx` — slot, name, base key, gain, remove, decode warning; no colour, no audition, no waveform, no pitch detection | major | panels |
| Custom instrument slot metadata reaches the document and the file (name, press key, base key) | `16-custom-inst.js`, `nbs_client.js:1295-1314` | missing | `core/nbs/rsnbs.ts:407-417` writes whatever `Song.instruments` holds, and nothing writes `Song.instruments`; `app/store/instruments.ts:1-12` states it keeps audio out of the document, so a registered slot's name and tuning are lost on save | major | model |
| Custom instrument pitch auto-detect and fine tune | `custom_instruments.js`, `audio_fix_utils.js` | missing | — | minor | panels |
| Custom instrument backup export / import (zip) | `33-export.js:736-777` | missing | — | minor | export |
| Custom instrument missing-slot resolution on load (replace / silence / cancel) | `33-export.js:1003-1050`, `26-piano-keyboard.js:286-412` | partial | `ui/panels/TracksPanel.tsx:43` (`unloadedLayers`) and the row's `mixer-unloaded` warning, plus `InstrumentDialog`, flag a silent slot; nothing offers to substitute | major | panels |
| MIDI import dialog (basic / tracks / timbre / post tabs) | `index.html:1400-1715`, `28-midi-dialog.js` | partial | `app/commands/actions.ts:59-72` — imports immediately with the codec's own decisions, no dialog, no partial-quantity control | major | codec |
| Tempo dialog (slider + input) | `index.html:1013-1040` | partial | inline number fields (`ui/shell/TopBar.tsx:70-87`, `ui/panels/InspectorPanel.tsx:216`) | minor | panels |
| Octave / vertical-range dialog | `index.html:1043-1070`, `26-piano-keyboard.js:14` | missing | — | minor | shell |
| Performance setup dialog (countdown, metronome, MIDI device, snap) | `index.html:1073-1186`, `12-keyboard.js:247-320` | missing | — | minor | shell |
| Task progress dialog (bytes, speed, ETA) | `index.html:1720-1780`, `26-piano-keyboard.js:110-214` | missing | toasts only (`app/store/ui.ts:43-49`); no long-running import path reports progress | minor | shell |
| Find / replace panel with instrument and key pickers | `11-find.js`, `index.html` (`find-panel`) | missing | — | major | panels |
| Creative assist panel (brush/sustain/eraser/select sections) | `10-assist.js`, `index.html:329-467` | missing | — | minor | panels |
| Compression dialog (level, model, exclusions, progress) | `24-features-a.js:32-590` | partial | `app/commands/compress.ts:64-81` — two menu entries at the default level (0.6) and model, no dialog, no exclusions, no progress | major | panels |
| Segment split dialog (granularity, merge identical tracks) | `index.html:1991`, `04-segment-split.js:49` | missing | — | major | model |
| Storage manager dialog (documents, quota, cleanup) | `32-storage.js`, `34-autosave.js` | missing | — | minor | storage |
| Export metadata dialog (name/author per format) | `01-dialogs.js:386` | missing | `app/commands/actions.ts:84-100` names the file after the song; no metadata prompt | minor | export |
| Colour picker overlay (theme, note colours, background) | `36-color-picker.js` | missing | — | minor | shell |

## 6. Files and persistence

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Open `.nbs` by picker | `26-piano-keyboard.js:228` (`handleFileOpen`), `27-file-io.js` | yes | `app/commands/actions.ts:45-57` | — | shell |
| Open by drag-and-drop | `08-app-init.js` drop handler | partial | `ui/shell/App.tsx:86-91` — `.nbs` only; `.mid`, `.rsnbs` and `.mnb` are ignored | minor | shell |
| Save as a download | `33-export.js:595-735` (`_performExport`) | partial | `app/commands/actions.ts:102-109` — writes bytes, never calls `markSaved` (`app/store/document.ts:78`), so the dirty flag never clears and the next save re-suggests `song.name` (V5) | blocker | model |
| Open another file while the document is dirty (warn or guard) | `34-autosave.js`, `01-dialogs.js:96` | missing | `app/commands/actions.ts:45-57,124-133` replace the document silently; no `beforeunload` guard exists in `src/` | blocker | shell |
| Crash-recovery draft on a timer | `34-autosave.js:104-141`, `32-storage.js:248-266` | partial | `engine/io/storage.ts:57-67` (debounced write from `ui/shell/App.tsx:65-71`); `clearDraft` (`storage.ts:42`) is never called, so a stale draft outlives a save (V6) | blocker | storage |
| Restore the draft with a resumable prompt | `index.html:1782-1849` (`welcome-resume`) | partial | `src/main.tsx:41-45` loads the draft at boot with no prompt and marks the document dirty | major | storage |
| Several documents open as tabs, each with its own view state | `07-tabs.js:155-300` | missing | one document (`app/store/document.ts:22-32`) | major | model |
| Project documents in IndexedDB, recent-file history, quota cleanup | `32-storage.js:84-350, 490-570` | missing | `localStorage` draft only | major | storage |
| Project file that carries lyrics and segments | `.mnb`/`.zip` (`33-export.js:637-735`) | yes, different shape | `core/project/format.ts`, `app/commands/project.ts:35-66` (`.rsnbs` JSON) | — | codec |
| Autosave flag and interval round-trip | `nbs_client.js:1157-1161` | dropped | `core/nbs/rsnbs.ts:145-146` reads and drops both | — | — |
| Song-origin string round-trip | `nbs_client.js:951,1162` | dropped | `core/nbs/rsnbs.ts:150` | — | — |

## 7. Playback

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Sampler playback: one transposed sample per note, per-note pan and detune | `audio_engine.js:883-1041` | yes | `engine/audio/engine.ts:103-155` | — | audio |
| Lookahead scheduling on the audio clock with a stale-wake skip | `14-playback.js:678-700` | yes | `engine/audio/transport.ts:137-172` | — | audio |
| Play / pause / stop / seek | `14-playback.js:332-460` | yes | `app/playback.ts:57-81`, `app/commands/actions.ts:164-197` | — | audio |
| Tempo edits heard during playback | `14-playback.js:184` (`syncPlaybackClockTempo`) | yes | `app/playback.ts:40-42` → `engine/audio/transport.ts:115-122` | — | audio |
| Master volume reaches the engine | `audio_engine.js:165` | yes | `app/playback.ts:45-47`, `engine/audio/engine.ts:172-176` | — | audio |
| Position readout while playing | `14-playback.js:308-318` | yes | `engine/audio/transport.ts:190-195`, `ui/shell/StatusBar.tsx:68-75` | — | audio |
| Loop switch reaches the transport | `14-playback.js:661-676` (`wrapPlayback`) | yes | `app/playback.ts:49-54`, `app/commands/actions.ts:189-197` | — | audio |
| Loop region read from the document (start / end / count) | `14-playback.js` always wraps to 0; the NBS loop fields are round-tripped but unused (`07-tabs.js:172-174`) | partial | `app/playback.ts:51,60` reads `loop.time` as the *end*; `loop.count` is ignored and `loop_start` is not modelled (V1) | blocker | codec |
| Wrap at the end of the song when looping is off | `14-playback.js:661-676`, `779-784` | missing | `engine/audio/transport.ts:139-152` sets `endTick = Infinity` when no loop, so playback runs on silently past the last note and the position keeps climbing | major | audio |
| Region playback (start at region, stop after region) | `15-tracks.js:522-587`, `14-playback.js:685-773` | missing | no region concept in `core/song/types.ts` | major | model |
| Double speed and reverse playback | `14-playback.js:60-61, 711-760` | missing | `engine/audio/transport.ts:41` has `setTempo` only, no rate or direction | minor | audio |
| Metronome with countdown | `12-keyboard.js:486-530` | missing | — | minor | audio |
| Stop at the end of the song | *not a legacy capability* — legacy wraps forever (`14-playback.js:779-784`) | — | — | — | — |
| Follow the playhead, with page/tick/frame modes | `14-playback.js:212-230`, `15-tracks.js` | partial | `app/follow.ts:59-77` pages only; `followPlayhead` (`app/store/transport.ts:17`) is never set false and has no UI switch | minor | audio |
| Flash sounding rows and notes | `14-playback.js:597,972`, `piano_roll.js:4454,4492` | missing | `engine/audio/engine.ts:61` provides `onNoteStarted`; nothing subscribes | major | audio |
| Layer volume scales playback | `14-playback.js:539-556` (velocity × track volume) | missing | `engine/audio/engine.ts:116` uses instrument gain × velocity only. `engine/export/render.ts:219-223` *does* apply layer volume, so an exported WAV is not what playback sounds like | major | audio |
| Voice ceiling with oldest-first stealing | `audio_engine.js:838-853` | yes | `engine/audio/engine.ts:73-74, 221-226` | — | audio |
| Per-lane level meters and master level | `audio_engine.js:309-394` | missing | — | minor | audio |
| Audio clips / imported audio lanes play with the song | `22-audio.js`, `14-playback.js` clip scheduling | missing | no audio lanes in the model | major | model |

## 8. Editing

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Undo / redo, batched per gesture | `02-history.js:44-115` | yes | `core/edit/history.ts:40-104`, `app/store/document.ts:43-61` | — | model |
| History depth | 50 snapshots (`00-core.js:29`) | yes (200 ops) | `core/edit/history.ts:41` | — | model |
| Undo covers song metadata | not covered in legacy (`docs/research/nbs.md` §3) | yes (addition) | every metadata write is a `set-metadata` op (`core/edit/ops.ts:23`) | — | model |
| Copy / cut / paste with relative timing and pitch | `13-clipboard.js` | yes | `app/editing/clipboard.ts:52-108`, `app/commands/editing.ts:48-73` | — | model |
| Paste from the system clipboard | `15-tracks.js:15` (`handlePasteOrSystemClipboard`) | missing | clipboard is an in-memory module variable (`app/editing/clipboard.ts:49`) | minor | model |
| Duplicate in place | `piano_roll.js:8007` | missing | — | major | model |
| Transpose by a semitone (`Ctrl+↑/↓`) | `12-keyboard.js` arrow handling | yes | `app/keymap.ts:28-29`, `app/editing/transform.ts:16-25` | — | model |
| Transpose by an octave / into a range | `25-features-b.js:714` (`applyTransposeToOctaveRange`), `850` (`applyRangeProcessing`) | partial | nudge with shift on the roll gives an octave; no octave-fold or range-process command | minor | model |
| Nudge by tick | `12-keyboard.js:1223-1239` | yes | `app/keymap.ts:30-31`, `app/editing/transform.ts:33-44` | — | model |
| Quantise | `12-keyboard.js`, snap settings `index.html:716-747` | partial | `app/commands/editing.ts:99-103` — one fixed step (half a beat), no grid choice, no keybinding | minor | model |
| Scale velocity up / down | `piano_roll.js` volume tools, `24-features-a.js` sustain tools | partial, in flight | `edit.velocityUp` / `edit.velocityDown` (`app/commands/editing.ts:104-115`) reached from the Edit menu (`ui/shell/menu-items.ts:61-62`, added mid-audit); no keybinding (`app/keymap.ts:16-45`) | minor | shell |
| Remove notes sharing a tick and layer | `nbs_client.js:3520` (`dedupeReorderNotes`) | partial, in flight | `edit.deleteDuplicates` (`app/commands/editing.ts:116-124`) reached from the Edit menu (`ui/shell/menu-items.ts:63`, added mid-audit); no keybinding | minor | shell |
| Pitch shift with range fold and instrument substitution | `10-assist.js:13` (`applyPitchShift`), `25-features-b.js:754` | missing | — | minor | model |
| Sustain fill / clear sustain (velocity shaping over a phrase) | `25-features-b.js:79,200,334,434` | missing | — | minor | model |
| Arpeggio over tracks | `25-features-b.js:454,618` | missing | — | minor | model |
| Remove empty layers | `24-features-a.js:591` | missing | — | minor | model |
| Lossy compression: estimate and apply | `nbs_client.js:3602,4313`, `24-features-a.js:32-590` | partial | `core/compress/*`, `app/commands/compress.ts` — the transform is ported (10 rules, two models, one undo step); no level/model/exclusion choice, no worker, no progress | major | model |
| Compression audit report shown to the user | `24-features-a.js:484-590` | missing | `CompressReport` is returned (`core/compress/types.ts`) and only tallied into one toast line | minor | panels |

## 9. Import and export

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Read `.nbs` versions 0–6, clamping reported as warnings | `nbs_client.js:905-1096` | yes (plus) | `core/nbs/rsnbs.ts:126-200`, `core/nbs/index.ts:41-46` | — | codec |
| Gzip container on read and write | legacy stores plain bytes only | yes (addition) | `core/nbs/index.ts:97-114` | — | codec |
| Write the newest format version | `nbs_client.js:1113-1330` | yes | `core/nbs/rsnbs.ts:302-321` | — | codec |
| Custom instrument slots round-trip (name, sound, key, press key) | `nbs_client.js:1295-1314` | yes | `core/nbs/rsnbs.ts` (`readInstruments`, `customSlots`) | — | codec |
| Loop fields round-trip | `nbs_client.js:965-969, 1173-1175` | partial | `core/nbs/rsnbs.ts:151-155` reads the third loop field as `time` while the wire field is `loop_start`; the writer (`:321`) writes `loop.time` back into `loop_start` (V1) | blocker | codec |
| Tempo range is the wire range | `nbs_client.js:1169-1171` clamps to 655.35 | partial | the writer clamps (`core/nbs/rsnbs.ts:317`) but the UI accepts 999 (`ui/shell/TopBar.tsx:76`, `ui/panels/InspectorPanel.tsx:42`), so a typed 800 saves as 655.35 without telling anyone | minor | codec |
| MIDI import: channels, tracks, tempo, drum mapping | `nbs_client.js:3391+` (`_convertMidiToNBS`), `28-midi-dialog.js` | partial | `core/midi/import.ts`, `core/midi/reader.ts` — one layer per voice, one instrument per track, one tempo, channel 10 as kick/snare/click; no import options, no preview, no timbre fitting | major | codec |
| MIDI export to a file | not a legacy capability (clipboard `.mid` only, `13-clipboard.js:240`) | yes (addition) | `core/midi/export.ts`, `app/commands/actions.ts:74-82` | — | codec |
| Lyrics JSON import / export | `23-json-io.js:206-292` | partial | `core/lyrics/text.ts` — timestamped plain text instead of the `noteblock-web-lyrics` JSON shape | minor | codec |
| Segments JSON import / export | `23-json-io.js:53-200` | partial | carried in the `.rsnbs` project (`core/project/format.ts:44-52`); no standalone segments file | minor | codec |
| WAV render export | `33-export.js:554-593`, `audio_render.js` | yes | `engine/export/render.ts`, `engine/export/wav.ts`, `app/commands/actions.ts:84-100` | — | export |
| MP3 render export | `33-export.js` (`encodeMp3`, lamejs) | missing | WAV only (`engine/export/index.ts`) | minor | export |
| Render style presets (dry/ktv/live/hall/club/rock/retro/clear) | `audio_render.js:28-283` | missing | dry render only (`engine/export/render.ts`) | minor | export |
| Include imported audio clips in a render | not in legacy either (`audio_render.js` ignores clips) | — | — | — | — |
| Render length cap | none in legacy (whole song in memory) | yes (addition) | `engine/export/render.ts:MAX_RENDER_SECONDS` (600 s, `RenderLimitError`) | — | export |
| Song pack export (`.mnb`/`.zip` with metadata and instrument assets) | `33-export.js:637-735` | missing | — | major | export |
| Batch export with `manifest.json` | `33-export.js:225-360` | missing | — | minor | export |
| `.mgsong` export | `37-mgsong-export.js` | missing | — | minor | export |
| Desktop shell and embed bridges | `40-desktop-bridge.js`, `41-embed.js` | dropped | — | — | — |
| SoundFont / SpessaSynth preview and timbre fitting | `soundfont_loader.js`, `spessa_player.js`, `30-timbre.js` | dropped | — | — | — |
| Backend song routes and progress callbacks | `server/app.py`, `api_client.js` | dropped | — | — | — |

## 10. Project data: segments, lyrics, audio lanes

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Segment model: named tick windows in start order, clamped | `03-segment-model.js:160-170`, `05-segments.js` | partial | `core/segments/segments.ts`, `app/store/segments.ts` — windows only; no lanes, no note capture | major | model |
| Segment lanes: mute, solo, volume, height, colour, channel/voice binding | `03-segment-model.js:160-170, 1358-1440` | missing | — | major | model |
| Capture notes into segments / compose back into the song | `05-segments.js:146-502` | missing | — | major | model |
| Split / trim / merge segments, drag commit | `05-segments.js:784-1028` | missing | — | major | model |
| Automatic split of a song into loops | `04-segment-split.js:49`, `runSegSplit` | missing | — | major | model |
| Segment timeline view (a third surface) | `views/segment_view.js`, `22-segment-ui.js` | partial | segments are painted as bands on both surfaces (`engine/roll/painter.ts:14`, `engine/trackview/painter.ts:140,187`); no timeline view | major | roll |
| Segment piano window per lane, floating | `segment_piano_window.js` (`createEmbedded`) | missing | — | major | roll |
| Lyrics lanes and per-character clips | `21-lyrics.js`, `03-segment-model.js` (`special: lyric`) | missing | `core/lyrics/lines.ts` — one text + tick | major | model |
| Audio lanes and clips with waveforms | `22-audio.js`, `22-segment-ui.js` | missing | — | major | model |
| Draft/project carries lyrics and segments | `34-autosave.js:104-141` | yes (addition) | `core/project/format.ts:44-52`, `app/commands/project.ts:35-44` | — | codec |

## 11. Automation, tools and utilities

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Find and replace (instrument, key, layer, velocity filters, stepping, replace-all) | `11-find.js:365-515` | missing | — | major | panels |
| Creative assist panel persistence and tool binding | `10-assist.js:25-290` | missing | — | minor | panels |
| Keyboard piano input (letter and numpad ranges, shift octave) | `25-features-b.js:893-1290`, `26-piano-keyboard.js` | missing | — | major | shell |
| Performance / record mode with countdown, metronome, MIDI device | `12-keyboard.js:247-320, 486-530` | missing | — | minor | shell |
| MIDI track preview player inside the import dialog | `27-file-io.js:11` (`MiniMidiRoll`) | missing | — | minor | codec |
| Timbre fitting tables and substitution config | `30-timbre.js`, `31-midi-config.js` | dropped | — | — | — |
| Romanised/pitch note labels and flat-notation setting | `piano_roll.js` octave label settings, `index.html:890` | missing | `ui/panels/InspectorPanel.tsx:52-55` has one `keyName` for the inspector only | minor | roll |
| Idle CPU budget: pixel budget, adaptive render scale | `piano_roll.js:704-716, 841-889` | partial | `engine/roll/surface.ts:287-289, 530-533` caps DPR and pixel budget; no adaptive governor, no 30 fps cap for animations (there are none) | minor | roll |

## 12. Mobile and touch

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Responsive dock → slide-over sheet below the breakpoint | `05-responsive.css`, `20-mobile.js` | yes | `ui/shell/App.tsx:40-59,79-117`, `ui/shell/DockToggle.tsx`, `ui/shell/shell.css:513` | — | shell |
| Touch drag thresholds distinct from mouse | `piano_roll.js:5930-6000` | yes | `engine/roll/surface.ts:183`, `engine/roll/gestures.ts:79-80` | — | roll |
| Long-press → context menu on touch | `piano_roll.js:5930-5955` | missing | no context menu at all (§3) | major | roll |
| Pinch zoom (free axis, applied on release) | `piano_roll.js:5972-6000` | missing | one pointer at a time (`engine/roll/surface.ts:171-200`) | minor | roll |
| Floating action buttons (deselect, add, clipboard menu) | `index.html:298-311`, `20-mobile.js` | missing | — | minor | shell |
| Mobile tool switcher | `index.html:315-325`, `20-mobile.js` | missing | — | minor | shell |
| Landscape drawer with re-parented menus | `20-mobile.js:100-160`, `05-responsive.css:1036+` | missing | the sheet replaces it | minor | shell |
| 44 px coarse-pointer targets, safe-area insets | `05-responsive.css:532-600` | partial | `ui/shell/shell.css` uses one control size; no `pointer: coarse` block, no `env(safe-area-inset-*)` | minor | shell |
| Toolbar compaction into a "more" menu under 560 px | `08-app-init.js:1741-1784` | partial | menu bar collapses into the sheet layout; no overflow menu | minor | shell |

## 13. i18n

| Capability | Legacy source | Status | rsnbs owner | Sev | Lane |
| --- | --- | --- | --- | --- | --- |
| Keyed dictionaries with active-locale signal, English fallback, then the key | key is the Chinese source string (`i18n.js:13-34, 496`) | yes (better shape) | `app/i18n/index.ts:37-48` | — | i18n |
| Locale list | 10 locales (`i18n.js:6`) | partial | 2 (`app/i18n/index.ts:15`): `en`, `zh-Hans` | major | i18n |
| Locale detection from `navigator.language` | `i18n.js:481-492` | yes | `app/i18n/index.ts:22-26` | — | i18n |
| Persisted locale | `localStorage webnbs_language` | yes | `app/i18n/index.ts:20-35` | — | i18n |
| Instrument names localised | `INSTRUMENT_KEYS` (`i18n.js:378`) | missing | `core/song/types.ts:91-107` English names only, rendered through the instrument `<select>` | minor | i18n |
| Parameter interpolation | regex pattern tables (`i18n.js:500-620`) | yes | `t(key, params)` (`app/i18n/index.ts:42-48`) | — | i18n |
| Translation of dynamically inserted markup | `TreeWalker` + `MutationObserver` (`i18n.js:1040-1189`) | dropped | components render text from data instead | — | — |
| Pluralisation | pattern replacers only | missing | none; counts are interpolated bare | minor | i18n |
| Locale key parity between files | n/a (10 overlays) | yes | 179 keys per locale, identical sets (`app/i18n/locales/en.ts`, `zh-Hans.ts`) | — | i18n |
| Command labels and shortcuts owned by the registry | n/a | yes, in flight | `ui/shell/menu-items.ts:8-9,12` reads labels from the registry and hints from `app/keymap.ts` (`shortcutFor`, `menu-items.ts:104-109`); a second hand-written table existed in `TopBar.tsx` at the start of this audit and is gone (V10) | minor | shell |

---

## 14. Model-level violations

Each entry is a fact this audit can prove from the source, with the two owners and the consequence.
These are contract violations under `docs/architecture.md` ("one owner per concern", "`app/` … commands
are the only place state changes", "`ui/` holds transient presentation state, never document state").

| # | Fact | Owners | Evidence | Consequence |
| --- | --- | --- | --- | --- |
| V1 | Meaning of the third loop field | `core/nbs/rsnbs.ts` (wire `loop_start`) vs `app/playback.ts`, `engine/roll/surface.ts`, `ui/panels/InspectorPanel.tsx` (read it as the loop *end*) | `core/nbs/rsnbs.ts:151-155` reads `{enabled, count, time}`; `:319-321` writes `loop.time` into the `loop_start` slot (legacy reads the same slot as `loop_start`, `nbs_client.js:965-969, 1173-1175`); `app/playback.ts:51-52` and `engine/roll/surface.ts:90` treat `time` as an end tick; `ui/panels/InspectorPanel.tsx:243` hard-codes the start readout to 0 | Files opened from other editors loop from the wrong tick; a loop end the user sets becomes a loop *start* for every other NBS tool. `loop.count` round-trips and is used by nothing |
| V2 | Which module owns the camera — **resolved** | `app/store/viewport.ts` (the declared owner) vs `ui/shell/TrackView.tsx` (a module-level camera of its own) | `app/store/viewport.ts:29-40` is the door the roll uses (`ui/shell/RollView.tsx:42-45,73-75` — the duplicated `frameContent` that stood there when this audit started is gone); `ui/shell/TrackView.tsx:35,38,50-52,79` still keeps the grid camera and its `framed` flag in module scope, and it is the only camera no store can read | `view.fit` and the follow window move the roll camera; neither reaches the grid. A second surface with a private camera cannot be framed, saved or restored with the rest of the view state |
| V3 | The selection has no single door — **resolved** | `app/store/selection.ts` mutators vs direct signal writes in `app/commands/`, `ui/panels/`, `ui/shell/` | mutators at `app/store/selection.ts:21-59`; direct writes at `app/commands/actions.ts:161`, `app/commands/editing.ts:39-43`, `app/commands/compress.ts:84-89`, `ui/panels/TracksPanel.tsx:62,67,202,210`, `ui/shell/TrackView.tsx:58,74`; `activeLayer` and `currentInstrument` have no mutator at all, and `currentInstrument` is written from `ui/panels/InspectorPanel.tsx:184` | The documented invariant "the cursor is part of the selection" holds only on the mutator paths; `selectAll` leaves `activeNote` stale, `setSelection` clears it, so the inspector's active note depends on which path ran |
| V4 | The transport has two writers, one of them dead — **resolved** | `app/store/transport.ts` mutators vs `app/playback.ts` direct writes | `app/store/transport.ts:19-34` defines `play/pause/stop/seek`; no module imports them (only `playing`, `position`, `loopEnabled`, `followPlayhead` are imported anywhere); `app/playback.ts:63,69,74-75,79` writes the signals itself | A future caller of `transport.stop()` would silence nothing (it knows no engine), and `position` would be reset twice by two code paths |
| V5 | "Is the document saved" | `document.dirty` vs `document.fileName`; `markSaved` is dead | `app/store/document.ts:78-81` (`markSaved`) is never called; `app/commands/actions.ts:102-109` downloads and toasts without it; `src/main.tsx:44` writes `dirty.value = true` from outside the store | The dirty dot never clears; no close or open guard is possible; the save dialog keeps suggesting `song.name` instead of the opened file name |
| V6 | Who owns the document at boot | `app/store/document.ts` (`loadSong`) vs `engine/io/storage.ts` (draft) | `ui/shell/App.tsx:65-71` writes a draft on every song change; `src/main.tsx:41-45` loads it through `loadSong` and then writes `dirty` by hand; `engine/io/storage.ts:42` (`clearDraft`) is never called | A draft outlives its save and silently replaces the next session's start-up document; recovery and "open a file" are two paths that both believe they own the boot document |
| V7 | Layer edits live in the presentation layer | `app/commands` / `app/editing` vs `ui/panels/layerOps.ts` | `ui/panels/layerOps.ts:1-10` builds `set-layers` and `replace-notes` ops inside `ui/`; `app/commands/actions.ts:206-213` builds the same append-layer op inline; `ui/panels/layerOps.ts:36-38` (`addLayer`) is dead | The layer that is only allowed to project state builds document ops, and the one duplication already happened |
| V8 | "One slot holds one note" was enforced twice — **resolved in flight** | `app/editing/notes.ts` (key axis) vs `ui/shell/TrackView.tsx` (row axis) | when the audit started, `ui/shell/TrackView.tsx:45-73` re-implemented the slot conflict logic of `app/editing/notes.ts:47-75`; the model lane moved it to `app/editing/notes.ts:84-116` (`moveNotesInGrid`), and the surface now only forwards the intent (`ui/shell/TrackView.tsx:61`) | Gone. Kept here because the two copies coexisted long enough to drift, and any surface may bring a third |
| V9 | The time signature has two owners | `Song.timeSignature` vs `Preferences.timeSignature` | `core/song/types.ts:81` (real, drives the ruler and `core/song/time.ts`); `app/store/ui.ts:51-58,63` and `ui/dialogs/PreferencesDialog.tsx:17` hold a second, never-read value | A dead duplicate of a document fact sits in the preferences store, where the next implementer will reasonably read it |
| V10 | Command label and shortcut were owned twice — **resolved in flight** | `Command.labelKey` + `app/keymap.ts` vs `ui/shell/TopBar.tsx` (now `ui/shell/menu-items.ts`) | when the audit started, `ui/shell/TopBar.tsx` carried its own `commandLabel` map and its own `shortcutFor` map beside the registry's `labelKey` and the keymap's `bindingList`; the shell lane replaced them with `ui/shell/menu-items.ts:12,97-103`, which reads `Command.labelKey` and `app/keymap.ts` | Gone. Kept here so the history is not re-litigated; a new command now appears in the menus with its registry label and its keymap hint |
| V11 | Command registration is not owned by the boot path | `src/main.tsx` vs `app/commands/lyrics.ts` | `app/commands/lyrics.ts:88` registers at import; `src/main.tsx:37` registers again | Double registration today (harmless only because the registry is a `Map`); one module reaches into the boot sequence through an import edge |
| V12 | One gesture, one undo step | `ui/primitives/useGestureCommit.ts` contract vs `ui/panels/LyricsPanel.tsx` | `ui/panels/LyricsPanel.tsx:116` calls `setLyricText` on every change; `app/store/lyrics.ts:73-76` commits one `set-lyrics` op per call | Typing a lyric line fills the history with one step per keystroke, the exact failure `useGestureCommit` exists to prevent |
| V13 | What a custom instrument slot is | `Song.instruments` (the wire slot) vs `app/store/instruments.ts` (the session's audio) | `core/song/types.ts:44-60` and `core/nbs/rsnbs.ts:407-417` own the slot the file carries; `app/store/instruments.ts:38-80` owns a second list with the same id space (`20 + slot`), the same `name`/`key` fields and a `gain` the song has no field for; neither writes the other | A slot the user registers is a session ghost: its name and tuning never reach the document, so the file keeps an empty placeholder (`rsnbs.ts:419-428`), and a slot the file declares has no audio until the user re-picks a file |

Dead code and dead values found while proving the above (safe to delete, listed so a lane owner
does not mistake them for features): `app/store/document.ts:84` (`peek`), `app/store/transport.ts:19-34`
(transport mutators), `app/editing/selection.ts:41` (`invertSelection`), `ui/panels/layerOps.ts:36`
(`addLayer`), `ui/dialogs/ConfirmDialog.tsx` (no opener), `engine/audio/engine.ts:61` (`onNoteStarted`,
no subscriber), `engine/audio/engine.ts:66` (`activeVoices`, no reader), `preferences.trackHighlight`
(written, never read), `preferences.timeSignature` (never read).

---

## 15. Behaviours rsnbs has and legacy does not

Acceptable divergences; each is a deliberate decision or a strict improvement. They are *not* gaps.

| Behaviour | rsnbs owner | Why it is acceptable |
| --- | --- | --- |
| Gzip container on `.nbs` read and write | `core/nbs/index.ts:37-114` | Reads both plain and gzipped files; writing the wrapper is compatible with every NBS tool that accepts gzip |
| Typed codec errors and a song-length ceiling (`NbsFileError`, `MAX_SONG_TICKS`) | `core/nbs/rsnbs.ts:36-45`, `core/nbs/index.ts:11-13` | Legacy threw string errors from a byte reader; a ceiling refuses damage instead of hanging a canvas |
| Pan kept at raw NBS `0–200` | `core/song/types.ts:27-28` | Legacy halved pan into `0–100`, so odd wire values could not round-trip |
| Note identity is an allocated `id`, not a `(tick, layer)` string | `core/song/song.ts:13-24` | Selection survives moves and transposes |
| Undo covers song metadata, lyrics and segments in one history | `core/edit/document.ts:32-86` | Legacy snapshots excluded metadata and custom instruments |
| Undo depth 200 instead of 50 | `core/edit/history.ts:41` | Bounded either way; deeper is strictly better on a modern tab |
| MIDI export to a downloadable `.mid` | `core/midi/export.ts`, `app/commands/actions.ts:74-82` | Legacy only built a clipboard `.mid`; a file writer is additive |
| `.rsnbs` project JSON with an open extras bag | `core/project/format.ts`, `core/project/codec.ts` | Replaces the legacy IndexedDB blob (which is listed as a gap in §6) with a portable, versioned file |
| Lyric import/export as timestamped plain text | `core/lyrics/text.ts` | Legacy had a bespoke JSON; text is editable in any subtitle tool and the reader also accepts bare lines |
| One document, two projections (grid and piano) sharing the stores | `app/store/*`, `engine/roll`, `engine/trackview` | Legacy ran two unrelated engines and patched array identity between them |
| Command registry + data keymap + shortcut help generated from both | `app/commands/index.ts`, `app/keymap.ts`, `ui/dialogs/ShortcutsDialog.tsx` | A feature is wired once and the help cannot drift from the listener |
| Offline render applies layer volume and refuses past 600 s | `engine/export/render.ts:219-223`, `:MAX_RENDER_SECONDS` | Legacy held the whole song in memory with no ceiling |
| Track list as a DOM dock instead of canvas-painted rows | `ui/panels/TracksPanel.tsx` | Keeps the canvas a pure projection; the actions are all present |
| Destructive actions are undoable instead of confirmed | `app/store/document.ts`, `ui/dialogs/ConfirmDialog.tsx` (unused) | Recorded in `docs/architecture.md`, "What the rewrite deliberately drops" |
| No runtime DOM localisation walk | `app/i18n/index.ts` | Text is data; the observer existed to patch static markup |

---

## 16. The ten highest-value fixes

Ranked by damage done per unit of work. "First step" is what a lane owner can open a branch on
today; the citation is the file to read first.

| # | Fix | Why it is first | First step | Lane |
| --- | --- | --- | --- | --- |
| 1 | **Make save actually save, and stop the stale draft from hijacking boot** (V5, V6) | Every session ends in this path; today the dirty flag lies and yesterday's draft can replace the file the user opened | `app/commands/actions.ts:102-109` calls `markSaved(name)`; `engine/io/storage.ts:42` is called on save and after a load; boot restores the draft only through an explicit resume affordance (`src/main.tsx:41-45`) | storage |
| 2 | **Give the loop field one meaning** (V1) | It is currently wrong in a file, in playback, in the shading and in the inspector — four places, one blocker | Model `loop_start` as a start tick (`core/song/types.ts:62-69`), fix `core/nbs/rsnbs.ts:151-155,319-321`, derive the window once in `app/playback.ts:51-52` and pass it to the surface through `getLoopRange` | codec |
| 3 | **Stop playback at the end of the song, and wrap when looping** | Playback continuing silently forever is a visible defect on every song, and it is what makes `loop.count` unrepresentable | `engine/audio/transport.ts:139-152`: replace the `Infinity` end with the content length and an explicit end policy; wire `loop.count` there | audio |
| 4 | **Apply layer volume in playback** | Playback and WAV export disagree today, and legacy scaled velocity by track volume | `engine/audio/engine.ts:116` needs the layer volume the transport already has on the note (`engine/audio/transport.ts:157-171` passes `layer`) or the mixer's set; keep `engine/export/render.ts:219-223` as the reference | audio |
| 5 | **Close the selection holes, and give the grid camera an owner** (V2, V3) | Every panel and both surfaces read these; the invariants are already broken wherever a non-mutator path runs | Add `setActiveLayer`/`setCurrentInstrument` to `app/store/selection.ts`, route `selectAll`/`setSelection`/`reconcile` through `selectRange`, and move the grid camera from module scope (`ui/shell/TrackView.tsx:35`) into `app/store/viewport.ts` beside the roll's | model |
| 6 | **Finish the tool model: erase, brush, and the piano roll** | The grid now has draw/select (`app/store/tool.ts`, `engine/trackview/gestures.ts:146`) but erase, brush and key-column placement are still absent on both surfaces, and the piano roll honours no tool at all | Extend `Tool` (`app/store/tool.ts:10`) with `erase` and `brush`, branch in `engine/roll/gestures.ts` the way `engine/trackview/gestures.ts:146` now does, and bind the tool switch to a key | roll |
| 7 | **Right-click context menu and duplicate-in-place** | Two of the three fastest gestures in the legacy roll have no counterpart, and the surfaces already report every other intent | a `contextmenu` listener on `engine/roll/surface.ts` (legacy `piano_roll.js:5316`) and `edit.duplicate` built in `app/editing/clipboard.ts` on top of the existing copy/paste pair (legacy `piano_roll.js:8007`) | roll |
| 8 | **Velocity lane on the piano surface** | Dynamics editing has no surface at all; the inspector edits one value for the whole selection | `engine/roll` gains a velocity strip below the grid, hit-tested like the grid, reporting an `onSetVelocity` intent (legacy `segment_piano_window.js:3081-3101`) | roll |
| 9 | **Narrow-spectrum UI truth: compression level, MIDI import options, loop count** | Three shipped features are effectively fixed-parameter; the legacy dialogs are where the parameters live | `app/commands/compress.ts:64-81` takes its options from a dialog payload (legacy `24-features-a.js:32`); `app/commands/actions.ts:59-72` gains the MIDI options the codec already accepts; expose `loop.count` with fix 2 | panels |
| 10 | **Reach ten locales, or document two as the target** | A user-visible regression from legacy for every non-English, non-Chinese user, and cheap to fix once the key set is stable (179 keys) | Add locale files (`app/i18n/locales/`) and remove the English instrument names from `core/song/types.ts:91-107` in favour of `i18n` keys | i18n |

Not in the top ten but sequenced right after: the missing dirty/open guard (§6) is part of fix 1;
the segment lane model (§10) and audio lanes are the largest remaining blocks and need a product
decision rather than a fidelity fix; find/replace (§11) is the largest legacy tool with no rsnbs
counterpart.

---

## 17. Roadmap rows this audit contradicts

`docs/roadmap.md` disagrees with the code in both directions. A lane owner planning from the roadmap
will mis-scope work; the rows below were verified against `src/`.

| Roadmap claim | Actual | Evidence |
| --- | --- | --- |
| "Lyrics / segments / audio JSON import and export — Missing" | Segments and lyrics exist as project data and as `.rsnbs` extras; only standalone JSON files and audio lanes are missing | `core/segments/`, `core/lyrics/`, `core/project/format.ts:44-52`, `app/commands/lyrics.ts:73-86` |
| "Segment model / split / timeline view — Missing" | A window model, panel, commands, band painting and undo exist; lanes, capture/compose and the timeline view do not | `core/segments/segments.ts`, `app/store/segments.ts`, `app/commands/segments.ts`, `engine/roll/painter.ts:306` |
| "Lossy song compression — Missing" | Ported as a pure transform with 10 rules, two models and an undo step; only the parameter dialog is missing | `core/compress/*`, `app/commands/compress.ts` |
| "Note display configuration / ruler and timeline options / progress minimap — Missing" | Still missing, but so are instrument icons and pitch labels inside note cells, which the roadmap does not say | `engine/roll/painter.ts:415,456` (a block toned by velocity, no label) |
| "Select inside a layer, invert, filter by instrument — Missing" | `invertSelection` is not a legacy capability at all (no such function exists in `piano_roll.js`); in rsnbs it is dead code | `app/editing/selection.ts:41`; `grep -rn invertSelection ../miaunoteblock/src/static/js` → no match |
| "Stop at the end of the song — Missing — `14-playback.js` (`getSongLengthTicks`)" | Legacy never stops at the end; it wraps to 0 forever. The real gap is the opposite: rsnbs never wraps and never stops | `14-playback.js:661-676, 779-784` |
| "Loop switch in the UI — Done" | The switch and the shading exist, but the field they read is mis-modelled, so the row is a blocker rather than Done | V1 |
| "Layer volume scales playback — Missing" | Correct, and worse than the roadmap implies: export applies it, playback does not | `engine/export/render.ts:219-223` vs `engine/audio/engine.ts:116` |
| "MIDI import — Done" | The codec is done; the dialog, options, preview and timbre fitting are not, so no user can steer the import | `app/commands/actions.ts:59-72` |
| "Preferences dialog (master volume, track highlight, language) — Done" | The track-highlight toggle has no effect: the only reader of `preferences.trackHighlight` is the control that writes it | `app/store/ui.ts:55`; `grep -rn trackHighlight src` → the store, the two locale files and the toggle |
| "Undo and redo — Done" | Correct, but the dirty flag the save path depends on is not | V5 |
| "Song metadata … — Done" | Name, author, description, tempo and time signature are editable; time signature is duplicated in preferences (V9) and tempo accepts values the format cannot store | `ui/shell/TopBar.tsx:76` vs `core/nbs/rsnbs.ts:317` |
| No row mentions it | The menu bar was rebuilt mid-audit (`ui/shell/menu-items.ts`, `ui/shell/MenuBar.tsx`) with labels from the registry and hints from the keymap, and the pointer tool became app state (`app/store/tool.ts`); the roadmap describes neither | `ui/shell/menu-items.ts:12,97-103`; `app/store/tool.ts:10-15` |
