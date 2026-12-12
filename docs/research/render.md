# 02 — Renderer & View Layer Inventory (miaunoteblock)

Scope read: `piano_roll.js` (10983L), `segment_piano_window.js` (3309L), `views/*.js`, `modules/09-piano-roll.js`, `07-tabs.js`, `20-mobile.js`.
Headline fact: there are **two independent rendering engines**, not one.
- `PianoRoll` (window.PianoRoll) — the NBS grid editor **and** the segment timeline editor (mode branch inside `render()`).
- `SegmentWindow` (window.SegmentPianoWindow) — the pitch/time piano roll used by the `piano` view and the floating per-lane windows.

## 1. Canvas layering & render pipeline

| Aspect | PianoRoll (`piano_roll.js`) | SegmentWindow (`segment_piano_window.js`) |
|---|---|---|
| Canvases | main `#piano-roll` (index.html:176-180) + overlay canvas created at runtime (`:724-736`, absolute, `pointer-events:none`, `z-index:2`) | main canvas + offscreen scene canvas + separate velocity canvas `velCanvas` (`:436-438`) |
| Static cache | none in practice (offscreen layer fields `:288-297` are dead; comment `:8578` says the offscreen cache was removed) | real: `_scene` blitted each frame, rebuilt only on `_sceneDirty` (`:1635-1662`, `:1664-1733`) |
| Loop | `_startAnimLoop` rAF throttled to **30 fps / 33 ms** (`:4203-4227`); only running while note animations/highlights live | `startLoop`/`stopLoop` — one rAF, one full `draw()` per frame, **no fps cap**, runs while visible (`:1369-1387`); started by owner (`piano_roll_view.resume`) |
| Frame coalescing | `requestRender` (`:8476-8490`): one rAF per frame, plus **synchronous** fallback when last draw >120 ms ago | none — `draw()` is called directly by the loop; all state changes just set `_sceneDirty` |
| Blit/composite | `alpha:true` canvas so CSS/background image shows through (`:777-786`) | backdrop painted opaque in scene (`C.bg`) then overlays |
| Overlay use | playhead + progress mark on overlay while paused; overlay **hidden during playback** and playhead drawn into main canvas to save a composite layer (`:1336-1343`, `:8614-8631`) | no second full-screen canvas; overlays drawn straight onto main canvas each frame |
| DPR / scale | `_maxRenderScale = min(devicePixelRatio,2)`, then `sqrt(RENDER_PIXEL_BUDGET/displayArea)` with floor 1 (`:704-716`); `_resizeCanvasBackingStore` sets backbuffer + `ctx.scale(dpr)` (`:766-800`) | plain `devicePixelRatio`, no cap, no budget (`:1330-1360`) |
| Adaptive quality | `_trackFrameCost` (`:841-889`): rolling 30 samples, only while `isPlaying`; avg > 1.6×budget → `_renderScale -= 0.25`; avg < 1.1×budget sustained 1.5 s → `+0.25` up to max; 2 s cooldown; frozen during any drag (`_isDraggingGesture :809-819`); gaps >200 ms reset samples | none |
| Rebuild triggers | container resize, DPR change, focus/visibilitychange (150 ms dedupe, `:1457-1478`) | `needLayout` flag → `resizeCanvas()` (`:1330-1360`), set by view (`refreshSelectors` in `piano_roll_view.js`) |

`render()` (`:8512-8645`) draw order: clear → bg → grid → muted overlays → selected-row highlight → notes → lyric rows → audio rows → animated notes → sustain preview → find highlight → progress bar → timeline → track panel → playhead → pulse ring → marquee. Nothing is skipped by a dirty flag — see §6.

## 2. Coordinate model

**PianoRoll (both modes)**
- `x = tick*cellW*_zoomX() - scrollX + _editOriginX()` (`:1532-1534`); inverse `floor / round / float` variants (`:1506-1519`).
- Grid cell = `cellW×cellH` = 32 px desktop / 24 px mobile (`getConfig :22-30`); **1 tick = 1 cell width, 1 layer = 1 cell height**; notes are one cell.
- `_editOriginX()`: NBS = `_currentPanelWidth` (220 desktop / 134 mobile, animated collapse), segment mode = fixed `120` (`:1501-1503`, `:2397`). `_editOriginY()` = `timelineHeight` = bar height (28/48/72) + `RULER_BAR_HEIGHT` 28 (`:16-19`, `:967-997`).
- Zoom state: `zoom` (0.15..4) × `zoomX` × `zoomY`; `_zoomX()` returns `_segZoomX` in segment mode so the two modes never share horizontal zoom (`:8051-8057`); `setZoom` resets `zoomX=zoomY=1` (`:8059-8084`).
- Scroll: `scrollX` clamped by `_getMaxScrollX` = content width − view width **+ one extra screen of margin** (`:891-902`); `scrollY` free (≥0). Segment mode keeps a fully separate `_segScrollY` (`:2421-2438`).
- Row axis ≠ layer axis: rows are an interleaved list of lyric/audio "extra lanes" (placed by `after`) and NBS track rows; every y↔row↔layer conversion goes through `_rowLayout()` (signature-cached, `:1616-1673`).
- Timeline zones (`progress` bar / `ruler`) computed per frame and mirrored when `timelineAtBottom` (`:1079-1128`).
- View state persisted per tab: `zoom/scrollX/scrollY` saved and restored by `07-tabs.js:199-201, 239-250`.

**SegmentWindow**
- `tickToX = KEYBAR_W(54) + (tick - viewStart)*pxPerTick`; `keyToY = stageTop + (maxKey-key)*rowH - scrollY` (`:1414-1425`).
- `pxPerTick` clamped 0.5..48 (`zoomTicks :2433-2441`); `rowH` clamped 8..40, default 16 (`:25-28`, `setRowH :1306-1320`).
- Absolute-pitch axis (`absolute:true`, used by the piano view): `axis = MIDI - 21`, range 0..87 (`:35-38`), extended by `ensureAxisCoversNotes` for illegal notes.
- `scrollY` deliberately unclamped at both ends by half a view (`keyScrollLimits :1294-1300`).

## 3. Public API (what the rest of the app calls)

| Surface | Members |
|---|---|
| `window.PianoRoll` (`:10980`) | `new PianoRoll(canvasId)`; ~200 prototype methods. Groups: **data** `setNotes/setNotesData/addNote/removeNote/removeNotesByIds/removeNotesInLayer/updateNote/getNotes/paste/copySelected/duplicateSelected/deleteSelected` (`:7587-7840`, `:8007`); **selection** `selectAll/selectNotes/selectNotesInLayer/getSelectedNotes/getSelectedNoteIds/filterSelectionByInstrument/clearSelection`; **view** `setZoom/setZoomAxis/zoomSegment/zoomSegmentLanes/initSegmentZoomDefault/resetZoomAxis/scrollToTick/getZoom/getCurrentTickScreenX` (`:8051-8290`); **render** `render/requestRender/requestFullRedraw/redrawPlaybackOverlay` (`:8409-8490`); **mode/geometry** `setSegmentsEditMode/setSegments/setSegmentLanes/setLyricLanes/setAudioLanes/setAudioBuffers/setTimelinePosition/setTimelineBarHeight/setBottomReserve/setPanelCollapsed/updatePanelWidth/setLayerGroups/setSegmentAnnotationMode/setSegmentMuteInfo/setTimelineMapMode/setSegmentPreviewMode`; **playback** `seekToTick/animatePlayheadTo/highlightPlayingNotes/clearPlayHighlights/clearTrackHighlights`; **cosmetics** `setInstrument/setPanelAlpha/setTrackPanelAlpha/setGridOpacity/setVolumeOpacityEnabled/setOctaveLabelSetting/setNoteExtraEnabled/setNoteDisplayConfig/getNoteDisplayConfig/setTrackHighlight*/setAssistConfig/setFindHighlight/setSelectedKey/getSelectedKey/setTrackInfo/getTrackInfo` |
| `PianoRoll` callbacks | ~40 nullable `this.onX` fields assigned from the outside (`:413-560`): `onNoteAdded, onNoteGroupAdded, onNotesChanged, onNoteDragStart, onEraseStart, onNotePreview, onSelectionChanged, onContextMenu, onTimelineSeek, onTimelineContextMenu, onSeek, onPianoKeyClick, onMoveTrack, onReorderTrack, onDeleteTrack, onSetTrackVolume, onVolumeChangeStart, onTrackRename, onSelectAllInLayer, onAddTrack, onTrackSelectChanged, onPerformanceLayersChanged, onSegmentScroll, onSegmentSelect, onSegmentCommit, onLyricClip*(Edit/Create/Commit/Select/ContextMenu/Lane CRUD), onAudioClip*(…), onAddLyricLane…`. Plain property assignment — no event bus. |
| `window.SegmentPianoWindow` (`:3267-3309`) | `open(seg)`, `createEmbedded(lane, seg, opts)`, `closeAll()`, `refresh()`, `refreshLane(id)`, `closeLane(id)`, `isOpen()`, `hasFocus()`, `getSettings()/setSettings(patch)`, `shouldUseFullscreen()`, `ROW_H_MIN/MAX` |
| `SegmentWindow` instance (used by `piano_roll_view.js`) | `build/destroy/focus/startLoop/stopLoop/resume/suspend`, `refresh/resync/invalidate/commitEdit`, `setSegment/setLayoutMode/setSize/setTool/setGrid/cycleGrid`, `setRowH/changeRowH/zoomTicks/autoFit`, `fitToNotes`(via view `fit`), `focusInstrument/setOnlyCurrent/scopeInstrument`, `syncTexts`, `currentLayer/selection`, `applySettings` |
| Cross-module contracts | `SegmentWindow` reaches the app through `window.WebNBS.host` (`:105`): `pushUndo/performUndo/performRedo/segmentSync/markDirty/seekToTick/segmentEnsureLaneLayers/state`. `PianoRoll` reaches `window.WebNBS`, `AudioEngine`, `CustomInstruments`, `localStorage`. |

## 4. Input handling

**PianoRoll canvas (NBS + segment timeline)** — `_bindEvents :1381-1497`, `_onMouseDown :4988`, `_onMouseMove :5400`, `_onMouseUp :5650`, `_onWheel :5855`, `_onTouch* :5957/:6317/:6648`

| Gesture | Operation |
|---|---|
| L-click empty (default tool), no drag | place note at (tick, layer) via `onNoteAdded` (`_pendingPlace` → `_placeNoteAt :7142`) |
| L-click note | select (+shift/ctrl/meta toggle), audition sound, arm drag (`:5481-5505`) |
| L-drag note past 6 px (`_dragThreshold`) | move selection in tick/layer with live preview (`_beginDragPreview :3916`, `_finalizeDragMove :3988`) |
| L-drag empty | marquee select, anchored to grid coords, edge auto-scroll (`:5440-5452`, `_startEdgeAutoScroll :7876`) |
| select tool | click = toggle; drag empty = additive marquee (`:5213-5230`) |
| eraser tool | press → `onNoteDragStart` (one undo) + `_eraseAt`; drag keeps erasing per cell (`:5232-5236`, `_eraseAt :7467`) |
| brush tool | nearest-tick placement with `getSelectedKey()`, per-cell dedupe while dragging (`:5238-5258`, `_placeBrushNote :7214`) |
| performance / track-select mode | click row toggles layer in selection list (`:5260-5281`) |
| Middle button | on note = "sweep erase" (one undo per gesture); on empty = pan (`:5293-5304`, `_middleEraseStart :7446`) |
| Space + L-drag | pan (`:5021-5031`; keydown/keyup `:1480-1492`) |
| R-click | context menu only — explicitly never pans/seeks (`:5006-5011`, `_onContextMenu :5316`) |
| Wheel | Ctrl/meta = whole zoom `1 - dy*0.0025` clamped 0.2..5, anchored at cursor (`:5874-5882`); Shift = horizontal scroll; else X/Y scroll; Alt while hovering a selected note = pitch ±1 / ±12 (`_tryWheelPitchAdjust :5808`); over volume knob = ±2 volume (`:5871-5881`) |
| Top progress bar drag | scroll the view (not seek) (`:5034-5045`) |
| Ruler click / drag | seek (click animates, drag follows pixels, 6 px threshold) (`:5093-5101`, `:5716-5735`) |
| Playhead line ±6 px | pixel-precise playhead drag, snapped on release (`:5103-5125`) |
| dblclick | volume knob reset to 100; lyric clip create/edit (`:1433-1439`) |
| Track panel | buttons (mute/solo/lock/add/more), volume knob drag 0.4 %/px with pointer lock, drag handle → animated reorder (`:5148-5185`, `_hitTestTrackPanel :6928`) |
| Touch 1-finger on note | 600 ms long-press → scale animation, release opens context menu; move >10 px converts to note drag (`:5930-5955` state table) |
| Touch 1-finger empty | long-press marquee retained; quick release = place note |
| Touch 2-finger | free-axis pinch: horizontal → `_pinchZoomHorizontal`, vertical → `setZoomAxis('y')`, no axis lock (`:5972-6000`) |
| Segment mode extras | block body drag = move, 7 px edges = resize/trim, blank swipe vertical = scroll lanes / horizontal = seek, tap = seek, ~450 ms long-press block = open full-screen roll (`:5972-6320`, `_segMouseDown :3240`) |

Keyboard on the canvas path is only **Space** (pan modifier). App-level key handling lives outside this surface (`12-keyboard.js`, `26-piano-keyboard.js`).

**SegmentWindow** — `onCanvasDown :2460`, `onWheel :3042`, `onVelDown :3081`, `onKey :3103` (capture-phase on root, `:676-678`)

| Input | Operation |
|---|---|
| L on ruler | seek via host (`beginSeek :2568`) |
| L on keyboard bar | audition + set default velocity from horizontal position (20..200 across 54 px) (`previewKey :2598`) |
| L on note | move; right 5 px edge (`w>8`) = resize (`beginResizeNote :2794`) |
| L empty (draw tool) | draw-drag, one note per (tick,key) cell (`beginDraw :2653`, `drawAt :2673`) |
| select tool | click toggles, drag empty = marquee (`hitTest` first) |
| erase tool | `pushUndo` + delete, drag continues |
| Middle drag | pan X/Y (`beginPan :2547`) |
| Wheel | rows scroll; Ctrl = rowH zoom at cursor (0.88/1.14); Shift = tick zoom (0.88/1.14); Alt over an overlapping group = cycle which note is on top (`:3042-3078`, `cycleTempTop :1621`) |
| Velocity lane drag | velocity 0..200 for hit groups (`:3081-3101`) |
| 2 pointers | pinch: dominant axis decided once (>8 px delta), applied on last finger up only (`:2393-2418`, `applyPinch :2420`) |
| Keys | Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y undo-redo, Ctrl+C/V, Delete/Backspace, **Space = global play toggle**, arrows nudge selection (or scroll when nothing selected), `B`/`D` draw, `E` erase, `S` select (`:3103-3160`) |

## 5. Hit-testing rules

| Site | Rule |
|---|---|
| `_getNoteAt` (`:3741-3753`) | reverse linear scan of `notes` (last = topmost), cell rect `[x, x+cellW) × [y, y+cellH)`; **O(n) per call** |
| `_getNotesInRect` (`:3755-3770`) | AABB overlap with cells |
| `_hitTestTrackPanel` (`:6928`) | cached per-row button layout (`_getTrackButtonLayout :9374`); name row = text cursor |
| lyric/audio clips | `_hitLyricClip :3489`, `_hitAudioClip :1907`: `move` / `left` / `right` zones with pixel-inset edges |
| `_segHitTest` (`:2478-2510`) | reject y above `getSegmentAreaTop()` or x left of panel; reject within 4 px lane top/bottom; reverse render order; edge = 7 px for trim; special `lyric` lanes delegate, `audio` lanes are non-hit |
| `SegmentWindow.hitTest` (`:2316-2338`) | groups sorted by `noteZ`, reverse; y must be inside the key row band; x inside `tickToX(start)..+noteWidth`; `noteEditable` filter; `edge='right'` when width >8 and within 5 px |
| `hitGroupAt` (`:2347`) | nearest group by horizontal distance, tolerance `max(6, pxPerTick*2)` — used by velocity lane |
| `axisAtBar` (`:1489-1505`) | black keys first (narrow 62 %-width strip), else white-key face math |

## 6. Per-frame vs cached

Per frame (PianoRoll `render()`): clear, background fills, full visible grid incl. row-parity backgrounds, muted overlays, note bodies + text/icon/pitch labels, lyric blocks, audio blocks + waveforms, animations, sustain preview, find highlight, progress bar + minimap blit, ruler, track panel with buttons/knobs, playhead, marquee.

Cached: minimap bitmap `_miniMapCanvas` (rebuilt on `_miniMapDirty` only, `:1142-1215`), note spatial index `_notesByTick` + layer→instrument map (`:8491-8505`, dirty flag `:8507`), instrument color map (`:8026-8050`), audio waveform peaks `_audioPeaks/_wavePeaks` (`:2025-2097`), segment thumbnails `_segThumbCache` (`:2694-2800`), row layout (`:1616-1622`).

Per frame (SegmentWindow `draw()`): scene blit + playback key flashes, note anims, scanline highlight, playhead, marquee, velocity (only when `_velDirty || sceneRedrawn`). Cached in scene: row bands, 3-level grid, note bodies, keyboard bar, ruler (`:1664-1733`); group build cached by `_ver` (`:1568-1585`).

Note: `_fullRedrawNeeded` is written 144 times in `piano_roll.js` and **never read** — it is vestigial state.

## 7. Three views and how the engine is embedded

| File | Responsibility |
|---|---|
| `views/view_manager.js` (189L) | registry + `switchTo` with `enter/exit/reenter/suspend/resume`; `MODE_ORDER = nbs/segment/piano`; `syncSwitch` writes `#edit-mode-switch[data-mode]`, body classes `view-*`, `state.activeView`; `visibilitychange` suspends/resumes only the current view (`:69-77`); ArrowLeft/Right cycles modes (`:150-160`); `fit()` delegates to the view's `fit` |
| `views/nbs_view.js` (21L) | NBS grid mode: `enter` drops `segment-edit-mode` class and calls `exitSegmentsEditMode()` |
| `views/segment_view.js` (27L) | segment timeline mode: `enter` → `enterSegmentsEditMode(resume)`, `exit` → `exitSegmentsEditMode`, `openSegment(seg)` → piano view |
| `views/piano_roll_view.js` (626L) | owns its own toolbar DOM (`.prv`, `:170-230`) inside `#main-content`; two scopes: `song` (synthetic doc `__song__` built from `state.notes` via `makeSongDoc :66-92`) and `segment` (one segment object). Creates **one embedded `SegmentPianoWindow`** into `.prv-surface` (`createWin :378-400`) and destroys it on scope/exit. Write-back: `commitSong` diff (keeps object identity, preserves notes added externally, `:105-152`), `resyncSong` after undo (`:154-166`). Instrument filter pushed to `AudioEngine.setInstrumentFilter`. Loop ownership: `suspend/resume` ↔ `win.stopLoop/startLoop`. Exit composes/captures the segment model (`:490-520`) |

Reuse pattern: `PianoRoll` is a **shared singleton engine** (`state.pianoRoll`) serving both `nbs` and `segment` views (mode branch at `render() :8523-8539`); the `piano` view uses the **other** engine in embedded mode, on a per-view instance. `07-tabs.js` and `09-piano-roll.js` mutate the shared singleton directly (`state.pianoRoll.scrollX = 0`, `trackInfo = {}`, `trackCount = …`), so the engine has no encapsulation boundary.

## 8. Performance constraints stated in comments

- `RENDER_PIXEL_BUDGET = 3_200_000` device px; downscale by `sqrt`, floor 1.0; DPR cap `min(DPR,2)` (`:15-16`, `:704-716`).
- Frame-cost governor: 1.6× budget → step down 0.25; ≤1.1× budget for 1.5 s → step up 0.25; 2 s cooldown; disabled while dragging; samples dropped on >200 ms gaps; needs ≥15 samples (`:836-889`).
- Animation loop hard-capped at 30 fps / 33 ms (`:4203-4227`).
- `requestRender` synchronous fallback if no frame for 120 ms — explicit guard against "frozen after refocus" (`:8476-8490`).
- Canvas rebuild economy: only resize backbuffer when pixel size changes (`:766-772`); ~150 ms dedupe after rebuild (`:1464-1471`); rebuild on focus/visibilitychange to escape software rasterization (`:1457-1478`).
- Draw only the visible tick range using the per-tick index (`:10450-10460`); color bucketing to reduce `fillStyle` switches (`:10473`); row-background runs merged into one path/fill per parity (`:10270-10295`).
- Segment mode: high-frequency `localStorage` writes throttled (`:8139`, `segment_piano_window.js:720`); pinch defers all scaling to finger-up (`:2393-2418`); waveform peaks cached.
- SegmentWindow: scene redraw only when dirty, velocity only when dirty (`:1635-1661`); grid precomputed per octave/key face rather than per pixel.

## Residual risks / open questions for the rewrite

1. **Two renderers, duplicated semantics**: colour palettes, pitch tables, instrument offsets and hit rules are duplicated (`INSTRUMENT_OFFSET_FALLBACK` in both `piano_roll.js:71-79` and `segment_piano_window.js:40-44`; `NOTE_BLOCK_NAMES`/`MINECRAFT_PITCH_*` vs `instrumentBand`).
2. `PianoRoll` is a ~200-method god object with no encapsulation; at least 8 modules poke its raw fields (`scrollX`, `zoom`, `trackInfo`, `trackCount`, `playheadTick`, `_lastTickTime`, `_tickDuration`). The TS rewrite needs an explicit store facade.
3. Hit-testing is O(n) linear scans everywhere; there is a draw-time spatial index but no reusable hit index.
4. Dead code that will mislead a port: `_fullRedrawNeeded` (write-only), `_staticLayer*` fields, `doubleTapDelay`/`_lastTap{Time,X,Y}` (declared, never read), `zoomX` in NBS mode (always 1).
5. Coordinate duplication: `_editOriginX` differs per mode (220/134 vs 120), `timelineHeight` is recomputed inside `setTimelinePosition`, and segment mode keeps a parallel `_segScrollY` + `_segZoomX` — the coordinate model must be made single-sourced or these will drift.
6. Views mutate the engine synchronously and rely on `document`-level CustomEvents (`webnbs:instrumentchange`, `webnbs:languagechange`) instead of a typed store; behaviour will change if the event order changes.
7. `piano_roll_view` writes `state.notes` in place to preserve array identity (`:105-152`) — a store-based rewrite must reproduce identity semantics or undo/history breaks.
