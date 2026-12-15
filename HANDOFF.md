# webnbs handoff

## Goal

Completely overturn and rewrite webnbs from zero instead of layering incremental patches over the old implementation. The current focus is the whole interface and interaction design, derived from the model rather than carried over from MiauNoteBlock or the legacy webnbs UI, and kept visually and behaviourally consistent with the latest installed Blender 5.3 interface: one dark theme, one shared component set, flat widget fills, selection blue, Blender square checkboxes, full-height numeric sliders, Blender menus/dialogs/panels and model-driven editing interactions. Core formats, audio and the tested track formatter stay unless their design blocks the rewrite. Speed matters: use parallel subagents where tasks are independent, batch tool calls, and never stop early to wait unless truly necessary.

## Hard constraints and user preferences

- User speaks Chinese and is addressed as 凯米妈妈; replies in Chinese, concise, facts first.
- Never change `version` or `name` in `package.json` without explicit user approval.
- No backend and no runtime network access beyond the app's own assets.
- Dependency direction is strictly `core -> engine -> app -> ui`; never a step back up; `core` touches no DOM, `engine` no store, `app` no components; `ui` may import an engine entry only to mount a browser surface, and wiring stays in `app`.
- Camera lives in the mounted canvas alone; opening a document calls `resetView()`; fitting is an explicit command floored at `0.5`.
- One owner per concern: the module that owns a value is the only writer of it.
- Do not add tests unless the user asks; throwaway probes belong under `/tmp`, never in git.
- `AGENTS.md` is authoritative in principle, but the user said recent AGENTS documentation changes were not reviewed by them; `AGENTS.md` was restored to `origin/main` and must not be edited without explicit user approval.
- Write code, comments, docs and UI copy in English; Chinese exists only in `zh-CN.ts`. Write ASCII in project files (no typographic dashes/quotes).
- Commit format: `<type>: <description>`, English imperative, at most 50 chars, no trailing period; use `wip` while solving an issue if needed.
- User explicitly allowed multiple focused commits and no push until approved; they have now approved push twice. Remote `origin/main` was synced at `0896b35`. Keep working tree clean and push only after user approval.
- Never blindly merge the archived Blender UI branch `wip/blender-ui-refactor` (at `a19eb12`); it predates the track model and was built as an override layer over legacy CSS.
- Speed is the highest priority. Use `subagent` worker agents in parallel for independent cleanup; they completed dialog doc cleanup and engine comment cleanup in this session.
- `HANDOFF-blender-ui.md` was deleted at user request; this file is the single handoff document.

## Current repository state

- Branch: `main`, working tree clean, synced with `origin/main`.
- Commits ahead of base `2f89db2` (all on `origin/main`):

```text
60aebc6 feat: unify track groups and growable edits
b43ff75 feat: model roll labels marquee and track growth
e669864 feat: add growable global arrangement rows
b7b881b feat: port Blender design system and dialogs
90ef1ce feat: redesign NBS header and canvas palette
38f9672 feat: rewrite stylesheet stack from zero
7913d30 feat: rebuild library settings and assist surfaces
583405a docs: replace handoff and finish ui rewrite
0896b35 docs: add goal and next steps to handoff
```

- The next docs-only commit updates this file only.
- `HANDOFF-blender-ui.md` no longer exists; two old handoff files were deleted and replaced by this one.

## Architecture snapshot

- Stack: Preact + TypeScript + Vite, hand-written CSS, pure frontend SPA.
- `src/core`: model, formats, editing ops, formatter; no DOM.
  - Song/types own tracks, notes, clips; ids are stable identities; no persisted layers.
  - `src/core/tracks/extent.ts`: minimal bounding box over own notes and mapped clip extents; empty track has no extent; negative ticks legal.
  - `src/core/tracks/format.ts`: unified structural min-cost-flow chain-cover formatter (details below).
  - `src/core/tracks/dependency.ts`: legal clip sources, acyclicity, referrers; reverse-edge traversal excludes self and all dependents.
  - `src/core/tracks/resolve.ts`: recursive clip expansion, volume product, pan sum, mute propagation.
  - `src/core/tracks/view.ts`: `ViewGroup[] + ViewRow[]` temporary display rows for layer-shaped surfaces; `TRACK_VIEW_GROW_ROWS`, `viewSong(song, includeHidden, withSeparators, tailGrowthRows)`, `viewTrack`, `firstRowOf`; growth rows belong to last group; empty track keeps placeholder row in Global view.
  - `src/core/edit/ops.ts`: exact-inverse track/note/clip operations.
  - `core/nbs`, `core/midi`, `core/project` adapt the track model; `.wnbs` is `format: "webnbs-project"` version 2, fixed key order, sorted extras, byte-identical repeated saves, current version only, no legacy/migration fields.
- `src/engine`: canvas roll and IO/storage/audio; no store.
  - `engine/roll` is still a large prototype-style engine (~13k lines, 24+ files) with surface/state/interaction painters; key interaction models were rewritten in this branch (labels, marquee, placement, axes, growth rows, track panel spans).
  - `engine/roll/piano-window.ts` + `piano-chrome.ts` render the piano page chrome; pure-label panel model in `panel-labels.ts`; marquee model in `marquee.ts`.
- `src/app`: stores, commands, keymap, i18n, playback, editing, performance; owns session state.
  - `nbsView.ts` owns Global vs track view; opening a document resets to Global; view state never in undo or `.wnbs`.
  - `page.ts` owns rail pages; `transport.ts` owns fractional tick clock; `selection.ts` owns selection and active track/instrument; `assist.ts` owns creation-assist settings; `documents.ts` draft/storage; `ui.ts` preferences/toasts/dialogs.
  - `commands/tracks.ts`: `layer.add` (`Shift+A`) enabled on NBS page; adds track and switches to it if in track view.
  - `keymap.ts`, `i18n/ui-text` (`en-US.ts` fixes id space; every locale complete record; canvas uses `WebNBSI18n` port installed in `main.tsx`).
- `src/ui`: shell, pages, dialogs, primitives; wiring stays in app except mounting canvas surfaces.
- Canvas palette was previously migrated from Fluent blue to Blender accent: `config.ts` selection `rgba(71,114,179,0.25)` / border `#4772b3`, `paint-notes.ts`, `paint-grid.ts`, `panel-draw.ts` mute/volume `#c94a4a` / `#5b86c9`, `interaction-panel.ts` inline input colors, `piano-paint.ts` playhead `#4772b3` / accent `#5b86c9`.

## Track model and formatting (important facts)

### Data model

```ts
interface Note { id: number; tick: number; instrument: number; key: number; velocity: number; pan: number; detune: number; }
interface Clip { id: number; tick: number; source: number; }
interface Track { id: number; name: string; volume: number; pan: number; muted: boolean; exposed: boolean; notes: Note[]; clips: Clip[]; }
```

- `Song.tracks` replaces layers; notes carry no layer/track field; selection references note/clip ids.
- `exposed: false` marks a template track: reachable from NBS view dropdown and usable as clip source, excluded from global arrangement, playback and NBS export. Deleting is separate from hiding.
- Mute, volume and pan live on tracks; Solo, view state and cameras are session state, never document or undo state.
- Item intervals: note `[tick, tick+1)`, clip `[c.tick + extent(S).start, c.tick + extent(S).end)`. A note occupies its tick; fractional and negative ticks legal; NBS/MIDI/MGSong refuse negative ticks with warning; `.wnbs` preserves them.
- Time: one float current tick; transport anchor fractional but audio schedules at `Math.ceil(anchor.tick)`; app clock `app/store/transport.ts`; seek stores exact tick; extent `contentStart()...contentLength()`, never `0...length`; tick 0 origin with lead-in shaded; fit frames all tick/note rows.

### Formatter contract and algorithm

- Required properties: non-overlap within each layer, minimum layer count, deterministic, pure function, order independent and position neutral (no first/last or location bias). Only the edited track needs recomputation; track-local objective (corpus evidence: 3,105/3,146 tracks match track-local minimum, 98.7%; global pooling mixes 91.1% of layers; cross-track continuity near chance).
- Unified identity model: every item has `[start,end)`, `identity`, optional `key`. Notes identity = instrument; clips disjoint namespaced identity; no separate note/clip branch; separation emerges from the cost.
- Symmetric link-additive energy over exactly `N-L` links: `c(a,b) = 1000 * [identity mismatch] + 4 * min(abs(deltaKey), 24)`. Total invariant under translation, reversal and permutation.
- Minimum layer count is interval-graph chromatic number `L = max simultaneous occupancy` (interval graphs are perfect). Formatting is minimum-cost chain cover sending `L` units through sparse min-cost-flow graph with `in_i -> out_i` reward `-BIG` (`BIG > N * 1096`), candidate forward/backward windows `W` and same-identity window `Wid`, greedy covers guaranteeing feasibility. Complexity `O(N log N + L * E log V)`.
- Current TS constants: `NEAR_WIDTH = 16`, `IDENTITY_WIDTH = 8`, mismatch `1000`, key weight `4`, key cap `24`. W32/Wid8 gives better energy (7,094,056 vs 7,175,216) and more exact optima but higher runtime. Dense exact oracle energy 7,041,084 (29.65s); sparse C++ W128/Wid32 gap 4,624 with 398/417 exact.
- Old greedy baseline energy 14,729,020. Flow W16id8 energy 7,175,216, gap 134,132, 238/417 exact. Continuity W16id8: same instrument 97.55%, same key 53.78%, <=2 semitones 75.50%, mean abs key step 1.94. JS timing all tracks ~2.69s, median 0.023ms, p95 4.65ms, max 258.8ms.
- Formatter implementation is in `src/core/tracks/format.ts` with full Theory / Search model / Verified facts doc comments. Exports: `FormattedItem`, `FormattedLayer`, `FormattedTrack`, `formatTrack`, `formatTracks`. Optimized FlowSearch buffers; removed sink-potential code; fast path skips energy comparison for single canonical orientation; fixed `.sort(compareNumberArrays)`.
- Research artifacts (in `/tmp`, may be lost when session ends): `/tmp/fmt-research/corpus.pkl`, `CORPUS.md`, `lane-baseline/report.md`, `lane-scope/report.md`, `lane-solver/report.md`, `lane-flow/report.md`, `flow_solver.cpp`, `lane-parent/build.sh`, `evaluate.py`, `clips_check.py`. Reference NyaaNBS commit `5eb7713`; 226 songs, 10,560 wire layers, 1,017,947 notes, 3,146 non-empty merged tracks, 417 polyphonic tracks.
- Corpus baseline rule: layer count always wins over readability; no extra layer opened for aesthetics; deterministic affinity tie-break in greedy baseline used `4 * min(abs(deltaKey),24)`, mismatch/mixing penalty 1000, equal-start inversion penalty 500, equal starts order high notes -> low notes -> clips -> id, remaining ties lower layer; this greedy baseline is superseded by flow solver but documented in format.ts.

## Formula: what the UI rewrite changed

### Stylesheet architecture (deleted legacy stack)

- Deleted: `src/styles/legacy/` (11 files, ~12.1k lines), `src/styles/theme.css`, `src/styles/blender.css` (3.5k-line override sheet). Commit `38f9672`.
- New source of truth:
  - `src/styles/tokens.css`: Blender 5.3 dark tokens, geometry, fonts (`WebNBS Inter`, `WebNBS Mono`), legacy alias tokens needed by inline engine styles (`--accent`, `--text-primary`, etc.).
  - `src/styles/base.css`: reset, scrollbars, selection, root host.
  - `src/ui/primitives/primitives.css`: all shared controls plus menu styles (Menu CSS re-added after deletion).
  - Surface sheets: `src/ui/pages/nbs/nbs.css`, `src/ui/pages/library/library.css`, `src/ui/pages/settings/settings-page.css`, `src/ui/pages/piano/piano-window.css`, `src/ui/dialogs/dialogs.css`, `settings.css`, `midi-dialog.css`, `src/ui/shell/shell.css`, `rail.css`, `hint.css`, `assist.css`.
  - `main.tsx` imports only `tokens.css` and `base.css`; components import their own sheets.
- Blender 5.3 theme values verified from `/usr/bin/blender --background --factory-startup` Python API:
  - topbar #181818, editor #303030, browser #282828, panel header #3d3d3d, widget fill #545454, hover #626262, field #1d1d1d, menu #181818, menu outline #242424, widget outline #3d3d3d, selection #4772b3, accent hover #5b86c9, pressed #3a5f96, text #e6e6e6 / dim #b3b3b3 / muted #848484.
  - White text / highlights, panel outline white alpha ~0.067, panel roundness 0.4, menu shadow 0.2/width 6, widget inner #545454 / inner_sel #4772b3 / outline #3d3d3d; input text inner #1d1d1d outline #3d3d3d; menu_back inner #181818 outline #242424; box outline #3d3d3d; list item selected #4772b3; scrollbar item #545454; slider fill #4772b3.
  - Fonts copied from `/usr/share/blender/5.3/datafiles/fonts/Inter.woff2` and `DejaVuSansMono.woff2` to `src/assets/fonts/`; logo at `src/assets/logo.svg`.
- Latest primitive corrections after user asked for Blender 5.3 component consistency:
  - widget borders switched to #3d3d3d (`--line`), region borders stay #242424 (`--line-strong`).
  - `.p-btn--danger` changed from full red fill to Blender grey widget with red text.
  - `.p-toggle` changed from iOS pill to Blender square checkbox with white tick; `.p-check-box` dark inset #1d1d1d with border #3d3d3d; checked blue #4772b3.
  - `.p-slider` changed to full-height Blender numeric slider: grey widget #545454 with blue fill to ratio, no visible thumb.
  - `.p-tabs` transparent / dark tab fill #1d1d1d, selected #303030; `.p-panel` subtle white alpha outline.
  - `.p-radio-dot` circle 14px dark inset, blue checked with white dot.
  - Menus dark #181818, outline #242424, items 20px, hover/selected blue.

### Primitives

- `Button` (`p-btn`, variants default/primary/ghost/danger, sizes, `pressed` prop forwards `aria-pressed`, icon slot); `IconButton` square ghost with title/aria label/pressed/dataTool.
- `NumberField`: buffered numeric text, label as drag handle, hover step arrows, Enter/blur commit, Escape discard, arrows step, Shift x10, clamp, invalid callback, suffix unit.
- `TextField`: controlled text field, mono option, onBlur draft commit contract, Enter key hook.
- `Slider`: pointer capture drag, keyboard arrows/Home/End, snapped/clamped.
- `Checkbox`, `Radio`, `Toggle` (now Blender square visual), `Select` (in-place listbox portaled to root, keyboard navigation, fixed placement clamp), `Menu/MenuItem/MenuSeparator`, `Panel`, `Tabs`, `Dialog` (accessible modal, focus trap, Escape stack, Enter primary submit, backdrop close, focus restore), `ColorPicker` (in-house HSV square/hue/hex), `Toast`, `ColorSwatch`, `Icon`, `useGestureCommit`.
- Need keep component contracts stable; probe IDs and data attributes are intentionally preserved.

### Shell and pages (rewritten)

- `src/ui/shell/App.tsx`: app frame, rail + page host, overlays (lyrics, countdown/recording strip, context menu, FPS badge, dialog host, toasts, hint bubble), draft auto-save effect, unload guard, drag-drop open, menu close on page change.
- `Sidebar.tsx`: icon-only rail, pages order library/nbs/piano/settings (settings pinned bottom), uses `runCommand('view.page.<id>')`.
- Shared `.editor-header` added in `shell.css` (28px top bar matching NBS toolbar; icon, title, subtitle, actions).
- `LibraryPage.tsx` rewritten: full editor layout (`page-library`, header with icon/title/file name/dirty chip, `.lib-layout` grid 320px browser + inspector, `.lib-browser` file/project/import/export commands + recents, `.lib-inspector` metadata/tempo/time signature/loop/stats/instruments or app info). Metadata uses `TextField`, `NumberField`, `Checkbox`, `IconButton`; title/tempo/time signature/loop commit to `set-metadata`; recents rename/delete/open preserved.
- `SettingsPage.tsx` rewritten: shared header + `.settings-page-layout` directory (4 tabs General/Editor/Display/Personalization) + shared `SettingsBody`; Reset defaults writes `DEFAULTS`; no duplicate modal; header subtitle shows active group.
- `AssistPanel.tsx` rewritten from legacy markup to shared primitives (`Tabs`, `Button`, `IconButton`, `NumberField`, `Toggle`), keeping IDs (`#assist-panel`, `#assist-panel-header`, `#assist-panel-close`, `#assist-open-*`, `#assist-find-btn`, `#assist-normal-velocity`, `#assist-sustain-*`, etc.) and drag/close/mask behavior. Uses `assist.css`; hidden panes use `[hidden]`. `SELECT_FUNCTIONS` drives four operation blocks; operations require selection >=1/2 and refuse with toast.
- `Toolbar.tsx` (NBS header): Save icon + song title, view Select (`#nbs-view-select`, Global/exposed/template tracks), primary `+ Add track` (`#btn-add-track`, command `layer.add`, title includes binding), undo/redo, tempo NumberField (`#tempo-value`, reports increase/decrease/error hints), right assist/instruments/functions buttons; no duplicate settings/about; FunctionsMenu + AssistPanel rendered inside.
- `StatusBar.tsx`: Blender footer; transport play/stop, time readout `#progress-time` `tick / length tick`, note count `#note-count`, right active instrument `#btn-instrument-selector` with color dot/icon/name.
- `CanvasToolBar.tsx`: floating bottom-right 5 tool buttons using IconButton + `pressed` + `data-tool`: default/select/eraser/brush/performance; tool labels and keybindings in title.
- `PianoRollView.tsx` / `NbsPage.tsx`: Global and Track view both mount same layer-shaped canvas via shared `RollStage`; track view shows `TrackSettingsPanel` (280px, left) beside canvas; Track view hides canvas panel (`panelVisible=false`) and uses growth rows; Global shows group panels with pure sticky labels and 4th track growth rows.
- `TrackSettingsPanel.tsx`: Blender panels; name/volume/pan; mute/exposed checkboxes; Delete track danger button (refuses with referrers named); clip source Select (only legal non-empty sources from dependency filter), clip position NumberField + Add clip; clip list with source link navigation and delete; back to Global link. IDs: `#track-settings-panel`, `#btn-back-global`, `.track-view-link`, `.track-clip-*`, `.track-settings-*`.
- `PianoPage` / `PianoSurface`: full-area embedded piano window (`createPianoWindow`, `.prv`/`.spw`/`.cdd` chrome) styled fresh in `piano-window.css`; Global preview read-only, Track view edits scoped track; shares selection/tool/nbsView.
- Dialogs: `DialogHost` renders primitive `Dialog`; migrated dialogs include Settings, Preferences, About, Confirm, Instrument, AudioImport, PerformanceSetup, Find, LyricsQuick, Shortcuts, SustainFill, ClearSustain, PitchShift, Arpeggio, MidiImport. Recent worker cleanup removed legacy/ported wording from dialog TSX and changed `PitchShiftDialog` segmented classes to `find-seg`/`find-seg-btn`, removed redundant `assist-number`/`dlg-slider`, replaced inline notices with `dlg-text`, updated PerformanceSetup inline tokens to `--b-*`.
- `FunctionsMenu.tsx` and `ContextMenu.tsx` use `Menu`/`MenuItem`; context menu clamps to viewport, resolves disabled feedback with hint, closes outside/Escape.

### Interaction models (already implemented; preserve)

- Panel labels: `engine/roll/panel-labels.ts` owns label geometry (one row tall, top-anchored, sticky at viewport top, clamped to group bottom, hit test and painter share layout); labels are pure pointer labels; click enters track view; right-click opens track menu; no inline controls or panels.
- Marquee: `engine/roll/marquee.ts` owns inclusive grid-cell rectangle and selection mode `replace | add | subtract` (`Shift` add, `Ctrl/Alt` subtract, default replace), press-time selection snapshot, exact cell alignment with painter; selected notes only live in scope.
- Placement: `interaction-notes.ts` `isPlacementLayer(roll, layer) = layer >= 0 && layer < roll.trackCount`; placement model captures active template (instrument/key) or uses `KEY_CENTER` (45); no `key = layer` fallback; Track view click anywhere places note on viewed track; no `outOfRange` on empty canvas.
- Vertical axis derivation: `Roll.verticalAxis = 'track' | 'pitch'`; Global vertical drag reassigns track under pointer; Track view vertical drag transposes pitch; horizontal drag changes tick and locks axis when both axes move; transpose auditions grabbed note; key clamp `KEY_MIN..KEY_MAX`.
- Growth rows: Global view appends `tailGrowthRows` growth rows to last group via `viewSong(...)`; Track view uses `TRACK_VIEW_GROW_ROWS` (128) rows; growth rows belong to track group, marquee can target them, replace clears stale selection.
- Solo/group span: `surface.ts setSoloedLayers` and `mixer.ts soloedRows` expand group row spans.
- Hints: `app/store/hint.ts`, `HintBubble.tsx`, `hint-format.ts`; anchored mouse/spot bubbles, keyboard bottom breadcrumbs, tones (`normal/increase/decrease/info/warning/error`); `operation-fallback` reports unbound/invalid actions. CSS `.hint-layer`, `.hint-bubble`, `.hint-crumbs`.
- Selection scoping: Global edit scope = exposed tracks; Track scope = viewed track; hidden templates editable only in their track view; PianoPage shares `nbsView` scope.
- Keyboard: Space play/pause, Escape stop, `Shift+A` add track (`layer.add`), Ctrl+Z/Y undo/redo, Ctrl+S save, Ctrl+O open, Ctrl+A select all, Ctrl+F find, tools bindings in `keymap.ts`.
- Hidden templates: exposed tracks appear Global + dropdown; hidden only dropdown clip source; dropdown order Global, exposed in document order, hidden templates.
- `.wnbs` save/load, NBS/MIDI import/export adapters and playback resolution use unified track model.
- AGENTS interaction rules to remember: infer next meaningful operation when old axis meaning disappears; deterministic axis priority (horizontal over transposition; locked per gesture); audition grabbed note only; hint anchor pointer vs keyboard center; tick 0 origin shade; fit frames song and default row height within register band.

## UI verification and probes

- Build/type checks (run after every change):
  - `cd /home/cmy/Desktop/webnbs && npx tsc --noEmit`
  - `npx vite build` (only known warning: `[INEFFECTIVE_DYNAMIC_IMPORT] src/app/commands/project.ts ...`)
  - Formatter checks: `/tmp/fmt-research/lane-parent/build.sh && python3 /tmp/fmt-research/lane-parent/evaluate.py && python3 /tmp/fmt-research/lane-parent/clips_check.py` (verify paths under `/tmp/fmt-research` if present).
- Dev server: `http://127.0.0.1:5173`; log `/tmp/webnbs-vite.log`; pid file `/tmp/webnbs-vite.pid`. Start detached with:
  ```bash
  nohup ./node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort >> /tmp/webnbs-vite.log 2>&1 & echo $! > /tmp/webnbs-vite.pid
  ```
  Beware Vite command lock: an old PID (was 69548) can hold the lock while a new start fails; check log and kill only the known Vite PID, never `pkill -f` patterns that match shell commands.
- Headless Chromium CDP helper: `/tmp/wnbs-cdp.mjs` exports `launch(port, width, height)` and `seedSong()`; launch `/usr/bin/chromium --headless=new --remote-debugging-port=933X --user-data-dir=<fresh dir> --autoplay-policy=no-user-gesture-required --mute-audio --no-first-run about:blank`. Helpers: `cdp.click`, `cdp.rightClick`, `cdp.screenshot`, `cdp.mouse`, `cdp.send`, `cdp.events`, `cdp.navigate`, `cdp.waitFor`, `cdp.eval`.
- Seed flow: navigate to `/`, set `localStorage['webnbs.draft'] = JSON.stringify({version:2,savedAt:Date.now(),song})`, reload, wait `.lib-row-resume`, click it; resume navigates to NBS page; then click `.rail-btn[data-page=library]` if testing Library. IDs/classes changed in Library rewrite: `.lib-row-resume`, `.lib-layout`, `.lib-props .p-input`, `.lib-props .p-num-input`, `.lib-props .p-check`; old `.lb-*` selectors in older probes were updated.
- Probes (in `/tmp`, keep out of git):
  - `/tmp/rewrite-verify.mjs`: 12/12 pass on rewrite: resume/library title commit on blur/NumberField tempo commit/loop toggle, settings header+4 tabs, personalization themes/select accent, assist select functions, sustain dialog open, brush primitives, track view opens, no runtime errors. Needs real typing via CDP Ctrl+A + `Input.insertText` + Tab/blur; synthetic `input` direct assignment does not trigger Preact commit reliably. Assist operations need selection (use `runCommand('edit.selectAll')` or select notes) before opening dialogs.
  - `/tmp/rewrite-shots*.mjs`: screenshot capture scripts; `/tmp/rewrite-shots3.mjs` failed at clicking `#assist-panel .p-tab` after returning from settings (likely panel toggled/closed state; not an app assertion); `/tmp/rewrite-shots2.mjs` worked.
  - `/tmp/redesign-accept.mjs`: 15/15 pass before Library rewrite (library check updated partially; re-run may need selectors).
  - `/tmp/redesign-dialogs.mjs`: probes Find/About/Sustain/Instrument/Dialog primitive/Tools/Context; library selector updated; expect pass after selector updates.
  - `/tmp/wnbs-final-verify.mjs`: broad roll/track/context probe; most checks pass after updating Select value assertions, panel width >= 280, and clip options selector to document-wide `.p-select-option` (portal). Last run before final selector fix had clip failures due probe selector; re-run needed. Covers global label sticky/hit, marquee replace/shift/ctrl/alt exact cells, hidden panel marquee, track empty bands/grid pixels, placement center/template key, track reverse marquee, growth clear, empty track rows, track settings fields, clip add/remove, track context menu, etc.
  - `/tmp/test-global-blank.mjs`: global blank click placement; passed.
  - `/tmp/redesign-final-probe.mjs`: settings tabs controls, Shift+A, Ctrl+, behavior (Ctrl+, navigates to settings page rather than dialog; probe expected dialog and failed), library geometry probe expected `.lb-*` old selectors.
  - `/tmp/mobile-probe.mjs`: mobile 390px no horizontal overflow, no errors; re-run after Library/Settings rewrite to confirm responsive new layouts.
  - Other old probes: `/tmp/blender-redesign-probe.mjs`, `/tmp/capture-blender*.mjs`, `/tmp/ui-probe.mjs`, `/tmp/wnbs-probe*.mjs` are historical and may reference deleted legacy CSS/selectors.
- Screenshots inspected:
  - `/tmp/rewrite2-library.png` (new full library layout header, browser, inspector), `/tmp/rewrite3-library.png` (same after head cleanup), `/tmp/rewrite2-settings.png`, `/tmp/rewrite3-settings4.png` (theme cards), `/tmp/rewrite2-assist.png` (new assist panel), `/tmp/rewrite-nbs-global.png`, `/tmp/rewrite-nbs-track.png`, `/tmp/rewrite-piano.png`, `/tmp/rewrite-instrument-dialog.png`, `/tmp/rewrite-functions-menu.png`; `/tmp/blender4-*` captured after primitive color/checkbox/slider refresh (`shots4.mjs`).
- Verification lessons:
  - Drag with `Input.dispatchMouseEvent`, not synthetic `PointerEvent`: canvas calls `setPointerCapture`, which throws on inactive pointer and kills gesture before start.
  - Read state from DOM (`#progress-time`) or canvas pixels; screenshot forces a frame headless may not paint.
  - `--virtual-time-budget` and stale HMR modules are traps; hard reload when runtime disagrees with code. Vite old process/cache can serve stale CSS; restart server if computed styles look wrong.
  - Synthetic controlled-input value assignment may not fire Preact change; use real CDP keyboard or native setter + input event.
  - Installed Blender used for theme extraction: `/usr/bin/blender` 5.3.1; dump script examples in `/tmp/dump_theme.py` and `/tmp/dump_wcol.py`; headless `--background --factory-startup --python ...` works, GUI/Xvfb not needed.
  - `Select` list and `ColorPicker` panel portal to `document.body`; queries must search document, not parent panel.
  - `ColorPicker` themes apply CSS vars; `initializeAppearance()` runs at settings-body module load; default preset removes overrides so CSS accent #4772b3 applies.
- Probes are throwaway and not committed; tests are not added to repo unless user asks.

## Known issues / unfinished work

- Blender 5.3 component audit still needs final screenshot pass after primitive refresh: Settings General/Editor/Display/Personalization with square checkboxes, Find, Sustain/Clear/Pitch/Arpeggio, Instrument, AudioImport, MIDI import, LyricsQuick, Confirm, Shortcuts, PerformanceSetup, Library empty/brand/recents, Piano page chrome, mobile. Some labels in screenshot show native browser title tooltips; no custom tooltip primitive yet.
- `TrackSettingsPanel` width is now 280px; clip source options portal to body; old probe was fixed late and needs a fresh full run to confirm clip add/remove/context menu sequence.
- `rewrite-shots3.mjs` failed at clicking assist tab after settings roundtrip; `/tmp/rewrite-verify.mjs` passed assist brush tabs, so likely probe state not app bug; re-check.
- `redesign-dialogs.mjs` library check was updated to new selectors but not re-run after final changes; `redesign-accept.mjs` library check points to `.lib-layout`/`.lib-row` and expected old sheet width 1240; adjust if asserting old geometry.
- Formatter constants tuning not decided: W32/Wid8 improves energy by ~81k with more runtime; leave `NEAR_WIDTH=16`, `IDENTITY_WIDTH=8` until user prioritizes quality or runtime measured.
- Roll engine remains a large prototype implementation; interaction design has been repaired model-first but a true from-zero rewrite of its internal architecture is still open. Do not patch legacy layer semantics; follow AGENTS model rules.
- CSS cleanup: `primitives.css` has `.p-menu` appended at bottom after initial creation; earlier duplicate menu definition in `blender.css` is gone. Check `.dlg-slider` usage removed from dialogs but CSS `.dlg-slider` may be unused. `.p-tab` active styling and `.p-tabs` height should be eyeballed against Blender.
- Some legacy surface class names/IDs remain intentionally in dialogs/engine for compatibility and tests, but legacy stylesheets and override wars are deleted. Remaining "legacy" references in non-UI core/app code describe wire/format behavior (e.g., NBS/MIDI/RSNBS, storage keys) and are factual; do not blindly remove.
- `AGENTS.md` remains at `origin/main`; user has not approved previously proposed AGENTS documentation updates. Do not change without approval.
- `package.json` name/version untouched.
- `.wnbs` writer/reader and NBS/MIDI adapters were not rewritten in this turn; their tests/corpus validation should be re-run if touched.
- No tests committed; probes live `/tmp`.

## Next steps (prioritized)

1. Run `npx tsc --noEmit`, `npx vite build`, then all fresh probes (`/tmp/rewrite-verify.mjs`, `/tmp/redesign-dialogs.mjs`, `/tmp/wnbs-final-verify.mjs`, `/tmp/mobile-probe.mjs`) against a freshly restarted Vite server and fix any real regressions from new Library/Settings/Assist markup and primitive styling.
2. Finish Blender 5.3 component fidelity pass using installed `/usr/bin/blender` theme values and screenshots: buttons (flat grey fill, outline #3d3d3d, blue active/primary, red-text-danger), text/number fields, Select popup, square checkboxes/radios, full-height slider, Tabs, menus, panels/headers, dialogs, color picker, tooltips if time.
3. Visually verify all dialog/screen screenshots listed above; polish spacing/widths on Library inspector (current max 760px rows), Settings page, track settings inspector, and mobile layouts. Ensure no legacy class selectors remain unstyled after CSS deletion (run class-vs-selector audit script again).
4. Re-run clip add/remove and track context actions probe; ensure disabled/refused actions still give toast/hint feedback.
5. Continue full rewrite of roll engine internals toward model-first architecture if requested; keep IDs/gesture behavior stable. Consider splitting `engine/roll` into clean model modules instead of prototype methods.
6. Optional: replace native title tooltips with shared tooltip; tune formatter `NEAR_WIDTH`/`IDENTITY_WIDTH` with measured runtime and corpus metrics; add formatter docs only if user asks.
7. Only with explicit user approval: review/update `AGENTS.md`, update docs/commit history, push. Keep `HANDOFF.md` current whenever context is at risk.

## Useful snippets

```bash
# type check + build
cd /home/cmy/Desktop/webnbs && npx tsc --noEmit && npx vite build

# fresh dev server
cd /home/cmy/Desktop/webnbs && nohup ./node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort >> /tmp/webnbs-vite.log 2>&1 & echo $! > /tmp/webnbs-vite.pid

# probe run
node /tmp/rewrite-verify.mjs
node /tmp/wnbs-final-verify.mjs
node /tmp/mobile-probe.mjs

# Blender 5.3 theme dump
blender --background --factory-startup --python /tmp/dump_theme.py 2>/dev/null | grep -E '^(ui |wcol_|font|scale)'
blender --background --factory-startup --python /tmp/dump_wcol.py 2>&1 | tail -30
```

- Key file paths recently changed: `src/main.tsx`, `src/styles/{tokens,base}.css`, `src/ui/primitives/{Button,Dialog,Icon,Menu,NumberField,Toggle,Slider,TextField,ColorPicker,Tabs,Panel,Select,primitives.css}`, `src/ui/shell/{App,Sidebar,AssistPanel,FunctionsMenu,ContextMenu,HintBubble,shell.css,rail.css,hint.css,assist.css}`, `src/ui/pages/library/{LibraryPage.tsx,library.css}`, `src/ui/pages/settings/{SettingsPage.tsx,settings-page.css}`, `src/ui/pages/nbs/{NbsPage,Toolbar,StatusBar,CanvasToolBar,TrackSettingsPanel,PianoRollView,nbs.css}`, `src/ui/pages/piano/{PianoPage,PianoSurface,piano-window.css}`, `src/ui/dialogs/*` + CSS, `src/core/tracks/format.ts`, `src/core/tracks/view.ts`, `src/engine/roll/{panel-labels,marquee,interaction-notes,interaction-pointer,interactions,interaction-panel,surface,render,paint-*,panel-draw,piano-*,view-chrome}.ts`, `src/ui/pages/nbs/roll-mount.ts`.
- Archive branch reminder: `wip/blender-ui-refactor` at `a19eb12` is old pre-track-model work; never merge it. Current `main` is the rewritten design.
