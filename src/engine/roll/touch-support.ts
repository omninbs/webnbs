/**
 * Touch support of the roll canvas: the fields a press owns, the conversions it needs, pinch zoom,
 * the long-press feedback and the edge auto-scroll.
 *
 * The state values exist only because of a touch, so this module is their only writer: the mouse
 * layer adds the drag fields the two inputs share, `initTouchState` seeds the rest before the
 * listeners run, and the conversions are the legacy ones — a marquee holds grid coordinates so
 * scrolling cannot move it, a ruler or playhead drag writes a fractional tick through `onSeek`.
 *
 * The feedback and the auto-scroll are the two loops a resting finger can start: the long press
 * holds its last frame until the release opens a menu, the auto-scroll keeps the marquee fed while
 * the pointer sits at the editing edge. Neither decides what a gesture means; that is `touch.ts`.
 */

import type { TrackPanelHit } from './interactions';
import type { Roll, RollNote } from './roll';

// ============ Touch state ============
/** Mode of the touch state machine; each press/release stays in exactly one of them. */
export type TouchMode =
	| 'none'
	| 'tap'
	| 'longpress-anim'
	| 'select'
	| 'drag-select'
	| 'pan'
	| 'zoom'
	| 'paint'
	| 'progress-drag'
	| 'timeline-drag'
	| 'playhead-drag'
	| 'volume-knob'
	| 'track-btn'
	| 'track-drag-pending'
	| 'track-drag'
	| 'lyric-blank'
	| 'audio-blank';

/** Selection rect: grid coordinates (tick/layer), so scrolling cannot make it drift. */
export interface SelectionRect {
	tick1: number;
	layer1: number;
	tick2: number;
	layer2: number;
}

/** Touch drag state of the volume knob. */
interface VolumeKnobDrag {
	layer: number;
	startY: number;
	startVal: number;
	touch?: boolean;
	lastVal?: number;
}

/**
 * Transient state owned by the touch layer.
 *
 * The fields shared with the mouse (`_timelineDrag*`, `_trackDrag*`, `_edge*`, `_lastPaint*`,
 * `_lastMouse*`, `_suppressNextClick`) are augmented onto `Roll` by `interactions.ts` and are not
 * redeclared here; only pure touch state enters this interface, so the two input layers do not each
 * write their own copy of the initial values.
 */
export interface TouchState {
	_touchMode: TouchMode;
	_touchStartTime: number;
	_touchStartX: number;
	_touchStartY: number;
	_lastTouchX: number;
	_lastTouchY: number;
	_touchMoved: boolean;
	/** Pinch spacing: total distance plus the initial horizontal/vertical spacing (free per-axis zoom). */
	_pinchDist: number;
	_pinchMidX: number;
	_pinchMidY: number;
	_pinchDX0: number;
	_pinchDY0: number;
	_pinchLastDX: number;
	_pinchLastDY: number;
	_pinchAxis: 'x' | 'y' | null;
	_longPressTimer: number | null;
	_longPressFired: boolean;
	_longPressIsOnNote: boolean;
	_touchedNote: RollNote | null;
	/** Long-press feedback animation: grows to 1.22 and holds the last frame, shrinking back to 1 on release. */
	_lpActive: boolean;
	_lpAnimStart: number;
	_lpAnimDuration: number;
	_isAnimating: boolean;
	_animStartTime: number;
	_animDuration: number;
	_animNoteIds: string[] | null;
	_animHoldAtEnd: boolean;
	_animShrinking: boolean;
	_shrinkStartTime: number;
	_shrinkFromScale: number;
	/** Track panel button pressed and waiting for touchend to fire. */
	_pendingTrackButton: TrackPanelHit | null;
	_pendingTrackClientX: number;
	_pendingTrackClientY: number;
	_trackDragTimer: number | null;
	_trackDragStartY: number;
}

/** The roll the touch layer reads and writes: public camera/layout methods plus the transient touch state. */
export type TouchRoll = Roll & TouchState;

/**
 * Seeds the touch state machine with its initial values, matching the legacy constructor.
 *
 * Mode/spacing/animation fields are all zeroed before the listeners exist and the long-press duration
 * takes the feedback default, so rebinding the same `Roll` cannot carry residue from the previous
 * gesture. Called once by `bindTouchEvents` before the listeners are attached.
 */
export function initTouchState(roll: TouchRoll): void {
	roll._touchMode = 'none';
	roll._touchStartTime = 0;
	roll._touchStartX = 0;
	roll._touchStartY = 0;
	roll._lastTouchX = 0;
	roll._lastTouchY = 0;
	roll._pinchDist = 0;
	roll._pinchMidX = 0;
	roll._pinchMidY = 0;
	roll._touchMoved = false;
	roll._pinchDX0 = 0;
	roll._pinchDY0 = 0;
	roll._pinchLastDX = 0;
	roll._pinchLastDY = 0;
	roll._pinchAxis = null;
	roll._longPressTimer = null;
	roll._longPressFired = false;
	roll._longPressIsOnNote = false;
	roll._touchedNote = null;
	roll._isAnimating = false;
	roll._animStartTime = 0;
	roll._animNoteIds = null;
	roll._animDuration = 1000;
	roll._animHoldAtEnd = false;
	roll._animShrinking = false;
	roll._shrinkStartTime = 0;
	roll._shrinkFromScale = 1;
	roll._lpActive = false;
	roll._lpAnimStart = 0;
	roll._lpAnimDuration = LONG_PRESS_ANIM_MS;
	roll._pendingTrackButton = null;
	roll._pendingTrackClientX = 0;
	roll._pendingTrackClientY = 0;
	roll._trackDragTimer = null;
}

// ============ State conversions ============
// `roll.ts` declares `_selectionRect` as a screen rect, but this module, the legacy code and the painters all use a grid rect.
/** Reads the marquee as a grid rect (the declared screen-rect shape is only kept for compatibility). */
export function selectionRect(roll: Roll): SelectionRect | null {
	return roll._selectionRect as unknown as SelectionRect | null;
}

/** Writes the marquee as a grid rect. */
export function setSelectionRect(roll: Roll, rect: SelectionRect | null): void {
	roll._selectionRect = rect as unknown as Roll['_selectionRect'];
}

/** Reads the touch drag state of the volume knob. */
export function volumeKnobDrag(roll: Roll): VolumeKnobDrag | null {
	return roll._volumeKnobDrag as VolumeKnobDrag | null;
}

/** Clamps marquee coordinates to the valid grid: a pointer over the track panel, timeline or outside the canvas sticks to the edge. */
function clampSelTick(tick: number): number {
	return Number.isFinite(tick) ? tick : 0;
}

function clampSelLayer(roll: Roll, layer: number, y: number): number {
	const maxLayer = Math.max(0, (roll.trackCount | 0) - 1);
	if (!Number.isFinite(layer) || layer < 0) {
		// Cannot map to a track row (timeline / lyric row / outside the canvas): stick to the edge by vertical position
		if (typeof y === 'number' && roll.trackCount > 0) {
			const lastRow = roll._rowIndexOfTrack(roll.trackCount - 1);
			if (lastRow >= 0) {
				const lastBottom = roll._rowScreenY(lastRow) + roll._cfg.cellH * roll._zoomY();
				if (y >= lastBottom) return maxLayer;
			}
		}
		return 0;
	}
	return Math.min(maxLayer, layer);
}

/** Builds a selection rect from screen coordinates: only grid coordinates (tick/layer) are stored. */
export function makeSelectionRect(roll: Roll, x1: number, y1: number, x2: number, y2: number): SelectionRect {
	return {
		tick1: clampSelTick(roll._screenToTick(x1)),
		layer1: clampSelLayer(roll, roll._screenToLayer(y1), y1),
		tick2: clampSelTick(roll._screenToTick(x2)),
		layer2: clampSelLayer(roll, roll._screenToLayer(y2), y2),
	};
}

/** Builds the selection rect from the fixed grid anchor and the current pointer (the anchor still points at the same cell after scrolling). */
export function selectionRectTo(roll: Roll, x2: number, y2: number): SelectionRect {
	return {
		tick1: roll._selectStartTick,
		layer1: roll._selectStartLayer,
		tick2: clampSelTick(roll._screenToTick(x2)),
		layer2: clampSelLayer(roll, roll._screenToLayer(y2), y2),
	};
}

/** Time follows the pointer: shared by ruler and playhead drags, without rounding. */
export function scrubTo(roll: TouchRoll, x: number): void {
	const tick = roll._screenToTickFloat(x);
	roll.playheadTick = tick;
	roll.redrawPlaybackOverlay();
	roll._fullRedrawNeeded = true;
	roll.requestRender();
	roll._intents?.onSeek?.(tick);
}

/** Ends a volume knob drag: commits the final volume (touch has no pointer lock). */
export function finishKnobDrag(roll: Roll): void {
	const drag = volumeKnobDrag(roll);
	if (!drag) return;
	roll._volumeKnobDrag = null;
	roll._mouseDown = false;
	const info = roll.getTrackInfo(drag.layer);
	const finalValue = drag.lastVal !== undefined
		? drag.lastVal
		: (info.volume !== undefined ? info.volume : 100);
	roll._commitTrackVolume(drag.layer, finalValue);
}

// ============ Pinch zoom ============
/**
 * Two-finger move: free per-axis zoom, with the midpoint of the fingers panning the view.
 *
 * The horizontal spacing ratio drives the time-axis zoom and the vertical spacing ratio drives the row
 * height; each direction is applied only once it has moved more than 2px (to avoid jitter), and the
 * midpoint shift becomes a scroll delta.
 */
export function applyPinchZoom(roll: TouchRoll, e: TouchEvent): void {
	const t1 = e.touches[0];
	const t2 = e.touches[1];
	const pinchDx = t1.clientX - t2.clientX;
	const pinchDy = t1.clientY - t2.clientY;
	const dist = Math.sqrt(pinchDx * pinchDx + pinchDy * pinchDy);
	const rect = roll.canvas.getBoundingClientRect();
	const cx = (t1.clientX + t2.clientX) / 2 - rect.left;
	const cy = (t1.clientY + t2.clientY) / 2 - rect.top;
	const dxAbs = Math.abs(pinchDx);
	const dyAbs = Math.abs(pinchDy);
	// Free zoom: horizontal spacing ratio → time-axis zoom, vertical spacing ratio → row height, no dominant-axis lock
	// The two directions are independent and each is applied only past a 2px change, to avoid jitter
	const lastDX = roll._pinchLastDX || 1;
	const lastDY = roll._pinchLastDY || 1;
	if (Math.abs(dxAbs - lastDX) > 2) {
		const fx = dxAbs / Math.max(1, lastDX);
		roll._pinchLastDX = dxAbs;
		roll._pinchZoomHorizontal(fx, cx, cy, true);
	}
	if (Math.abs(dyAbs - lastDY) > 2) {
		const fy = dyAbs / Math.max(1, lastDY);
		roll._pinchLastDY = dyAbs;
		roll.setZoomAxis('y', fy, cx, cy);
	}
	roll._pinchDist = dist;
	const panX = roll._lastTouchX - cx;
	const panY = roll._lastTouchY - cy;
	if (Math.abs(panX) > 1 || Math.abs(panY) > 1) {
		roll._touchMoved = true;
		roll.scrollX = roll.scrollX + panX;
		roll.scrollY = roll.scrollY + panY;
		roll._clampScrollX();
		roll._clampScrollY();
	}
	roll._lastTouchX = cx;
	roll._lastTouchY = cy;
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

// ============ Long-press feedback ============
/** Long-press trigger delay (ms), matching the legacy LONG_PRESS_DELAY. */
const LONG_PRESS_DELAY = 600;
/** Duration (ms) of the long-press feedback grow and shrink. */
export const LONG_PRESS_ANIM_MS = 360;
const LONG_PRESS_FADE_MS = 160;

/**
 * Starts the long-press timer; when it fires the feedback animation plays and the mode becomes `longpress-anim`.
 *
 * It plays whether the press landed on a note or on empty space (the legacy steady touch feedback): the
 * note grows plus a ripple at the finger, the last frame is held, a release opens the menu, and moving
 * turns it into a drag/marquee.
 */
export function _startLongPressTimer(roll: TouchRoll, note: RollNote | null): void {
	_cancelLongPress(roll);
	roll._longPressFired = false;
	roll._longPressIsOnNote = !!note;
	roll._longPressTimer = window.setTimeout(() => {
		roll._longPressFired = true;
		const selectedIds = Object.keys(roll.selectedNotes);
		_startLongPressAnimation(roll, selectedIds);
		roll._touchMode = 'longpress-anim';
	}, LONG_PRESS_DELAY);
}

/** Cancels the long-press timer and resets the fired flag. */
export function _cancelLongPress(roll: TouchRoll): void {
	if (roll._longPressTimer) {
		clearTimeout(roll._longPressTimer);
		roll._longPressTimer = null;
	}
	roll._longPressFired = false;
}

/** Long-press feedback: grows to 1.22 within 360ms and holds the last frame. */
export function _startLongPressAnimation(roll: TouchRoll, noteIds: string[]): void {
	roll._isAnimating = true;
	roll._animHoldAtEnd = false;
	roll._animShrinking = false;
	// The long-press feedback uses its own faster duration instead of reusing the 1000ms playback highlight, which felt sluggish
	roll._lpAnimDuration = LONG_PRESS_ANIM_MS;
	roll._animStartTime = performance.now();
	roll._animNoteIds = noteIds;
	roll._lpActive = true;
	roll._lpAnimStart = performance.now();
	const animate = (timestamp: number): void => {
		if (!roll._isAnimating || roll._animShrinking) return;
		const elapsed = timestamp - roll._animStartTime;
		if (elapsed >= roll._lpAnimDuration) {
			roll._animHoldAtEnd = true;
			roll.render();
			return;
		}
		roll.render();
		requestAnimationFrame(animate);
	};
	requestAnimationFrame(animate);
}

/** Fades the long-press feedback out: eases from the current scale back to 1 and retracts the ripple. */
export function _fadeOutAnimation(roll: TouchRoll): void {
	roll._lpActive = false;
	if (roll._isAnimating || roll._animHoldAtEnd) {
		roll._animShrinking = true;
		roll._shrinkStartTime = performance.now();
		roll._shrinkFromScale = _getAnimationScale(roll);
		roll._isAnimating = false;
		roll._animHoldAtEnd = false;
		const shrinkStep = (): void => {
			if (!roll._animShrinking) return;
			const elapsed = performance.now() - roll._shrinkStartTime;
			if (elapsed >= LONG_PRESS_FADE_MS) {
				roll._animShrinking = false;
				roll._animNoteIds = null;
				roll._shrinkFromScale = 1;
				roll.render();
				return;
			}
			roll.render();
			requestAnimationFrame(shrinkStep);
		};
		requestAnimationFrame(shrinkStep);
	} else {
		roll._animNoteIds = null;
		roll._animShrinking = false;
		roll.render();
	}
}

/** Current note scale of the long-press feedback (ease-out growth, cubic ease-out shrink). */
function _getAnimationScale(roll: TouchRoll): number {
	if (roll._animShrinking) {
		const t = Math.min(1, (performance.now() - roll._shrinkStartTime) / LONG_PRESS_FADE_MS);
		const eased = 1 - Math.pow(1 - t, 3);
		const from = roll._shrinkFromScale || 1.22;
		return from + (1 - from) * eased;
	}
	if (!roll._isAnimating && !roll._animHoldAtEnd) return 1;
	if (roll._animHoldAtEnd) return 1.22;
	const elapsed = performance.now() - roll._animStartTime;
	const dur = roll._lpAnimDuration || roll._animDuration || LONG_PRESS_ANIM_MS;
	if (elapsed >= dur) return 1.22;
	const t = elapsed / dur;
	const easedT = 1 - Math.pow(1 - t, 2.5);
	return 1 + 0.22 * easedT;
}

/** Long-press release: shrink first, then open the menu; the note menu goes through the interaction layer, the blank-area menu straight to the app layer. */
export function _showLongPressMenu(roll: TouchRoll, onNote: boolean, hasSelection: boolean): void {
	_fadeOutAnimation(roll);
	window.setTimeout(() => {
		if (onNote || hasSelection) roll._showContextMenu();
		else roll._intents?.onContextMenu?.(roll._touchStartX, roll._touchStartY, [], true);
	}, 80);
}

// ============ Edge auto-scroll ============
/**
 * Starts a per-frame scroll once the pointer is within 80px of the edit area edge; the closer to the
 * edge, the faster, with the speed clamped to 1..24px per frame.
 *
 * Outside the left edge (relX <= 0) it scrolls left at full speed: a fast drag skips the trigger
 * window, and scaling the speed proportionally would leave it hugging the edge without scrolling.
 * After scrolling, the marquee is recomputed from its fixed grid anchor.
 */
export function _startEdgeAutoScroll(roll: TouchRoll, screenX: number, screenY: number): void {
	const EDGE = 80;
	const MAX_SPEED = 24;
	const MIN_SPEED = 1;
	const pw = roll._currentPanelWidth;
	const th = roll._cfg.timelineHeight;
	const editW = roll.displayWidth - pw;
	const editH = roll._editAreaBottom() - th;
	let dx = 0;
	let dy = 0;
	// Vertically the check only runs inside the edit area
	if (screenY > th) {
		const relX = screenX - pw;
		const relY = screenY - th;
		if (relX <= 0) {
			dx = -MAX_SPEED;
		} else if (relX < EDGE) {
			const ratioX = 1 - relX / EDGE;
			dx = -(MIN_SPEED + (MAX_SPEED - MIN_SPEED) * ratioX);
		} else if (relX > editW - EDGE) {
			const ratioX2 = 1 - (editW - relX) / EDGE;
			dx = MIN_SPEED + (MAX_SPEED - MIN_SPEED) * ratioX2;
		}
		if (relY < EDGE) {
			const ratioY = 1 - relY / EDGE;
			dy = -(MIN_SPEED + (MAX_SPEED - MIN_SPEED) * ratioY);
		} else if (relY > editH - EDGE) {
			const ratioY2 = 1 - (editH - relY) / EDGE;
			dy = MIN_SPEED + (MAX_SPEED - MIN_SPEED) * ratioY2;
		}
	}
	if (dx !== 0 || dy !== 0) {
		if (!roll._edgeScrollRAF) {
			roll._edgeScrollDx = dx;
			roll._edgeScrollDy = dy;
			roll._edgeScrollRAF = requestAnimationFrame(function loop(): void {
				const maxSx = roll._getMaxScrollX();
				roll.scrollX = Math.min(maxSx, roll.scrollX + (roll._edgeScrollDx || 0));
				roll.scrollY = roll.scrollY + (roll._edgeScrollDy || 0);
				roll._clampScrollX();
				roll._clampScrollY();
				// Recompute the marquee after scrolling: the anchor is a fixed grid cell, the current corner follows the pointer
				if (roll._edgeCurrentX != null) {
					const curY = roll._edgeCurrentY ?? 0;
					if (roll._isSelecting && selectionRect(roll)) {
						const rect = selectionRectTo(roll, roll._edgeCurrentX, curY);
						setSelectionRect(roll, rect);
						roll._selectByRect(rect.tick1, rect.layer1, rect.tick2, rect.layer2, roll._edgeAdditive || false);
					}
				}
				roll._fullRedrawNeeded = true;
				roll.render();
				if (roll._edgeScrollRAF) roll._edgeScrollRAF = requestAnimationFrame(loop);
			});
		}
		roll._edgeScrollDx = dx;
		roll._edgeScrollDy = dy;
	} else {
		// Away from the edges, update the direction but keep the RAF running (stays smooth)
		roll._edgeScrollDx = 0;
		roll._edgeScrollDy = 0;
	}
}

/** Records the pointer position and recomputes the edge scroll speed. */
export function _updateEdgeAutoScroll(roll: TouchRoll, screenX: number, screenY: number, additive: boolean): void {
	roll._edgeCurrentX = screenX;
	roll._edgeCurrentY = screenY;
	roll._edgeAdditive = !!additive;
	_startEdgeAutoScroll(roll, screenX, screenY);
}

/** Stops the edge scroll and clears the pointer position. */
export function _stopEdgeAutoScroll(roll: TouchRoll): void {
	if (roll._edgeScrollRAF) {
		cancelAnimationFrame(roll._edgeScrollRAF);
		roll._edgeScrollRAF = null;
	}
	roll._edgeScrollDx = 0;
	roll._edgeScrollDy = 0;
	roll._edgeCurrentX = null;
	roll._edgeCurrentY = null;
}
