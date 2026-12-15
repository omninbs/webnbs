/**
 * The pointer's continuation: the move pass, the release that commits, the right-click that only
 * routes a menu, and the view the gesture drives.
 *
 * A move advances the marquee and the note drag and a release commits them; the order matches the
 * press order, so a branch that recognised the press owns the pointer until it is released. A
 * release with no press to match is ignored, which keeps a stray window `mouseup` from cancelling a
 * live drag. The marquee rect itself is owned by `marquee.ts`.
 *
 * Seeking and edge auto-scroll are the pointer's too: the playhead is one fractional tick that a
 * drag keeps writing, and a marquee held at the edge pans the camera one step per frame. Vertical
 * drag is derived from the view's vertical axis: it reassigns the owning track in Global view and
 * transposes pitch in Track view, where derived rows are layout rather than edit targets.
 */

import {
	eraseAt,
	indexOfNote,
	isReadOnlyMode,
	laneAt,
	middleEraseAt,
	noteAt,
	placeBrushNote,
	placeNoteAt,
	placementKey,
	placementRow,
	pointOf,
	pointerIdOf,
	ROLL_OVERLAY_IDS,
	selectNote,
	selectedIds,
	selectedNotesOf,
	selectionCount,
	updateSustainPreview,
	type NoteMove,
	type TrackPanelHit,
} from './interaction-notes';
import { marqueeOf, selectByRect, selectionRectTo, setMarquee } from './marquee';
import {
	finishKnobDrag,
	hitTestTrackPanel,
	knobDragOf,
	previewTrackVolume,
	settleTrackDrag,
	toggleTrackSolo,
	updateTrackDrag,
	updateTrackPanelTooltip,
	VOLUME_PER_PX,
} from './interaction-panel';
import { KEY_MAX, KEY_MIN } from '@/core/song/types';
import type { Roll } from './roll';

// ============ Constants ============
/** Edge auto-scroll trigger range and speed (px per frame). */
const EDGE_SCROLL_PX = 80;
const EDGE_SCROLL_MAX = 24;
const EDGE_SCROLL_MIN = 1;

// ============ Drag shapes ============
type DragAnchor = { tick: number; layer: number; key: number };

/** Drag preview: the float position follows the pointer and the target is where the release lands. */
type DragPreview = {
	anchorId: string;
	anchorKey: number;
	anchorInstrument: number;
	anchorOffTick: number;
	anchorOffLayer: number;
	baseTick: number;
	baseLayer: number;
	previewTick: number;
	previewLayer: number;
	targetTick: number;
	targetLayer: number;
	targetKey: number;
	keyDelta: number;
	/** Locked axis for one gesture: horizontal tick wins over vertical pitch. */
	axis: 'tick' | 'key' | null;
	moved: boolean;
};

// ============ Note dragging ============
/** Records the starting cell of every selected note; the whole drag is measured from it, so dragging back and forth cannot accumulate error. */
export function snapDragPositions(roll: Roll): void {
	roll._dragNoteStart = {};
	for (const id of Object.keys(roll.selectedNotes)) {
		const index = indexOfNote(roll, id);
		if (index < 0) continue;
		const note = roll.notes[index];
		const start: DragAnchor = { tick: note.tick, layer: note.layer, key: note.key };
		roll._dragNoteStart[id] = start;
	}
	roll._intents?.onEditStart?.();
}

/**
 * Starts the drag preview: records the cursor's float offset from the anchor note.
 *
 * The grab point therefore stays under the pointer (smooth 1:1 follow) while the snap target is the cell
 * under the pointer, so a release lands on the cell beneath the cursor instead of always being one cell off.
 */
export function beginDragPreview(roll: Roll, x: number, y: number, anchorId: string | null): void {
	if (selectionCount(roll) === 0) {
		roll._dragPreview = null;
		return;
	}
	const cellW = roll._cfg.cellW * roll._zoomX();
	const cellH = roll._cfg.cellH * roll._zoomY();
	if (cellW <= 0 || cellH <= 0) {
		roll._dragPreview = null;
		return;
	}
	const id = anchorId && roll.selectedNotes[anchorId] ? anchorId : Object.keys(roll.selectedNotes)[0];
	const index = indexOfNote(roll, id);
	if (index < 0) {
		roll._dragPreview = null;
		return;
	}
	const base = roll.notes[index];
	const floatTick = (x - roll._currentPanelWidth + roll.scrollX) / cellW;
	const floatLayer = (y - roll._cfg.timelineHeight + roll.scrollY) / cellH;
	const preview: DragPreview = {
		anchorId: id,
		anchorKey: base.key,
		anchorInstrument: base.instrument,
		anchorOffTick: floatTick - base.tick,
		anchorOffLayer: floatLayer - base.layer,
		baseTick: base.tick,
		baseLayer: base.layer,
		previewTick: base.tick,
		previewLayer: base.layer,
		targetTick: base.tick,
		targetLayer: base.layer,
		targetKey: base.key,
		keyDelta: 0,
		axis: null,
		moved: false,
	};
	roll._dragPreview = preview;
}

/** Updates the drag preview: the float position sticks to the pointer and the target cell is the one under it. */
export function updateDragPreview(roll: Roll, x: number, y: number): void {
	const preview = previewOf(roll);
	if (!preview) return;
	const cellW = roll._cfg.cellW * roll._zoomX();
	const cellH = roll._cfg.cellH * roll._zoomY();
	if (cellW <= 0 || cellH <= 0) return;
	const floatTick = (x - roll._currentPanelWidth + roll.scrollX) / cellW;
	const floatLayer = (y - roll._cfg.timelineHeight + roll.scrollY) / cellH;
	preview.previewTick = floatTick - preview.anchorOffTick;
	preview.previewLayer = floatLayer - preview.anchorOffLayer;

	if (roll.verticalAxis === 'pitch') {
		const rawTick = Math.round(preview.previewTick - preview.baseTick);
		const rawRow = Math.round(preview.previewLayer - preview.baseLayer);
		if (preview.axis === null) {
			// Horizontal movement owns the gesture whenever both axes move; once chosen it stays locked.
			if (rawTick !== 0) preview.axis = 'tick';
			else if (rawRow !== 0) preview.axis = 'key';
		}
		const previousTick = preview.targetTick;
		const previousKey = preview.targetKey;
		if (preview.axis === 'tick') {
			preview.targetTick = preview.baseTick + rawTick;
			preview.targetLayer = preview.baseLayer;
			preview.targetKey = preview.anchorKey;
			preview.keyDelta = 0;
		} else if (preview.axis === 'key') {
			const keyDelta = -rawRow;
			preview.targetTick = preview.baseTick;
			preview.targetLayer = preview.baseLayer;
			preview.targetKey = Math.max(KEY_MIN, Math.min(KEY_MAX, preview.anchorKey + keyDelta));
			preview.keyDelta = keyDelta;
		} else {
			preview.targetTick = preview.baseTick;
			preview.targetLayer = preview.baseLayer;
			preview.targetKey = preview.anchorKey;
			preview.keyDelta = 0;
		}
		preview.moved = preview.targetTick !== preview.baseTick || preview.targetKey !== preview.anchorKey;
		if (preview.targetTick !== previousTick || preview.targetKey !== previousKey) {
			if (preview.moved) {
				if (preview.targetKey !== previousKey) {
					roll._intents?.onNotePreview?.(preview.anchorInstrument, preview.targetKey);
				}
				roll._intents?.onHint?.({
					kind: 'move',
					deltaTick: preview.targetTick - preview.baseTick,
					deltaRow: preview.targetKey - preview.anchorKey,
					rowKind: 'key',
				}, 'pointer');
			}
		}
		return;
	}

	const previousTick = preview.targetTick;
	const previousLayer = preview.targetLayer;
	preview.targetTick = Math.floor(floatTick);
	preview.targetLayer = Math.max(0, Math.min(roll.trackCount - 1, Math.floor(floatLayer)));
	preview.targetKey = preview.anchorKey;
	preview.keyDelta = 0;
	preview.axis = null;
	if (preview.targetTick !== preview.baseTick || preview.targetLayer !== preview.baseLayer) {
		preview.moved = true;
	}
	if (previousTick !== preview.targetTick || previousLayer !== preview.targetLayer) {
		roll._intents?.onHint?.({
			kind: 'move',
			deltaTick: preview.targetTick - preview.baseTick,
			deltaRow: preview.targetLayer - preview.baseLayer,
			rowKind: 'track',
		}, 'pointer');
	}
}

/**
 * Moves the selected notes to the target cells and reports the move intent.
 *
 * Visually the state is always applied locally first (as in the legacy code, so the picture does not jump
 * while the app layer writes back asynchronously); the authoritative edit still goes through `onMoveNotes`
 * and the app layer decides whether and how to persist it.
 */
export function moveSelectedNotes(roll: Roll, tickDelta: number, layerDelta: number, keyDelta = 0): void {
	if (tickDelta === 0 && layerDelta === 0 && keyDelta === 0) return;
	const pitchDrag = roll.verticalAxis === 'pitch';
	const moves: NoteMove[] = [];
	for (const id of Object.keys(roll.selectedNotes)) {
		const index = indexOfNote(roll, id);
		if (index < 0) continue;
		const note = roll.notes[index];
		const start = roll._dragNoteStart[id] as DragAnchor | undefined;
		if (!start) continue;
		const tick = start.tick + tickDelta;
		const layer = pitchDrag
			? start.layer
			: Math.max(0, Math.min(roll.trackCount - 1, start.layer + layerDelta));
		const key = pitchDrag
			? Math.max(KEY_MIN, Math.min(KEY_MAX, start.key + keyDelta))
			: note.key;
		if (note.tick === tick && note.layer === layer && note.key === key) continue;
		note.tick = tick;
		note.layer = layer;
		note.key = key;
		moves.push(pitchDrag ? { id: id, tick: tick, layer: layer, key: key } : { id: id, tick: tick, layer: layer });
	}
	// A tick change requires rebuilding the index
	if (tickDelta !== 0) roll._markNoteIndexDirty();
	if (moves.length > 0) roll._intents?.onMoveNotes?.(moves);
}

/** Release: commits the preview target cells; tracks are multisets, so moving never deletes a covered note. */
export function finalizeDragMove(roll: Roll): void {
	const preview = previewOf(roll);
	if (preview?.moved) {
		const tickDelta = preview.targetTick - preview.baseTick;
		if (roll.verticalAxis === 'pitch') moveSelectedNotes(roll, tickDelta, 0, preview.keyDelta);
		else moveSelectedNotes(roll, tickDelta, preview.targetLayer - preview.baseLayer);
	}
	roll._dragNoteStart = {};
	roll._dragPreview = null;
	roll._intents?.onNotesChanged?.(selectedNotesOf(roll));
}

/** Drag preview state (the field is typed `Record<string, unknown>`; this is its shape). */
function previewOf(roll: Roll): DragPreview | null {
	return roll._dragPreview as DragPreview | null;
}

// ============ Mouse move ============
/**
 * The move pass: cursor and hover feedback first, then at most one active gesture.
 *
 * The gesture order matches the press order, because a pressed branch owns the pointer until it is
 * released — that is what stops a marquee from also dragging a note or a knob from also painting.
 */
export function mouseMove(roll: Roll, e: MouseEvent): void {
	updateCursor(roll);
	const { x, y } = pointOf(roll, e);

	// Volume knob drag: vertical movement maps to volume (upwards increases)
	const knob = knobDragOf(roll);
	if (knob) {
		if (document.pointerLockElement === roll.canvas) {
			// clientY freezes once the pointer is locked, so accumulate the relative movement instead
			knob.lockAccum -= e.movementY || 0;
			knob.lastVal = previewTrackVolume(roll, knob.layer, knob.startVal + knob.lockAccum * VOLUME_PER_PX);
		} else {
			knob.lastVal = previewTrackVolume(roll, knob.layer, knob.startVal + (knob.startY - y) * VOLUME_PER_PX);
		}
		return;
	}

	roll._lastMouseX = x;
	roll._lastMouseY = y;
	updateTrackPanelTooltip(roll, x, y);
	updatePanelHover(roll, x, y);
	updateSustainPreview(roll, x, y);

	if (!roll._mouseDown) return;

	// Middle-button sweep: deletes the notes it passes cell by cell
	if (roll._mouseButton === 1 && roll._isErasing) {
		middleEraseAt(roll, x, y);
		return;
	}
	// Press on an empty lyric/audio lane row: no other drag runs, so the brush/eraser/marquee cannot fire by mistake
	if (roll._lyricLaneClick || roll._audioLaneClick) return;

	if (roll._isDraggingProgressBar) {
		// Dragging the navigator follows the pointer directly (no easing)
		roll._scrollFromSliderX(x, false);
		return;
	}
	if (roll._isDraggingPlayhead) {
		scrubTo(roll, x);
		return;
	}
	if (roll._isDraggingTrack) {
		updateTrackDrag(roll, y);
		return;
	}

	if (Math.abs(x - roll._dragStartX) > roll._dragThreshold
		|| Math.abs(y - roll._dragStartY) > roll._dragThreshold) {
		roll._hasMoved = true;
		if (roll._pendingPlace) roll._pendingPlace = false;
	}

	if (roll._isPanning) {
		const dx = x - roll._dragStartX;
		const dy = y - roll._dragStartY;
		roll.scrollX = roll.scrollX - dx;
		roll.scrollY = roll.scrollY - dy;
		roll._clampScrollX();
		roll._clampScrollY();
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}

	if (roll._mouseButton !== 0) return;
	if (roll.currentTool === 'eraser') {
		eraseAt(roll, x, y);
		return;
	}
	if (roll.currentTool === 'brush') {
		brushDragTo(roll, x, y);
		return;
	}
	if (roll.currentTool === 'select' && roll._isSelecting) {
		setMarquee(roll, selectionRectTo(roll, x, y));
		updateEdgeAutoScroll(roll, x, y, true);
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}
	if (roll._isSelecting) {
		const rect = selectionRectTo(roll, x, y);
		setMarquee(roll, rect);
		if (roll._hasMoved) {
			const additive = e.shiftKey || e.ctrlKey || e.metaKey;
			selectByRect(roll, rect.tick1, rect.layer1, rect.tick2, rect.layer2, additive);
		}
		updateEdgeAutoScroll(roll, x, y, e.shiftKey || e.ctrlKey || e.metaKey);
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}
	if (roll._hasMoved && selectionCount(roll) > 0) {
		roll._isDraggingNote = true;
		updateDragPreview(roll, x, y);
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
}

/** Brush drag: de-duplicated per cell, otherwise resting the pointer in one cell keeps replaying the same stroke. */
function brushDragTo(roll: Roll, x: number, y: number): void {
	const brushTick = roll._screenToTickNearest(x);
	const brushLayer = placementRow(roll, y);
	const brushKey = placementKey(roll);
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return;
	if (brushLayer < 0 || brushLayer >= roll.trackCount) return;
	if (roll._lastPaintTick === brushTick && roll._lastPaintLayer === brushLayer) return;
	roll._lastPaintTick = brushTick;
	roll._lastPaintLayer = brushLayer;
	// Drag painting: the undo point was already recorded on press, so this only places
	placeBrushNote(roll, brushTick, brushLayer, brushKey, false);
}

/** Cursor: Space means panning, otherwise the hint of the current tool. */
function updateCursor(roll: Roll): void {
	const cursor = roll._spaceHeld && !roll._isPanning
		? 'grab'
		: roll.currentTool === 'select' ? 'default' : 'crosshair';
	if (roll.canvas.style.cursor !== cursor) roll.canvas.style.cursor = cursor;
}

/** Hover highlight of the track info panel: the name area / drag handle switch to text / grab cursors, the other buttons light up like a press. */
function updatePanelHover(roll: Roll, x: number, y: number): void {
	const pw = roll._currentPanelWidth;
	let hit: TrackPanelHit | null = null;
	if (pw > 0 && x < pw && y >= roll._cfg.timelineHeight) {
		hit = hitTestTrackPanel(roll, x, y);
		if (hit && hit.type === 'name') roll.canvas.style.cursor = 'text';
		else if (hit && hit.type === 'drag') roll.canvas.style.cursor = 'grab';
	}
	const next = hit && hit.type !== 'name' && hit.type !== 'drag'
		? { layer: hit.layer, type: hit.type }
		: null;
	const previous = roll._trackPanelHover;
	const changed = next
		? !previous || previous.layer !== next.layer || previous.type !== next.type
		: !!previous;
	if (!changed) return;
	roll._trackPanelHover = next;
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

// ============ Mouse release ============
/**
 * The release pass: commit exactly one gesture, in the same order the press could have started it.
 *
 * Leaving the canvas is normal, so the release is also listened for on the window; a release with no
 * press to match is ignored, which keeps a stray window `mouseup` from cancelling a live drag.
 */
export function mouseUp(roll: Roll, e: MouseEvent): void {
	// Close out the volume knob: commit the final volume and clean up (including releasing the pointer lock)
	if (roll._volumeKnobDrag) {
		finishKnobDrag(roll);
		return;
	}
	// A right-button release takes no part in this (the right button only goes through contextmenu)
	if (e.button === 2) {
		roll._rightDragMoved = false;
		return;
	}
	if (!roll._mouseDown) return;
	roll._mouseDown = false;

	if (roll._isErasing) {
		roll._isErasing = false;
		roll._erasedNoteIds = {};
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
	const pointerId = pointerIdOf(e);
	try {
		if (pointerId !== undefined && roll.canvas.hasPointerCapture(pointerId)) {
			roll.canvas.releasePointerCapture(pointerId);
		}
	} catch {
		// Releasing without a capture throws, so ignore it
	}
	if (roll._trackPanelPressed) {
		if (roll._trackPanelPressed.type === 'addentry') roll._addEntryReleaseAt = performance.now();
		roll._trackPanelPressed = null;
		roll._fullRedrawNeeded = true;
		roll.render();
	}
	// Track drag reorder: play the settle animation first and commit the reorder once it has converged
	if (roll._isDraggingTrack) {
		settleTrackDrag(roll);
		return;
	}
	if (!roll._isDraggingNote) roll._dragPreview = null;

	const { x, y } = pointOf(roll, e);

	if (roll._lyricLaneClick || roll._audioLaneClick) {
		roll._lyricLaneClick = false;
		roll._audioLaneClick = false;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}
	// Playhead drag ended: it rests at the float position of the release, without springing back or snapping
	if (roll._isDraggingPlayhead) {
		roll._isDraggingPlayhead = false;
		return;
	}
	if (roll._isDraggingProgressBar) {
		roll._isDraggingProgressBar = false;
		endPlaybackViewHold(roll);
		return;
	}
	// Select-tool marquee ended: always additive (as if Ctrl were held throughout)
	const marquee = marqueeOf(roll);
	if (roll.currentTool === 'select' && roll._isSelecting && marquee) {
		stopEdgeAutoScroll(roll);
		selectByRect(roll, marquee.tick1, marquee.layer1, marquee.tick2, marquee.layer2, true);
		roll._isSelecting = false;
		setMarquee(roll, null);
		roll._selectStartTick = 0;
		roll._selectStartLayer = 0;
		roll.render();
		return;
	}
	if (roll._isSelecting) {
		stopEdgeAutoScroll(roll);
		roll._isSelecting = false;
		const hadRect = !!marquee && (marquee.tick1 !== marquee.tick2 || marquee.layer1 !== marquee.layer2);
		setMarquee(roll, null);
		if (hadRect) {
			roll._fullRedrawNeeded = true;
			roll.render();
		}
	} else if (roll._isDraggingNote && selectionCount(roll) > 0) {
		stopEdgeAutoScroll(roll);
		finalizeDragMove(roll);
		roll._isDraggingNote = false;
		roll._fullRedrawNeeded = true;
		roll.render();
	}

	// Left click on an empty cell: place a note
	if (roll._mouseButton === 0 && roll._pendingPlace && !roll._hasMoved) {
		roll._pendingPlace = false;
		placeNoteAt(roll, x, y);
	}
	if (roll._isPanning) {
		roll._isPanning = false;
		roll._panButton = -1;
		endPlaybackViewHold(roll);
		roll.canvas.style.cursor = 'crosshair';
	}
}

// ============ Context menu ============
/**
 * The context-menu decision: timeline, track panel, lane rows, then a note menu.
 *
 * Right-click never moves the playhead and never starts a drag — the same rule the press handler
 * enforces — so a menu can be opened mid-playback without the view jumping. Menu contents belong to
 * the shell: this reports the hit through an intent and the shell fills its own overlay.
 */
export function contextMenu(roll: Roll, e: MouseEvent): void {
	if (isReadOnlyMode(roll)) {
		e.preventDefault();
		return;
	}
	e.preventDefault();
	e.stopPropagation();
	if (roll._rightDragMoved) {
		roll._rightDragMoved = false;
		return;
	}
	const { x, y } = pointOf(roll, e);
	const pw = roll._currentPanelWidth;
	// The shell's overlay carries the menu contents: without the overlay nothing is drawn, but the "right click on mute = solo" below still applies
	const menuReady = !!document.getElementById(ROLL_OVERLAY_IDS.contextMenu);

	// Timeline bar (progress bar / ruler): the region and playback-follow menu
	const timeline = roll._timelineRect();
	if (y >= timeline.top && y <= timeline.bottom) {
		const tick = Math.round(roll._screenToTick(x));
		if (menuReady) roll._intents?.onTimelineContextMenu?.(e.clientX, e.clientY, tick);
		return;
	}

	if (x < pw && y >= roll._cfg.timelineHeight) {
		// Right click on the mute toggle = solo (mutes the other tracks), as in FL Studio
		const hit = hitTestTrackPanel(roll, x, y);
		if (hit && hit.type === 'mute') {
			toggleTrackSolo(roll, hit.layer);
			return;
		}
		const layer = roll._screenToLayer(y);
		if (layer >= 0 && layer < roll.trackCount) {
			if (menuReady) roll._intents?.onTrackContextMenu?.(layer, e.clientX, e.clientY);
			return;
		}
	}

	// Lyric/audio lane rows: -1 when there is no convertible tick, meaning "at the playhead position"
	const laneKind = laneAt(roll, y);
	if (laneKind) {
		const tick = x >= pw ? roll._screenToTick(x) : -1;
		if (!menuReady) return;
		if (laneKind.kind === 'lyric') roll._intents?.onLyricLaneContextMenu?.(laneKind.lane, tick, e.clientX, e.clientY);
		else roll._intents?.onAudioLaneContextMenu?.(laneKind.lane, tick, e.clientX, e.clientY);
		return;
	}

	const clicked = noteAt(roll, x, y);
	if (clicked && (!clicked.id || !roll.selectedNotes[clicked.id])) selectNote(roll, clicked, false);
	roll._lastMouseX = x;
	roll._lastMouseY = y;
	if (menuReady) roll._intents?.onContextMenu?.(x, y, selectedIds(roll), false);
}

/** Long-press/touch close-out: shrink the animation first, then open the menu (legacy `_showContextMenu`). */
export function showRollContextMenu(roll: Roll): void {
	if (!document.getElementById(ROLL_OVERLAY_IDS.contextMenu)) return;
	roll._intents?.onContextMenu?.(roll._lastMouseX, roll._lastMouseY, selectedIds(roll), true);
}

// ============ Playhead / view ============
/** Playhead position: the canvas, the overlay and the status bar all read the same float tick. */
export function setPlayhead(roll: Roll, tick: number): void {
	roll.playheadTick = tick;
	roll._fullRedrawNeeded = true;
	roll.redrawPlaybackOverlay();
	roll.requestRender();
}

/** Seek with an intent: writes the playhead and reports it to the transport, and the store writes it back to every window. */
export function seekToTick(roll: Roll, tick: number, _immediate?: boolean): void {
	// Time is fractional and signed: neither end of the document bounds the playhead.
	const target = Math.min(roll.totalTicks, tick);
	setPlayhead(roll, target);
	roll.render();
	roll._intents?.onSeek?.(target);
	roll._intents?.onHint?.({ kind: 'seek', tick: target }, 'pointer');
}

/** Ruler or playhead press: one time value follows the pointer, rounded neither while dragging nor on release. */
export function scrubTo(roll: Roll, x: number, y?: number): void {
	roll._isDraggingPlayhead = true;
	roll._mouseDown = true;
	if (y !== undefined) {
		roll._dragStartX = x;
		roll._dragStartY = y;
	}
	const tick = roll._screenToTickFloat(x);
	setPlayhead(roll, tick);
	roll._intents?.onSeek?.(tick);
	roll._intents?.onHint?.({ kind: 'seek', tick }, 'pointer');
}

/** Dragging to look around during playback: suspends the auto-scroll until release. */
export function beginPlaybackViewHold(roll: Roll): void {
	if (!roll.isPlaying) return;
	if (roll._playbackReturnRAF) {
		cancelAnimationFrame(roll._playbackReturnRAF);
		roll._playbackReturnRAF = null;
	}
	roll._playbackViewHold = true;
}

/** Release: when playing with follow on, glide smoothly back to the playhead position. */
export function endPlaybackViewHold(roll: Roll): void {
	if (roll._playbackReturnRAF) {
		cancelAnimationFrame(roll._playbackReturnRAF);
		roll._playbackReturnRAF = null;
	}
	roll._playbackViewHold = false;
	if (!roll.isPlaying) return;
	// With follow off, the page the user scrolled to is the one they want to watch
	if (!roll._followState().enabled) return;
	const from = roll.scrollX;
	const start = performance.now();
	const duration = 240;
	const step = (): void => {
		roll._playbackReturnRAF = null;
		// Playback stopped or the user pressed again: hand control back
		if (!roll.isPlaying || roll._playbackViewHold) return;
		const t = Math.min(1, (performance.now() - start) / duration);
		const eased = 1 - Math.pow(1 - t, 3);
		roll.scrollX = from + (playbackScrollTarget(roll) - from) * eased;
		roll._fullRedrawNeeded = true;
		roll.render();
		if (t < 1) roll._playbackReturnRAF = requestAnimationFrame(step);
	};
	roll._playbackReturnRAF = requestAnimationFrame(step);
}

/** Follow target scrollX: centred follow pins the playhead, otherwise pages are aligned. */
function playbackScrollTarget(roll: Roll): number {
	const width = roll.displayWidth;
	const originX = roll._editOriginX();
	const cellW = roll._cfg.cellW * roll._zoomX();
	if (!(width > 0) || !(cellW > 0)) return roll.scrollX;
	const follow = roll._followState();
	if (!follow.enabled) return roll.scrollX;
	const tick = roll._getDisplayTick();
	if (!Number.isFinite(tick)) return roll.scrollX;
	return follow.centered
		? roll._followScrollTarget(tick, width, originX, cellW, follow.mode)
		: roll._pageScrollTarget(tick, width, originX, cellW);
}

// ============ Edge auto-scroll ============
/**
 * Keeps paging while the marquee touches the canvas edge, faster the closer it gets.
 *
 * The marquee anchor is a grid cell, so after a page turn it still points at the same cell and only the
 * current corner is recomputed here each frame; past the left edge (the pointer already over the track
 * panel) it pages left at full speed, otherwise a fast drag would skip the trigger window entirely.
 */
export function updateEdgeAutoScroll(roll: Roll, x: number, y: number, additive: boolean): void {
	roll._edgeCurrentX = x;
	roll._edgeCurrentY = y;
	roll._edgeAdditive = additive;
	const pw = roll._currentPanelWidth;
	const top = roll._cfg.timelineHeight;
	const editW = roll.displayWidth - pw;
	const editH = roll._editAreaBottom() - top;
	let dx = 0;
	let dy = 0;
	if (y > top) {
		const relX = x - pw;
		const relY = y - top;
		if (relX <= 0) dx = -EDGE_SCROLL_MAX;
		else if (relX < EDGE_SCROLL_PX) dx = -(EDGE_SCROLL_MIN + (EDGE_SCROLL_MAX - EDGE_SCROLL_MIN) * (1 - relX / EDGE_SCROLL_PX));
		else if (relX > editW - EDGE_SCROLL_PX) dx = EDGE_SCROLL_MIN + (EDGE_SCROLL_MAX - EDGE_SCROLL_MIN) * (1 - (editW - relX) / EDGE_SCROLL_PX);
		if (relY < EDGE_SCROLL_PX) dy = -(EDGE_SCROLL_MIN + (EDGE_SCROLL_MAX - EDGE_SCROLL_MIN) * (1 - relY / EDGE_SCROLL_PX));
		else if (relY > editH - EDGE_SCROLL_PX) dy = EDGE_SCROLL_MIN + (EDGE_SCROLL_MAX - EDGE_SCROLL_MIN) * (1 - (editH - relY) / EDGE_SCROLL_PX);
	}
	roll._edgeScrollDx = dx;
	roll._edgeScrollDy = dy;
	if (dx === 0 && dy === 0) return;
	startEdgeScroll(roll);
}

/** Edge scroll frame loop: pans the viewport at the current speed and recomputes the marquee's current corner in the new viewport. */
function startEdgeScroll(roll: Roll): void {
	if (roll._edgeScrollRAF) return;
	const step = (): void => {
		roll._edgeScrollRAF = null;
		roll.scrollX = Math.min(roll._getMaxScrollX(), roll.scrollX + roll._edgeScrollDx);
		roll.scrollY = roll.scrollY + roll._edgeScrollDy;
		roll._clampScrollX();
		roll._clampScrollY();
		const currentX = roll._edgeCurrentX;
		if (currentX != null && roll._isSelecting) {
			const rect = selectionRectTo(roll, currentX, roll._edgeCurrentY ?? 0);
			setMarquee(roll, rect);
			selectByRect(roll, rect.tick1, rect.layer1, rect.tick2, rect.layer2, roll._edgeAdditive);
		}
		roll._fullRedrawNeeded = true;
		roll.render();
		// The speed drops to zero once the pointer leaves the edge, so the next frame stops by itself
		if (roll._edgeScrollDx !== 0 || roll._edgeScrollDy !== 0) {
			roll._edgeScrollRAF = requestAnimationFrame(step);
		}
	};
	roll._edgeScrollRAF = requestAnimationFrame(step);
}

export function stopEdgeAutoScroll(roll: Roll): void {
	if (roll._edgeScrollRAF) {
		cancelAnimationFrame(roll._edgeScrollRAF);
		roll._edgeScrollRAF = null;
	}
	roll._edgeScrollDx = 0;
	roll._edgeScrollDy = 0;
	roll._edgeCurrentX = null;
	roll._edgeCurrentY = null;
}
