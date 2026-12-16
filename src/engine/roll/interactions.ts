/**
 * Mouse interaction for the roll: the public intent contract, the listener mount, the method face,
 * and the press that starts a gesture.
 *
 * Pointer gestures are decided on the roll and keep their outcome in transient fields on the same
 * object; this layer installs the listeners and runs that state machine on those fields. The press
 * is decided here, the move pass and the release continue it in `interaction-pointer.ts`, the note
 * grid is `interaction-notes.ts`, and the track panel is `interaction-panel.ts`.
 *
 * The roll owns the document, so an edit the canvas cannot make by itself — add, move, delete,
 * select, seek — is reported through `RollIntents` instead of being invented here. The visual half
 * stays in this layer: the note cells actually painted, the selection overlay and the camera. Menus
 * are drawn into the HTML overlays the shell owns — `#context-menu` for every menu whose contents
 * the application decides, `#track-more-menu` for the touch-width track menu — and the method names
 * stay attached to the roll (`_hitTestTrackPanel`, `_commitTrackVolumeLevel`, `_eraseAt`,
 * `_placeBrushNote`, `_snapDragPositions`, ...) so the wheel, touch and note lanes reach the same
 * entry points instead of growing their own copies.
 */

import { GAIN_UNITY, volumeLevelFromGain, type Gain, type VolumeLevel } from '@/core/music/gain';
import type { PanAngle } from '@/core/music/pan';
import type { Roll, RollNote, TrackInfo } from './roll';
import type { HintSource, HintSpot, RollHint } from './hints';
import { reportReject } from './hints';
import type { NoteMove, NewNote, PanelHover, TrackDragKind, TrackPanelHit } from './interaction-notes';
import type { MarqueeRect } from './marquee';
import {
	clearSelection,
	closeRollOverlays,
	eraseAt,
	isReadOnlyMode,
	isTouchLike,
	laneAt,
	middleEraseAt,
	middleEraseStart,
	noteAt,
	notifySelection,
	isPlacementLayer,
	placeBrushNote,
	placeNoteAt,
	placementKey,
	placementRow,
	pointOf,
	pointerIdOf,
	registerAssistRoll,
	selectNote,
	selectionCount,
	toggleTrackSelect,
	updateSustainPreview,
} from './interaction-notes';
import {
	clearTrackPanelTooltip,
	commitTrackReorderIfPending,
	commitTrackVolumeLevel,
	dragRowOfHit,
	finishTrackVolumeKnobDrag,
	handleTrackPanelHit,
	hitTestTrackPanel,
	lockKnobPointer,
	openNameEditor,
	previewTrackVolumeLevel,
	settleTrackDrag,
	showTrackMoreMenu,
	startTrackAnim,
	stopTrackAnim,
	toggleTrackSolo,
	tryTrackVolumeKnobDoubleClick,
	unlockKnobPointer,
	updateTrackDrag,
} from './interaction-panel';
import {
	beginDragPreview,
	beginPlaybackViewHold,
	contextMenu,
	endPlaybackViewHold,
	finalizeDragMove,
	mouseMove,
	mouseUp,
	moveSelectedNotes,
	scrubTo,
	seekToTick,
	showRollContextMenu,
	snapDragPositions,
	stopEdgeAutoScroll,
	updateDragPreview,
	updateEdgeAutoScroll,
} from './interaction-pointer';
import {
	beginMarqueeSelection,
	makeSelectionRect,
	selectByRect,
	selectionModeOf,
	selectionRectTo,
	setMarquee,
	type SelectionMode,
} from './marquee';

// ============ Intents ============
export type { NoteMove, NewNote } from './interaction-notes';

/**
 * The edits a gesture may request, forwarded to the application unchanged.
 *
 * The five required members are the ones no canvas can carry out: they change the song. Everything
 * below them is optional because a shell that has no track panel, no menu or no read-only mode can
 * simply omit it — the gesture then keeps its visual behaviour and reports nothing.
 */
export interface RollIntents {
	onAddNote(tick: number, layer: number, key: number): void;
	onMoveNotes(moves: NoteMove[]): void;
	onDeleteNotes(ids: string[]): void;
	onSelect(ids: string[], additive?: boolean): void;
	onSeek(tick: number): void;
	/** Structured feedback for the shell's hint bubble; the surface never names a word. */
	onHint?(hint: RollHint, source: HintSource, spot?: HintSpot | null): void;

	// ---- Bulk placement / edit transactions ----
	/** A batch of notes (sustain placement). When absent, `onAddNote` is called per note. */
	onAddNotes?(notes: NewNote[]): void;
	/** A gesture starts, so the app layer can record an undo point. */
	onEditStart?(): void;
	/** This layer already wrote the notes into its own state, so the app layer can sync. */
	onNotesChanged?(notes: RollNote[]): void;
	/** Stereo positions a pan gesture wrote; one call carries every changed selected note. */
	onSetPan?(changes: readonly { id: string; pan: PanAngle }[]): void;
	onSelectionChanged?(notes: RollNote[]): void;
	/** Previews one note (clicking an existing note / the placement cue), with its full voice when known. */
	onNotePreview?(instrument: number, key: number, source?: { gain?: Gain; pan?: PanAngle; detune?: number }): void;
	/** Sensory volume-level envelope of a sustaining instrument, in percent 0..100; without it the sustain run stays constant. */
	sustainVolumePercent?(instrument: number, startVolumePercent: number, elapsedMs: number): number;
	/** Current tempo (ticks/second), used by the sustain envelope to convert time. */
	ticksPerSecond?(): number;

	// ---- Menus ----
	onContextMenu?(x: number, y: number, ids: string[], isLongPress: boolean): void;
	/** A pure track label was clicked in Global view: enter that track's Track view. */
	onOpenTrack?(layer: number): void;
	/** The trailing new-track slot was clicked in Global view. */
	onNewTrack?(layer: number): void;
	onTimelineContextMenu?(clientX: number, clientY: number, tick: number): void;
	onTrackContextMenu?(layer: number, clientX: number, clientY: number): void;
	onAddTrackMenu?(clientX: number, clientY: number): void;
	onLyricLaneContextMenu?(lane: number, tick: number, clientX: number, clientY: number): void;
	onAudioLaneContextMenu?(lane: number, tick: number, clientX: number, clientY: number): void;

	// ---- Track info panel ----
	onTrackChanged?(layer: number, info: TrackInfo): void;
	onSetTrackGain?(layer: number, gain: Gain): void;
	onTrackGainChangeStart?(layer: number): void;
	onTrackRename?(layer: number, name: string): void;
	onToggleSolo?(layer: number): void;
	onDeleteTrack?(layer: number): void;
	/** Moves a track one row at a time (the fallback when there is no reorder callback). */
	onMoveTrack?(layer: number, dir: number): void;
	/** Drag reorder landing: move layer `from` to layer `to`. */
	onReorderTrack?(from: number, to: number): void;
	onReorderLyricLane?(lane: number, after: number): void;
	onReorderAudioLane?(lane: number, after: number): void;
	onDeleteLyricLane?(lane: number): void;
	onRenameLyricLane?(lane: number, name: string): void;
	onDeleteAudioLane?(lane: number): void;
	onRenameAudioLane?(lane: number, name: string): void;
	onSelectAllInLayer?(layer: number): void;
	onPerformanceLayersChanged?(layers: number[]): void;
	onTrackSelectChanged?(layers: number[]): void;

	// ---- Lyric/audio lane block interaction (implemented by the track subsystem; this layer only forwards the press position) ----
	onLanePress?(kind: 'lyric' | 'audio', lane: number, x: number, y: number): void;
	onLaneDoubleClick?(x: number, y: number): void;

	/** Read-only mode: only pan / progress bar / ruler / playhead drags remain. */
	isReadOnly?(): boolean;
}

/** Injects the intent table; pass `null` so this layer edits its own state directly (standalone canvas / demos). */
export function setRollIntents(roll: Roll, intents: RollIntents | null): void {
	roll._intents = intents;
}

// ============ Module augmentation ============
/**
 * Transient fields the event layer writes.
 *
 * `roll.ts` declares only the few the gesture tests read; the rest are the transient fields of this
 * layer. All of them are initialised in `bindRollEvents`, so they are still undefined before the events
 * are bound. The marquee rect lives in `_selectionRect` and is accessed only through `marquee.ts`.
 */
declare module './roll' {
	interface Roll extends RollInteractionMethods {
		_intents: RollIntents | null;
		_eventsBound: boolean;
		_eventsDisposers: Array<() => void>;
		/** A menu was just closed: this press only dismisses the leftover and places no note. */
		_suppressNextClick: boolean;
		_lastMouseX: number;
		_lastMouseY: number;
		_rightDragMoved: boolean;
		_isErasing: boolean;
		_erasedNoteIds: Record<string, boolean>;
		_lastPaintTick: number;
		_lastPaintLayer: number;
		_strokeAdded: number;
		_timelineDragStartX: number;
		_timelineDragMoved: boolean;
		_lyricLaneClick: boolean;
		_audioLaneClick: boolean;
		_trackPanelHover: PanelHover | null;
		_trackPanelPressed: PanelHover | null;
		_draggedTrackLayer: number;
		_dragTargetLayer: number;
		_trackDragGrabY: number;
		_trackDragKind: TrackDragKind;
		_addEntryReleaseAt: number;
		/** Hit rect of the "add track" button, written by the track panel painter; null while it is not painted. */
		_addEntryBtnRect: { x: number; y: number; w: number; h: number } | null;
		_edgeScrollRAF: number | null;
		_edgeScrollDx: number;
		_edgeScrollDy: number;
		_edgeCurrentX: number | null;
		_edgeCurrentY: number | null;
		_knobPointerLocked: boolean;
		_knobLockBindings: boolean;
		readOnly: boolean;
	}
}

// ============ Mounting ============
/**
 * Installs the mouse listeners on the canvas and the window.
 *
 * The window pairs are not redundant: a drag that leaves the canvas (over the track panel, an HTML
 * overlay or outside the page) must still move and finish, otherwise a marquee freezes mid-drag and
 * the next press inherits a stale selection. Calling this twice is a no-op.
 */
export function bindRollEvents(roll: Roll): void {
	if (roll._eventsBound) return;
	roll._eventsBound = true;
	registerAssistRoll(roll);
	roll._intents ??= null;
	initInteractionState(roll);
	installInteractionMethods(roll);

	const canvas = roll.canvas;
	const disposers = roll._eventsDisposers;
	const listen = (target: EventTarget, type: string, handler: (event: never) => void, options?: AddEventListenerOptions): void => {
		const listener = handler as unknown as EventListener;
		target.addEventListener(type, listener, options);
		disposers.push(() => target.removeEventListener(type, listener, options));
	};

	listen(canvas, 'mousedown', (e: MouseEvent) => {
		// Capture the pointer during a drag: moves/ups still arrive after leaving the canvas (over the track panel / an overlay)
		const pointerId = pointerIdOf(e);
		try {
			if (pointerId !== undefined) canvas.setPointerCapture(pointerId);
		} catch {
			// Unsupported by the browser / pointer already released: the window listeners are the fallback without capture
		}
		mouseDown(roll, e);
	});
	listen(canvas, 'mousemove', (e: MouseEvent) => mouseMove(roll, e));
	// mousemove ignores pointer capture: the canvas gets nothing while the cursor is outside it, so the window listener must keep driving
	listen(window, 'mousemove', (e: MouseEvent) => {
		if (!roll._mouseDown || e.target === canvas) return;
		mouseMove(roll, e);
	});
	listen(canvas, 'mouseup', (e: MouseEvent) => mouseUp(roll, e));
	listen(window, 'mouseup', (e: MouseEvent) => mouseUp(roll, e));
	listen(canvas, 'mouseleave', () => leaveCanvas(roll));
	listen(canvas, 'contextmenu', (e: MouseEvent) => {
		contextMenu(roll, e);
	});
	listen(canvas, 'dblclick', (e: MouseEvent) => {
		if (isReadOnlyMode(roll)) {
			reportReject(roll._intents, 'readOnly');
			return;
		}
		if (tryTrackVolumeKnobDoubleClick(roll, e)) return;
		roll._intents?.onLaneDoubleClick?.(e.clientX, e.clientY);
	});
	// Space+left-button pan: `_spaceHeld` is maintained only here, which is what lets the pan branch run
	listen(window, 'keydown', (e: KeyboardEvent) => {
		if (e.code === 'Space' && !e.repeat) roll._spaceHeld = true;
	});
	listen(window, 'keyup', (e: KeyboardEvent) => {
		if (e.code !== 'Space') return;
		roll._spaceHeld = false;
		if (roll._panButton === 0) {
			roll._isPanning = false;
			roll._panButton = -1;
			canvas.style.cursor = 'crosshair';
		}
	});
}

/** Removes every listener `bindRollEvents` installed; the roll can be re-bound afterwards. */
export function unbindRollEvents(roll: Roll): void {
	for (const dispose of roll._eventsDisposers ?? []) dispose();
	roll._eventsDisposers = [];
	roll._eventsBound = false;
	stopEdgeAutoScroll(roll);
	closeRollOverlays();
	unlockKnobPointer(roll);
}

/** Initial values of the event-layer fields. */
function initInteractionState(roll: Roll): void {
	roll._eventsDisposers = [];
	roll._suppressNextClick = false;
	roll._lastMouseX = 0;
	roll._lastMouseY = 0;
	roll._rightDragMoved = false;
	roll._isErasing = false;
	roll._erasedNoteIds = {};
	roll._lastPaintTick = Number.NaN;
	roll._lastPaintLayer = -1;
	roll._strokeAdded = 0;
	roll._timelineDragStartX = 0;
	roll._timelineDragMoved = false;
	roll._lyricLaneClick = false;
	roll._audioLaneClick = false;
	roll._trackPanelHover = null;
	roll._trackPanelPressed = null;
	roll._draggedTrackLayer = -1;
	roll._dragTargetLayer = -1;
	roll._trackDragGrabY = 0;
	roll._trackDragKind = 'track';
	roll._addEntryReleaseAt = 0;
	roll._addEntryBtnRect = null;
	roll._edgeScrollRAF = null;
	roll._edgeScrollDx = 0;
	roll._edgeScrollDy = 0;
	roll._edgeCurrentX = null;
	roll._edgeCurrentY = null;
	roll._selectMode = 'replace';
	roll._selectBase = {};
	roll._knobPointerLocked = false;
	roll._knobLockBindings = false;
	setMarquee(roll, null);
	roll.readOnly = false;
}

// ============ Instance methods ============
/**
 * The mouse layer's methods, attached to one roll.
 *
 * Siblings reach them by their method names — the wheel nudges a knob through `_commitTrackVolumeLevel`,
 * the touch stroke paints through `_placeBrushNote`, the note lane snapshots a drag through
 * `_snapDragPositions` — so they are installed on the instance rather than mixed onto the
 * prototype: this file must not be evaluated before `roll.ts` defines the class.
 */
export function installInteractionMethods(roll: Roll): void {
	Object.assign(roll, rollInteractionMethods);
}

/** Public method face of this layer. */
const rollInteractionMethods = {
	_onMouseDown(this: Roll, e: MouseEvent): void { mouseDown(this, e); },
	_onMouseMove(this: Roll, e: MouseEvent): void { mouseMove(this, e); },
	_onMouseUp(this: Roll, e: MouseEvent): void { mouseUp(this, e); },
	_onContextMenu(this: Roll, e: MouseEvent): void { contextMenu(this, e); },
	isReadOnlyMode(this: Roll): boolean { return isReadOnlyMode(this); },

	// ---- Track info panel ----
	_hitTestTrackPanel(this: Roll, x: number, y: number): TrackPanelHit | null { return hitTestTrackPanel(this, x, y); },
	_handleTrackPanelHit(this: Roll, hit: TrackPanelHit, event: { clientX: number; clientY: number }): void {
		handleTrackPanelHit(this, hit, event);
	},
	_toggleTrackSolo(this: Roll, layer: number): void { toggleTrackSolo(this, layer); },
	_showTrackMoreMenu(this: Roll, layer: number, clientX: number, clientY: number): void {
		showTrackMoreMenu(this, layer, clientX, clientY);
	},
	_previewTrackVolumeLevel(this: Roll, layer: number, volumeLevel: number): VolumeLevel { return previewTrackVolumeLevel(this, layer, volumeLevel); },
	_commitTrackVolumeLevel(this: Roll, layer: number, volumeLevel: number): void { commitTrackVolumeLevel(this, layer, volumeLevel); },
	_tryTrackVolumeKnobDoubleClick(this: Roll, e: MouseEvent): boolean { return tryTrackVolumeKnobDoubleClick(this, e); },
	_showTrackNameEditor(this: Roll, hit: TrackPanelHit): void { openNameEditor(this, hit); },
	_showContextMenu(this: Roll): void { showRollContextMenu(this); },

	// ---- Track drag reorder ----
	_dragRowOfHit(this: Roll, hit: TrackPanelHit): number { return dragRowOfHit(this, hit); },
	_updateTrackDrag(this: Roll, screenY: number): void { updateTrackDrag(this, screenY); },
	_settleTrackDrag(this: Roll): void { settleTrackDrag(this); },
	_startTrackAnim(this: Roll): void { startTrackAnim(this); },
	_stopTrackAnim(this: Roll): void { stopTrackAnim(this); },
	_commitTrackReorderIfPending(this: Roll): void { commitTrackReorderIfPending(this); },

	// ---- Selection and dragging ----
	_makeSelectionRect(this: Roll, x1: number, y1: number, x2: number, y2: number): MarqueeRect {
		return makeSelectionRect(this, x1, y1, x2, y2);
	},
	_selectionRectTo(this: Roll, x2: number, y2: number): MarqueeRect { return selectionRectTo(this, x2, y2); },
	_selectByRect(this: Roll, tick1: number, layer1: number, tick2: number, layer2: number, additive: boolean): void {
		selectByRect(this, tick1, layer1, tick2, layer2, additive);
	},
	_snapDragPositions(this: Roll): void { snapDragPositions(this); },
	_beginDragPreview(this: Roll, x: number, y: number, anchorId: string | null): void { beginDragPreview(this, x, y, anchorId); },
	_updateDragPreview(this: Roll, x: number, y: number): void { updateDragPreview(this, x, y); },
	_moveSelectedNotes(this: Roll, tickDelta: number, layerDelta: number, keyDelta = 0): void { moveSelectedNotes(this, tickDelta, layerDelta, keyDelta); },
	_finalizeDragMove(this: Roll): void { finalizeDragMove(this); },

	// ---- Placement and erasing ----
	_placeNoteAt(this: Roll, x: number, y: number): void { placeNoteAt(this, x, y); },
	_placeBrushNote(this: Roll, tick: number, layer: number, key: number, isStart: boolean): void {
		placeBrushNote(this, tick, layer, key, isStart);
	},
	_updateSustainPreview(this: Roll, x: number, y: number): void { updateSustainPreview(this, x, y); },
	_eraseAt(this: Roll, x: number, y: number): void { eraseAt(this, x, y); },
	_middleEraseStart(this: Roll, x: number, y: number): boolean { return middleEraseStart(this, x, y); },
	_middleEraseAt(this: Roll, x: number, y: number): void { middleEraseAt(this, x, y); },

	// ---- Playhead and view ----
	seekToTick(this: Roll, tick: number, immediate?: boolean): void { seekToTick(this, tick, immediate); },
	_beginPlaybackViewHold(this: Roll): void { beginPlaybackViewHold(this); },
	_endPlaybackViewHold(this: Roll): void { endPlaybackViewHold(this); },
	_finishTrackVolumeKnobDrag(this: Roll): void { finishTrackVolumeKnobDrag(this); },
	_updateEdgeAutoScroll(this: Roll, x: number, y: number): void {
		updateEdgeAutoScroll(this, x, y);
	},
	_stopEdgeAutoScroll(this: Roll): void { stopEdgeAutoScroll(this); },
};

/** Mouse interaction method signatures mixed into `Roll`. */
export type RollInteractionMethods = typeof rollInteractionMethods;

// ============ Mouse press ============
/** Grab radius (px) for the red playhead line. */
const PLAYHEAD_GRAB_PX = 6;

/**
 * The press decision, in order: pan, progress bar, lanes, ruler, playhead, track panel,
 * then the tool. Each branch either consumes the press or falls through, so the first branch that
 * recognises the pointer wins and no two systems act on one press.
 */
function mouseDown(roll: Roll, e: MouseEvent): void {
	// A menu was just closed: this press only dismisses the leftover and must not place a note on the side
	if (roll._suppressNextClick) {
		roll._suppressNextClick = false;
		return;
	}
	const { x, y } = pointOf(roll, e);
	roll._lastMouseX = x;
	roll._lastMouseY = y;
	const pw = roll._currentPanelWidth;

	// Right button only goes through contextmenu: no _mouseDown, no seek, no starting/stopping the playback view hold
	if (e.button === 2) {
		e.preventDefault();
		return;
	}

	// Space+left-button pan (a pan that browser right-button gestures cannot disturb)
	if (e.button === 0 && roll._spaceHeld) {
		beginPan(roll, x, y, 0);
		e.preventDefault();
		return;
	}

	const zone = roll._timelineZoneAt(y);
	if (zone === 'progress') {
		roll._isDraggingProgressBar = true;
		roll._mouseDown = true;
		roll._dragStartX = x;
		roll._dragStartY = y;
		beginPlaybackViewHold(roll);
		// Clicking the navigator scrolls smoothly to the target position (instead of jumping)
		roll._scrollFromSliderX(x, true);
		return;
	}

	// Lyric/audio lane rows: clear the note selection first, then hand over to the track subsystem; only the press is swallowed here, so nothing is misplaced
	const laneKind = laneAt(roll, y);
	if (e.button === 0 && laneKind && x >= pw) {
		if (isReadOnlyMode(roll)) {
			reportReject(roll._intents, 'readOnly');
			return;
		}
		if (laneKind.kind === 'lyric') roll._lyricLaneClick = true;
		else roll._audioLaneClick = true;
		clearSelection(roll);
		roll._mouseDown = true;
		roll._pendingPlace = false;
		roll._hasMoved = false;
		roll._isDraggingNote = false;
		roll._isPanning = false;
		roll._mouseButton = e.button;
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._intents?.onLanePress?.(laneKind.kind, laneKind.lane, x, y);
		e.preventDefault();
		return;
	}

	// Time ruler: the press starts a continuous playhead drag, and time is not rounded
	if (zone === 'ruler' && x >= pw) {
		scrubTo(roll, x, y);
		return;
	}

	// Pressing near the red playhead line starts a playhead drag
	if (e.button === 0 && y >= roll._cfg.timelineHeight && x >= pw && grabPlayhead(roll, x, y)) return;

	// Read-only mode: only pan / progress bar / ruler / playhead remain
	if (isReadOnlyMode(roll)) {
		reportReject(roll._intents, 'readOnly');
		return;
	}

	if (x < pw && y >= roll._cfg.timelineHeight && e.button === 0) {
		if (pressTrackPanel(roll, e, x, y)) return;
		// The label panel has no other controls; empty panel space swallows the press instead of starting a gesture.
		return;
	}

	roll._mouseButton = e.button;
	roll._mouseDown = true;
	roll._hasMoved = false;
	roll._dragStartX = x;
	roll._dragStartY = y;
	roll._isDraggingNote = false;
	roll._pendingPlace = false;
	roll._isErasing = false;
	roll._erasedNoteIds = {};
	roll._isPanning = false;
	roll._rightDragMoved = false;

	const clicked = noteAt(roll, x, y);
	const mode = selectionModeOf(e);

	if (roll.currentTool === 'select' && e.button === 0) {
		beginSelectTool(roll, x, y, clicked, mode);
		return;
	}
	if (roll.currentTool === 'eraser' && e.button === 0) {
		roll._intents?.onEditStart?.();
		eraseAt(roll, x, y);
		return;
	}
	if (roll.currentTool === 'brush' && e.button === 0) {
		const brushTick = roll._screenToTickNearest(x);
		const brushLayer = placementRow(roll, y);
		const brushKey = placementKey(roll);
		if (x >= pw && y >= roll._cfg.timelineHeight
			&& isPlacementLayer(roll, brushLayer)) {
			roll._lastPaintTick = brushTick;
			roll._lastPaintLayer = brushLayer;
			placeBrushNote(roll, brushTick, brushLayer, brushKey, true);
		} else {
			reportReject(roll._intents, 'outOfRange');
		}
		return;
	}
	// Track select mode (shared by performance mode and song compression): a click toggles that row
	if ((roll.currentTool === 'performance' || roll._trackSelectMode) && e.button === 0) {
		toggleTrackSelect(roll, placementRow(roll, y));
		return;
	}

	if (e.button === 0) {
		if (clicked) pressNote(roll, clicked, x, y, mode);
		else pressEmpty(roll, x, y, mode);
		return;
	}
	if (e.button === 1) {
		// Middle button: on a note it sweeps, on empty space it pans
		if (middleEraseStart(roll, x, y)) {
			e.preventDefault();
			return;
		}
		beginPan(roll, x, y, e.button);
		e.preventDefault();
	}
}

/** Press with the select tool: on a note it applies the selection rule and arms a drag, on empty space it starts a marquee. */
function beginSelectTool(roll: Roll, x: number, y: number, clicked: RollNote | null, mode: SelectionMode): void {
	if (clicked) {
		pressNote(roll, clicked, x, y, mode);
		return;
	}
	pressEmpty(roll, x, y, mode, false);
}

/** Applies one selection mode to a single clicked note; keep the rest of a multi-selection intact on a plain click. */
function selectClickedNote(roll: Roll, clicked: RollNote, mode: SelectionMode): boolean {
	if (!clicked.id) return mode !== 'subtract';
	if (mode === 'subtract') {
		if (!roll.selectedNotes[clicked.id]) return false;
		delete roll.selectedNotes[clicked.id];
		notifySelection(roll, false);
		return false;
	}
	if (mode === 'add') {
		if (!roll.selectedNotes[clicked.id]) {
			roll.selectedNotes[clicked.id] = true;
			notifySelection(roll, true);
		}
		return true;
	}
	if (roll.selectedNotes[clicked.id] && selectionCount(roll) > 1) return true;
	if (!roll.selectedNotes[clicked.id]) selectNote(roll, clicked, false);
	return true;
}

/** Press on an existing note: apply the selection rule, then arm the drag preview. */
function pressNote(roll: Roll, clicked: RollNote, x: number, y: number, mode: SelectionMode): void {
	const selected = selectClickedNote(roll, clicked, mode);
	if (!selected) {
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}
	snapDragPositions(roll);
	beginDragPreview(roll, x, y, clicked.id ?? null);
	roll._intents?.onNotePreview?.(clicked.instrument, clicked.key, {
		gain: clicked.gain,
		pan: clicked.pan,
		detune: clicked.detune,
	});
	roll._fullRedrawNeeded = true;
	roll.render();
}

/**
 * Press on an empty cell: arms a marquee and a plain note placement on the same press.
 *
 * A plain click places a note on release when `allowPlace` is set; Shift/Ctrl/Alt clicks only arm
 * their add/subtract marquee. A replace marquee clears the old selection at press so old selected
 * notes outside the new rectangle can never remain selected.
 */
function pressEmpty(roll: Roll, x: number, y: number, mode: SelectionMode, allowPlace = true): void {
	const hadSelection = selectionCount(roll) > 0;
	roll._isSelecting = true;
	beginMarqueeSelection(roll, x, y, mode);
	roll._pendingPlace = allowPlace && mode === 'replace';
	if (mode === 'replace' && hadSelection) clearSelection(roll);
	if (hadSelection) {
		roll._fullRedrawNeeded = true;
		roll.render();
	}
}

/** Enters panning: records the anchor and holds the playback follow so the user can drag a playing view. */
function beginPan(roll: Roll, x: number, y: number, button: number): void {
	roll._mouseDown = true;
	roll._hasMoved = false;
	roll._dragStartX = x;
	roll._dragStartY = y;
	roll._isPanning = true;
	roll._panButton = button;
	roll._rightDragMoved = false;
	beginPlaybackViewHold(roll);
	roll.canvas.style.cursor = 'grabbing';
}

/** Playhead line grab: takes over on a hit and returns whether it hit. */
function grabPlayhead(roll: Roll, x: number, y: number): boolean {
	const tick = roll.playheadTick;
	if (tick == null) return false;
	if (Math.abs(x - roll._tickToScreen(tick)) > PLAYHEAD_GRAB_PX) return false;
	scrubTo(roll, x, y);
	return true;
}

/** Press on the track info panel: returns whether the press was consumed. */
function pressTrackPanel(roll: Roll, e: MouseEvent, x: number, y: number): boolean {
	const hit = hitTestTrackPanel(roll, x, y);
	if (!hit) return false;

	// Drag handle: on desktop it goes straight into drag reordering (the same state machine as lyric/audio lanes)
	if (hit.type === 'drag' || hit.type === 'lyric-drag' || hit.type === 'audio-drag') {
		const row = dragRowOfHit(roll, hit);
		roll._isDraggingTrack = true;
		roll._draggedTrackLayer = row;
		roll._dragTargetLayer = row;
		roll._trackDragGrabY = y;
		// Commit the previous reorder animation first if it is still pending, otherwise this row offset would simply be cleared
		if (roll._trackAnimPendingReorder) commitTrackReorderIfPending(roll);
		else stopTrackAnim(roll);
		roll._mouseDown = true;
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._fullRedrawNeeded = true;
		roll.render();
		return true;
	}
	// Volume knob: a press starts a vertical drag immediately in sensory level
	if (hit.type === 'volumeKnob') {
		const info = roll.getTrackInfo(hit.layer);
		roll._trackVolumeKnobDrag = {
			layer: hit.layer,
			startY: y,
			startVolumeLevel: volumeLevelFromGain(info.gain ?? GAIN_UNITY),
			lockAccum: 0,
		};
		roll._intents?.onTrackGainChangeStart?.(hit.layer);
		roll._mouseDown = true;
		roll._dragStartX = x;
		roll._dragStartY = y;
		if (!isTouchLike()) lockKnobPointer(roll);
		roll.canvas.style.cursor = 'ns-resize';
		return true;
	}
	// Labels open their track view and the new-track slot creates at once; neither has a press glow.
	if (hit.type !== 'label' && hit.type !== 'newtrack' && hit.type !== 'name' && hit.type !== 'lyric-name' && hit.type !== 'audio-name') {
		roll._trackPanelPressed = { layer: hit.layer, type: hit.type };
		roll._fullRedrawNeeded = true;
		roll.render();
	}
	handleTrackPanelHit(roll, hit, e);
	return true;
}

/** Leaving the canvas: clears the hover state and the sustain preview, since the pointer is no longer over it. */
function leaveCanvas(roll: Roll): void {
	clearTrackPanelTooltip(roll);
	let dirty = false;
	if (roll._hoverSustainCells) {
		roll._hoverSustainCells = null;
		dirty = true;
	}
	if (roll._trackPanelHover || roll._trackPanelPressed) {
		roll._trackPanelHover = null;
		roll._trackPanelPressed = null;
		dirty = true;
	}
	if (dirty) {
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
}

// ============ Public exports ============
export { ROLL_OVERLAY_IDS, setAssistEngineConfig } from './interaction-notes';
export { showRollContextMenu } from './interaction-pointer';
export type { MarqueeRect } from './marquee';
export type { TrackPanelHit } from './interaction-notes';
