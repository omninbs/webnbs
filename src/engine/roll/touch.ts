/**
 * Touch input of the roll canvas: the press decision, the move routing and the release.
 *
 * A touch is decided once, when it starts, and every later move is routed by `_touchMode`; the
 * machine keeps the legacy transitions verbatim — 600ms long press, the 10px tap/long-press
 * threshold, the 2px per-axis pinch threshold, the 80px edge window and its 1..24px/frame speed.
 * This module decides what the finger means; `touch-support.ts` owns the state values, the
 * conversions, the pinch zoom, the feedback and the edge scroll, and everything this module
 * exported before the split is re-exported at the bottom, so a caller still needs one import.
 *
 * Edits and menus leave through `RollIntents` (the mouse layer's table); note selection, dragging,
 * painting and the track panel are the methods the interaction layer installs, so `bindTouchEvents`
 * must run after `bindRollEvents`. One legacy branch has no owner in the current tree and is routed
 * instead of reimplemented: lyric/audio blocks report the press through `onLanePress`.
 */

import { makeSelectionRect, marqueeOf, selectionRectTo, setMarquee } from './marquee';
import type { Roll } from './roll';
import {
	applyPinchZoom,
	finishKnobDrag,
	initTouchState,
	scrubTo,
	volumeKnobDrag,
	_cancelLongPress,
	_fadeOutAnimation,
	_showLongPressMenu,
	_startLongPressTimer,
	_stopEdgeAutoScroll,
	_updateEdgeAutoScroll,
	type TouchRoll,
} from './touch-support';
import { _paintStroke } from './wheel';

/** Wait (ms) before a track drag handle starts dragging. */
const TRACK_DRAG_DELAY = 250;

// ============ Touch start ============
export function _onTouchStart(roll: TouchRoll, e: TouchEvent): void {
	// Global flag: a popup was just closed, so this touchstart must not trigger any interaction; progress bar / timeline drags are exempt
	let isProgressBarArea = false;
	if (e.touches.length === 1) {
		const rect0 = roll.canvas.getBoundingClientRect();
		const ty0 = e.touches[0].clientY - rect0.top;
		// The timeline bar region (top and bottom layouts alike) is decided by the shared zone lookup
		if (roll._timelineZoneAt(ty0) !== null) isProgressBarArea = true;
	}
	if (roll._suppressNextClick && !isProgressBarArea) {
		roll._suppressNextClick = false;
		return;
	}
	e.preventDefault();

	if (e.touches.length === 2) {
		_cancelLongPress(roll);
		_fadeOutAnimation(roll);
		roll._touchMode = 'zoom';
		roll._touchMoved = false;
		const t1 = e.touches[0];
		const t2 = e.touches[1];
		const pinchDx = t1.clientX - t2.clientX;
		const pinchDy = t1.clientY - t2.clientY;
		roll._pinchDist = Math.sqrt(pinchDx * pinchDx + pinchDy * pinchDy);
		// Free zoom: record both spacings, then scale each direction by its own ratio while moving (no dominant-axis lock)
		roll._pinchDX0 = Math.max(1, Math.abs(pinchDx));
		roll._pinchDY0 = Math.max(1, Math.abs(pinchDy));
		roll._pinchLastDX = roll._pinchDX0;
		roll._pinchLastDY = roll._pinchDY0;
		const rect = roll.canvas.getBoundingClientRect();
		roll._pinchMidX = (t1.clientX + t2.clientX) / 2 - rect.left;
		roll._pinchMidY = (t1.clientY + t2.clientY) / 2 - rect.top;
		roll._lastTouchX = roll._pinchMidX;
		roll._lastTouchY = roll._pinchMidY;
		return;
	}

	// Read-only mode: one finger only pans / drags the timeline bar, never placing or editing notes
	if (e.touches.length === 1 && roll.isReadOnlyMode?.() === true) {
		const roTouch = e.touches[0];
		const roRect = roll.canvas.getBoundingClientRect();
		const roX = roTouch.clientX - roRect.left;
		const roY = roTouch.clientY - roRect.top;
		roll._touchStartX = roX;
		roll._touchStartY = roY;
		roll._lastTouchX = roX;
		roll._lastTouchY = roY;
		roll._touchMoved = false;
		const roZone = roll._timelineZoneAt(roY);
		if (roZone === 'progress') {
			roll._isDraggingProgressBar = true;
			roll._touchMode = 'progress-drag';
			roll._scrollFromSliderX(roX, true);
		} else if (roZone === 'ruler') {
			roll._isTimelineDrag = true;
			roll._touchMode = 'timeline-drag';
			roll._timelineDragStartX = roX;
			roll._timelineDragMoved = true;
			scrubTo(roll, roX);
		} else {
			roll._touchMode = 'pan';
		}
		return;
	}

	if (e.touches.length !== 1) return;
	const touch = e.touches[0];
	const rect = roll.canvas.getBoundingClientRect();
	const x = touch.clientX - rect.left;
	const y = touch.clientY - rect.top;

	// Sync _lastMouseX/Y so paste and the long-press menu can use the last touch position
	roll._lastMouseX = x;
	roll._lastMouseY = y;
	const pw = roll._currentPanelWidth;

	// Timeline zone test: 'progress' progress bar / 'ruler' time ruler / null edit area
	const tlZone = roll._timelineZoneAt(y);
	// Slider: pages left/right (dragging scrolls the view without moving the playhead), in both top and bottom layouts
	if (tlZone === 'progress') {
		roll._isDraggingProgressBar = true;
		roll._touchMode = 'progress-drag';
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._scrollFromSliderX(x, true);
		return;
	}

	// Lyric track rows: block interaction belongs to the track subsystem, this layer only reports the press and keeps panning
	const lyricTouchLane = roll._lyricLaneAtY(y);
	if (lyricTouchLane >= 0 && x >= pw) {
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._touchMoved = false;
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._intents?.onLanePress?.('lyric', lyricTouchLane, x, y);
		roll._touchMode = 'lyric-blank';
		return;
	}

	// Audio track rows: same as above, the press is reported and this layer handles the pan
	const audioTouchLane = roll._audioLaneAtY(y);
	if (audioTouchLane >= 0 && x >= pw) {
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._touchMoved = false;
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._intents?.onLanePress?.('audio', audioTouchLane, x, y);
		roll._touchMode = 'audio-blank';
		return;
	}

	// Time ruler: while dragging, time follows the finger directly (pixel level, no grid snapping)
	if (tlZone === 'ruler' && x >= pw) {
		roll._isTimelineDrag = true;
		roll._touchMode = 'timeline-drag';
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._timelineDragStartX = x;
		roll._timelineDragMoved = true;
		scrubTo(roll, x);
		return;
	}

	// Playhead drag: touch near the red playhead line inside the edit area (the touch width is widened to 16px on mobile)
	if (y >= roll._cfg.timelineHeight && x >= pw) {
		const tphTick = roll.playheadTick ?? 0;
		const tphX = roll._tickToScreen(tphTick);
		if (Math.abs(x - tphX) <= 16) {
			roll._isDraggingPlayhead = true;
			roll._touchMode = 'playhead-drag';
			roll._touchStartX = x;
			roll._touchStartY = y;
			roll._lastTouchX = x;
			roll._lastTouchY = y;
			scrubTo(roll, x);
			return;
		}
	}

	// Check whether a button in the left track info panel was hit
	if (x < pw && y >= roll._cfg.timelineHeight) {
		const hitResult = roll._hitTestTrackPanel?.(x, y) ?? null;
		if (hitResult) {
			// Volume knob: the press starts a vertical drag straight away (no long press needed)
			if (hitResult.type === 'volume') {
				const tvInfo = roll.getTrackInfo(hitResult.layer);
				roll._volumeKnobDrag = {
					layer: hitResult.layer,
					startY: touch.clientY,
					startVal: tvInfo.volume !== undefined ? tvInfo.volume : 100,
					touch: true,
				};
				roll._intents?.onVolumeChangeStart?.(hitResult.layer);
				roll._touchMode = 'volume-knob';
				roll._touchStartX = x;
				roll._touchStartY = y;
				roll._lastTouchX = x;
				roll._lastTouchY = y;
				return;
			}
			// Drag handle: a long press enters drag mode (the same flow for NBS, lyric and audio tracks)
			if (hitResult.type === 'drag' || hitResult.type === 'lyric-drag' || hitResult.type === 'audio-drag') {
				const touchDragRow = roll._dragRowOfHit(hitResult);
				roll._touchMode = 'track-drag-pending';
				roll._touchStartX = x;
				roll._touchStartY = y;
				roll._lastTouchX = x;
				roll._lastTouchY = y;
				roll._draggedTrackLayer = touchDragRow;
				roll._dragTargetLayer = touchDragRow;
				roll._trackDragStartY = y;
				// Enter drag mode after the long press
				roll._trackDragTimer = window.setTimeout(() => {
					roll._touchMode = 'track-drag';
					roll._isDraggingTrack = true;
					roll._trackDragGrabY = roll._lastTouchY;
					// Clear the offset left over from last time; if the previous reorder animation has not been committed yet, commit it now so nothing is lost
					if (roll._trackAnimPendingReorder) roll._commitTrackReorderIfPending();
					else roll._stopTrackAnim();
					roll.render();
				}, TRACK_DRAG_DELAY);
				return;
			}
			// Remember the pressed button and fire it on touchend, so a stray touch cannot trigger it
			roll._pendingTrackButton = hitResult;
			roll._pendingTrackClientX = touch.clientX;
			roll._pendingTrackClientY = touch.clientY;
			roll._touchStartX = x;
			roll._touchStartY = y;
			roll._touchMode = 'track-btn';
			return;
		}
	}

	// Track selection mode: tapping selects a track row (shared by performance mode and song compression)
	if (roll.currentTool === 'performance' || roll._trackSelectMode) {
		const perfLayer = roll._screenToLayer(y);
		if (perfLayer >= 0 && perfLayer < roll.trackCount) {
			const selList = roll._trackSelectMode ? roll.compressionSelectedLayers : roll.performanceSelectedLayers;
			const idx = selList.indexOf(perfLayer);
			if (idx >= 0) {
				selList.splice(idx, 1);
			} else {
				selList.push(perfLayer);
			}
			roll._highlightLayer = selList.length > 0 ? selList[selList.length - 1] : -1;
			roll.render();
			if (roll._trackSelectMode) {
				roll._intents?.onTrackSelectChanged?.(selList.slice());
			} else {
				roll._intents?.onPerformanceLayersChanged?.(roll.performanceSelectedLayers);
			}
		}
		return;
	}

	// Touch brush/eraser: a finger press and slide places or deletes, without long press, pan or canvas pan — "slide to draw"
	if ((roll.currentTool === 'brush' || roll.currentTool === 'eraser')
		&& x >= pw && y >= roll._cfg.timelineHeight) {
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._touchMoved = false;
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._lastPaintTick = Number.NaN;
		roll._lastPaintLayer = -1;
		roll._touchMode = 'paint';
		// Draw/erase on press (the first press goes through the standard path and records one undo)
		_paintStroke(roll, x, y, true);
		return;
	}

	roll._touchStartTime = Date.now();
	roll._touchStartX = x;
	roll._touchStartY = y;
	roll._lastTouchX = x;
	roll._lastTouchY = y;
	roll._touchMoved = false;
	roll._dragStartX = x;
	roll._dragStartY = y;
	roll._longPressFired = false;
	roll._isDraggingNote = false;
	roll._pendingTrackButton = null;

	const clickedNote = roll._getNoteAt(x, y);
	roll._touchedNote = clickedNote || null;

	if (clickedNote) {
		if (roll.currentTool === 'select') {
			// Touch select tool: tapping a note toggles it in the multi-selection (as if Ctrl were held), without clearing the existing selection
			roll._toggleSelection(clickedNote);
			// Drag only while the note is still selected (a note just toggled off does not drag)
			if (clickedNote.id && roll.selectedNotes[clickedNote.id]) {
				roll._beginDragPreview(x, y, clickedNote.id);
			}
		} else {
			// If the pressed note is already part of a multi-selection, leave the selection untouched
			if (!(clickedNote.id && roll.selectedNotes[clickedNote.id]
				&& Object.keys(roll.selectedNotes).length > 1)) {
				roll._selectNote(clickedNote, false);
			}
			// Record the drag preview anchor when a note is pressed (the notes follow the finger instead of jumping cells)
			if (clickedNote.id) roll._beginDragPreview(x, y, clickedNote.id);
		}
	} else if (roll.currentTool === 'select') {
		// Touch select tool: pressing empty space starts a marquee at once (additive, keeping the existing selection), and it follows the finger directly
		roll._isSelecting = true;
		roll._selectStartTick = roll._screenToTick(x);
		roll._selectStartLayer = roll._screenToLayer(y);
		setMarquee(roll, makeSelectionRect(roll, x, y, x, y));
	}
	// Everything else: on mobile a tap on empty space does not clear the selection, only the deselect button does

	// Pressing empty space with the select tool goes straight into marquee mode (drag-select); everything else stays a tap
	roll._touchMode = (roll.currentTool === 'select' && !clickedNote) ? 'drag-select' : 'tap';
	// Marquee mode needs no long-press menu, so no long-press timer starts and nothing interrupts the marquee after 600ms
	if (roll._touchMode !== 'drag-select') _startLongPressTimer(roll, clickedNote);
}

// ============ Touch move ============
export function _onTouchMove(roll: TouchRoll, e: TouchEvent): void {
	e.preventDefault();

	if (e.touches.length === 2 && roll._touchMode === 'zoom') {
		applyPinchZoom(roll, e);
		return;
	}

	if (e.touches.length !== 1) return;
	const touch = e.touches[0];
	const rect = roll.canvas.getBoundingClientRect();
	const x = touch.clientX - rect.left;
	const y = touch.clientY - rect.top;
	// Volume knob drag: vertical movement maps to volume
	if (roll._touchMode === 'volume-knob') {
		const vk = volumeKnobDrag(roll);
		if (vk) {
			vk.lastVal = roll._previewTrackVolume(vk.layer, vk.startVal + (vk.startY - touch.clientY) * 0.4);
			roll._lastTouchX = x;
			roll._lastTouchY = y;
			return;
		}
	}

	const dx = Math.abs(x - roll._touchStartX);
	const dy = Math.abs(y - roll._touchStartY);

	// Lyric/audio track rows: block interaction belongs to the track subsystem, this layer turns the move into a canvas pan
	if (roll._touchMode === 'lyric-blank' || roll._touchMode === 'audio-blank') {
		if (dx > 6 || dy > 6) roll._touchMoved = true;
		const pDx = roll._lastTouchX - x;
		const pDy = roll._lastTouchY - y;
		if (Math.abs(pDx) > 0 || Math.abs(pDy) > 0) {
			roll.scrollX = roll.scrollX + pDx;
			roll.scrollY = roll.scrollY + pDy;
			roll._clampScrollX();
			roll._clampScrollY();
			roll._fullRedrawNeeded = true;
			roll.requestRender();
		}
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		return;
	}

	if (roll._touchMode === 'playhead-drag' && roll._isDraggingPlayhead) {
		scrubTo(roll, x);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		return;
	}

	// Time ruler drag: time follows the finger continuously
	if (roll._touchMode === 'timeline-drag' && roll._isTimelineDrag) {
		scrubTo(roll, x);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}

	// Top slider drag (pages the view left/right)
	if (roll._touchMode === 'progress-drag' && roll._isDraggingProgressBar) {
		roll._scrollFromSliderX(x, false);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}

	// Track drag reorder - waiting for the long press
	if (roll._touchMode === 'track-drag-pending') {
		// Moving past the threshold cancels the long press and becomes a pan
		if (dy > 10 || dx > 10) {
			if (roll._trackDragTimer) {
				clearTimeout(roll._trackDragTimer);
				roll._trackDragTimer = null;
			}
			roll._touchMode = 'pan';
			roll._draggedTrackLayer = -1;
			roll._stopTrackAnim();
		}
		return;
	}

	if (roll._touchMode === 'track-drag' && roll._isDraggingTrack) {
		roll._updateTrackDrag(y);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		return;
	}

	// Mid-gesture movement test for a track panel button
	if (roll._touchMode === 'track-btn') {
		if (dx > 8 || dy > 8) {
			roll._pendingTrackButton = null;
			roll._touchMode = 'pan';
		} else {
			return;
		}
	}

	// Touch brush/eraser: slides place or delete continuously (no movement threshold, staying "slide to draw")
	if (roll._touchMode === 'paint') {
		_paintStroke(roll, x, y, false);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}

	if (!roll._touchMoved && (dx > 10 || dy > 10)) roll._touchMoved = true;

	// Already in the long-press animation and the finger starts moving → hide the animation, switch to marquee/drag
	if (roll._touchMode === 'longpress-anim' && roll._touchMoved) {
		_fadeOutAnimation(roll);
		_cancelLongPress(roll);
		if (roll._touchedNote) {
			// Moving after a long press on a note → drag the notes
			roll._snapDragPositions();
			roll._touchMode = 'select';
			roll._isDraggingNote = true;
		} else {
			// Moving after a long press on empty space → marquee mode (additive=true, keeping the current selection)
			roll._touchMode = 'drag-select';
			roll._isSelecting = true;
			roll._selectStartTick = roll._screenToTick(roll._dragStartX);
			roll._selectStartLayer = roll._screenToLayer(roll._dragStartY);
			setMarquee(roll, makeSelectionRect(roll, roll._dragStartX, roll._dragStartY, x, y));
		}
	}

	// Moved before the long press fired: cancel the long press and switch to drag/pan
	if (roll._touchMoved && !roll._longPressFired && roll._touchMode === 'tap') {
		_cancelLongPress(roll);
		if (roll._touchedNote) {
			roll._snapDragPositions();
			roll._touchMode = 'select';
			roll._isDraggingNote = true;
		} else {
			roll._touchMode = 'pan';
		}
	}

	if (roll._touchMode === 'select' && roll._isDraggingNote) {
		// Notes preview live under the finger and snap to the nearest cell (the target cell is outlined)
		roll._updateDragPreview(x, y);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	} else if (roll._touchMode === 'pan') {
		const pDx = roll._lastTouchX - x;
		const pDy = roll._lastTouchY - y;
		if (Math.abs(pDx) > 0 || Math.abs(pDy) > 0) {
			roll.scrollX = roll.scrollX + pDx;
			roll.scrollY = roll.scrollY + pDy;
			roll._clampScrollX();
			roll._clampScrollY();
			roll._lastTouchX = x;
			roll._lastTouchY = y;
			roll._fullRedrawNeeded = true;
			roll.requestRender();
		}
	} else if (roll._touchMode === 'drag-select') {
		const rectNow = selectionRectTo(roll, x, y);
		setMarquee(roll, rectNow);
		roll._selectByRect(rectNow.tick1, rectNow.layer1, rectNow.tick2, rectNow.layer2, true);
		_updateEdgeAutoScroll(roll, x, y, true);
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
}

// ============ Touch end ============
export function _onTouchEnd(roll: TouchRoll, _e: TouchEvent): void {
	// Close out a volume knob drag: commit the final volume on release
	if (roll._volumeKnobDrag) {
		roll._touchMode = 'none';
		finishKnobDrag(roll);
		return;
	}
	// Unless this is a note drag, clear the drag preview state
	if (roll._touchMode !== 'select' || !roll._isDraggingNote) roll._dragPreview = null;

	if (roll._touchMode === 'playhead-drag') {
		roll._isDraggingPlayhead = false;
		roll._touchMode = 'none';
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	// Lyric/audio track rows: the track subsystem already got the press, the release only resets
	if (roll._touchMode === 'lyric-blank' || roll._touchMode === 'audio-blank') {
		roll._touchMode = 'none';
		return;
	}

	// Time ruler drag ended: time already landed under the pointer while dragging, the release does not correct it
	if (roll._touchMode === 'timeline-drag') {
		roll._isTimelineDrag = false;
		roll._touchMode = 'none';
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	// Top progress bar drag ended
	if (roll._touchMode === 'progress-drag') {
		roll._isDraggingProgressBar = false;
		roll._touchMode = 'none';
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	if (roll._touchMode === 'track-drag-pending') {
		if (roll._trackDragTimer) {
			clearTimeout(roll._trackDragTimer);
			roll._trackDragTimer = null;
		}
		roll._touchMode = 'none';
		roll._draggedTrackLayer = -1;
		roll._dragTargetLayer = -1;
		roll._stopTrackAnim();
		return;
	}

	if (roll._touchMode === 'track-drag' && roll._isDraggingTrack) {
		roll._touchMode = 'none';
		roll._settleTrackDrag();  // commit the reorder once the settle animation has converged
		return;
	}

	if (roll._touchMode === 'track-btn') {
		const btn = roll._pendingTrackButton;
		roll._pendingTrackButton = null;
		roll._touchMode = 'none';
		if (btn) {
			// The panel handler only reads clientX/clientY, so a synthetic event is enough
			const synthE = {
				clientX: roll._pendingTrackClientX || 0,
				clientY: roll._pendingTrackClientY || 0,
			} as unknown as MouseEvent;
			roll._handleTrackPanelHit(btn, synthE);
		}
		return;
	}

	if (roll._touchMode === 'zoom') {
		roll._touchMode = 'none';
		roll._pinchDist = 0;
		roll._pinchAxis = null;
		roll._pinchDX0 = 0;
		roll._pinchDY0 = 0;
		roll._pinchLastDX = 0;
		roll._pinchLastDY = 0;
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	// Touch brush/eraser: lifting the finger ends the stroke
	if (roll._touchMode === 'paint') {
		roll._touchMode = 'none';
		roll._lastPaintTick = Number.NaN;
		roll._lastPaintLayer = -1;
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	if (roll._touchMode === 'select' && roll._isDraggingNote) {
		if (Object.keys(roll.selectedNotes).length > 0) roll._finalizeDragMove();
		roll._touchMode = 'none';
		roll._isDraggingNote = false;
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	if (roll._touchMode === 'pan') {
		roll._touchMode = 'none';
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	if (roll._touchMode === 'drag-select') {
		_stopEdgeAutoScroll(roll);
		const rect = marqueeOf(roll);
		if (rect) roll._selectByRect(rect.tick1, rect.layer1, rect.tick2, rect.layer2, true);
		roll._touchMode = 'none';
		roll._isSelecting = false;
		setMarquee(roll, null);
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	// Long-press animation mode: released without moving → open the menu
	if (roll._touchMode === 'longpress-anim') {
		_cancelLongPress(roll);
		_showLongPressMenu(roll, roll._longPressIsOnNote, Object.keys(roll.selectedNotes).length > 0);
		roll._touchMode = 'none';
		return;
	}

	_cancelLongPress(roll);
	roll._touchMode = 'none';

	if (!roll._touchMoved && !roll._longPressFired) {
		if (roll.currentTool === 'performance') {
			// Performance mode does not place notes on touchend; selection was already handled in touchstart
		} else if (roll._touchedNote) {
			if (roll.currentTool === 'select') {
				// Select tool: the selection was already handled in touchstart by _toggleSelection
			} else {
				roll._selectNote(roll._touchedNote, false);
			}
			roll._touchedNote = null;
			roll._fullRedrawNeeded = true;
			roll.render();
		} else {
			const tick2 = roll._screenToTick(roll._touchStartX);
			const layer2 = roll._screenToLayer(roll._touchStartY);
			if (layer2 >= 0 && layer2 < roll.trackCount) {
				const selectedKey = roll._selectedKey;
				const useKey = selectedKey !== undefined && selectedKey !== null && selectedKey >= 0
					? selectedKey
					: layer2;
				roll._intents?.onAddNote(tick2, layer2, useKey);
				// Placing already triggers a redraw in the app layer, no extra render needed
			}
		}
	}

	roll._touchedNote = null;
}

/**
 * Installs the touch listeners on the canvas and seeds the touch state machine (matching the legacy constructor).
 *
 * touchstart/touchmove must be `passive: false` to stop the browser from zooming/scrolling; touchend and
 * touchcancel use the default mode, as in the legacy editor. Call `bindRollEvents` to install the
 * interaction methods first, then this function.
 */
export function bindTouchEvents(roll: Roll): void {
	const host = roll as TouchRoll;
	initTouchState(host);

	host.canvas.addEventListener('touchstart', (event) => {
		_onTouchStart(host, event);
	}, { passive: false });
	host.canvas.addEventListener('touchmove', (event) => {
		_onTouchMove(host, event);
	}, { passive: false });
	host.canvas.addEventListener('touchend', (event) => {
		_onTouchEnd(host, event);
	});
	host.canvas.addEventListener('touchcancel', (event) => {
		_onTouchEnd(host, event);
	});
}

// ============ Re-exports ============
// Before the split these symbols were exported straight from this module; callers only know `./touch`, so they are forwarded unchanged.
export { _cancelLongPress, _fadeOutAnimation, _startLongPressAnimation, _startLongPressTimer } from './touch-support';
export { _startEdgeAutoScroll, _stopEdgeAutoScroll, _updateEdgeAutoScroll } from './touch-support';
export type { TouchMode } from './touch-support';
export type { MarqueeRect } from './marquee';
