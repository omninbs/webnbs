/**
 * Wheel input of the roll canvas: pitch nudging, scrolling, zoom, and the touch paint stroke.
 *
 * `bindWheelEvents` installs the canvas listener; the handlers are exported as plain functions so
 * the touch machine can reuse the stroke without a prototype mixin. The numbers follow fixed rules:
 * delta normalisation, the anchor fallback, the volume-knob and mode zone tests, and the 0..87
 * pitch clamp. Zoom travels the roll's discrete stop ladder instead of multiplying a ratio, so
 * equal opposite scrolls always return to the same breakpoint.
 *
 * Edits leave through `RollIntents`, the same table the mouse layer reports to, so the app sees one
 * contract whatever device produced the gesture.
 */

import type { Roll, RollNote } from './roll';
import { reportReject } from './hints';
import { isPlacementLayer, placementKey, placementRow } from './interaction-notes';
import { clampVolumeLevel, GAIN_UNITY, volumeLevelFromGain, VOLUME_LEVEL_STEP } from '@/core/music/gain';
import { clampPan, PAN_FRONT, PAN_ANGLE_STEP, type PanAngle } from '@/core/music/pan';
import { KEY_CENTER } from '@/core/song/types';

/** Merge window (ms) for one wheel pitch gesture; past it the scroll counts as a new gesture and records a fresh undo point. */
const WHEEL_PITCH_UNDO_WINDOW = 700;

/** Wheel delta that counts as one zoom stop; smaller trackpad deltas accumulate. */
const WHEEL_ZOOM_NOTCH = 100;

/** Unspent wheel travel per roll, so small trackpad steps add up to one stop. */
const wheelZoomCarry = new WeakMap<Roll, number>();

/** Undo-merge timestamp for wheel pitch edits; held in a WeakMap so pure input state stays out of Roll's field surface. */
const wheelPitchUndoAt = new WeakMap<Roll, number>();

/**
 * Nudges the pitch of the selected notes under the pointer with the wheel; returns whether the scroll was consumed.
 *
 * The step is 1 semitone by default and 12 with Alt held; one gesture (within 700ms) records a single undo point.
 * Pitch is clamped to 0..87, matching NBS's key domain. A changed hovered note previews its new pitch, and the
 * selection change goes to the app layer through `onNotesChanged`.
 */
export function _tryWheelPitchAdjust(
	roll: Roll,
	ax: number,
	ay: number,
	dy: number,
	altKey: boolean,
): boolean {
	if (!dy) return false;
	const hover: RollNote | null = roll._getNoteAt(ax, ay);
	if (!hover || !hover.id || !roll.selectedNotes[hover.id]) {
		reportReject(roll._intents, 'noSelection', 'pointer');
		return true;
	}
	const step = altKey ? 12 : 1;
	const dir = dy < 0 ? 1 : -1;
	const ids = Object.keys(roll.selectedNotes);
	const intents = roll._intents;
	let changed = false;
	let hoveredDelta = 0;
	const now = performance.now();
	const lastAdjust = wheelPitchUndoAt.get(roll);
	if (lastAdjust === undefined || now - lastAdjust > WHEEL_PITCH_UNDO_WINDOW) {
		intents?.onEditStart?.();
		wheelPitchUndoAt.set(roll, now);
	}
	for (const id of ids) {
		const idx = roll._findNoteById(id);
		if (idx < 0) continue;
		const note = roll.notes[idx];
		const cur = typeof note.key === 'number' && note.key >= 0 ? note.key : KEY_CENTER;
		const next = Math.max(0, Math.min(87, cur + dir * step));
		if (next !== cur) {
			note.key = next;
			changed = true;
			if (id === hover.id) hoveredDelta = next - cur;
		}
	}
	if (changed) {
		intents?.onNotesChanged?.(roll.getSelectedNotes());
		intents?.onHint?.({ kind: 'pitch', semitones: hoveredDelta }, 'pointer');
		// Preview the hovered note at its new pitch
		const hi = roll._findNoteById(hover.id);
		if (hi >= 0) intents?.onNotePreview?.(roll.notes[hi].instrument, roll.notes[hi].key);
	} else {
		reportReject(intents, 'limit', 'pointer');
	}
	roll._fullRedrawNeeded = true;
	roll.requestRender();
	return true;
}

/**
 * Shifts the pan of the selected notes under the pointer with Alt+Shift+wheel; returns whether the
 * scroll was consumed.
 *
 * The hovered note must already be selected, like the pitch wheel above. One notch moves PAN_ANGLE_STEP
 * radians within -pi..pi, and the report names the hovered note's new psychological angle so the bubble shows
 * the value the user is listening to.
 */
export function _tryWheelPanAdjust(
	roll: Roll,
	ax: number,
	ay: number,
	dy: number,
): boolean {
	if (!dy) return false;
	const hover: RollNote | null = roll._getNoteAt(ax, ay);
	if (!hover || !hover.id || !roll.selectedNotes[hover.id]) {
		reportReject(roll._intents, 'noSelection', 'pointer');
		return true;
	}
	const dir = dy < 0 ? 1 : -1;
	const changes: { id: string; pan: PanAngle }[] = [];
	let hoveredPan = hover.pan;
	let hoveredDelta = 0;
	for (const id of Object.keys(roll.selectedNotes)) {
		const idx = roll._findNoteById(id);
		if (idx < 0) continue;
		const note = roll.notes[idx];
		const current = typeof note.pan === 'number' ? note.pan : PAN_FRONT;
		const next = clampPan(Math.round(clampPan(current + dir * PAN_ANGLE_STEP) * 100) / 100);
		if (id === hover.id) hoveredPan = next;
		if (next === current) continue;
		note.pan = next;
		changes.push({ id, pan: next });
		if (id === hover.id) hoveredDelta = next - current;
	}
	if (changes.length > 0) {
		roll._intents?.onSetPan?.(changes);
		roll._intents?.onHint?.({ kind: 'pan', panAngle: hoveredPan, deltaAngle: hoveredDelta }, 'pointer');
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	} else {
		reportReject(roll._intents, 'limit', 'pointer');
	}
	return true;
}

/**
 * Wheel event: normalise the delta, nudge the volume knob, retune the hovered selection, then dispatch scroll/zoom by mode.
 *
 * deltaMode 1 (lines) scales by 16px and 2 (pages) by 100px; events whose deltas are all 0 are ignored outright.
 */
export function _onWheel(roll: Roll, e: WheelEvent): void {
	e.preventDefault();
	// Normalise the scroll amount: differing trackpad and mouse units once made zoom look unresponsive
	let dy = e.deltaY || 0;
	let dx = e.deltaX || 0;
	if (e.deltaMode === 1) {
		dy *= 16;
		dx *= 16;
	} else if (e.deltaMode === 2) {
		dy *= 100;
		dx *= 100;
	}
	// Empty scroll events (some devices emit all-zero deltas): ignore them
	if (!dy && !dx) return;
	const readOnly = roll.isReadOnlyMode?.() === true;
	if (readOnly && e.altKey) {
		reportReject(roll._intents, 'readOnly', 'pointer');
		return;
	}
	// Track volume knob: the wheel nudges the sensory volume level by a fixed step
	if (!readOnly) {
		const hit = roll._hitTestTrackPanel?.(e.offsetX, e.offsetY);
		if (hit && hit.type === 'volumeKnob') {
			const info = roll.getTrackInfo(hit.layer);
			const current = volumeLevelFromGain(info.gain ?? GAIN_UNITY);
			const next = clampVolumeLevel(current + (dy > 0 ? -2 * VOLUME_LEVEL_STEP : 2 * VOLUME_LEVEL_STEP));
			if (next === current) {
				reportReject(roll._intents, 'limit', 'pointer');
				return;
			}
			roll._intents?.onTrackGainChangeStart?.(hit.layer);
			roll._commitTrackVolumeLevel?.(hit.layer, next);
			return;
		}
	}
	// The zoom anchor is fixed at the top centre of the edit area: it grows about the horizontal centre and spreads downwards from the first layer boundary
	const ax = roll._currentPanelWidth + (roll.displayWidth - roll._currentPanelWidth) / 2;
	const ay = roll._editOriginY();

	// Selected note + Alt + hovering it: the wheel retunes it (by octave); a plain wheel always zooms
	if (!readOnly && e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey
		&& _tryWheelPanAdjust(roll, e.offsetX, e.offsetY, dy)) {
		return;
	}
	if (!readOnly && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
		&& _tryWheelPitchAdjust(roll, e.offsetX, e.offsetY, dy, true)) {
		return;
	}

	// The wheel zooms the whole view, anchored at the edit area centre; shift turns it into horizontal scrolling
	if (e.shiftKey) {
		roll.scrollX = roll.scrollX + dy;
		roll._clampScrollX();
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}
	if (dy) {
		const travel = (wheelZoomCarry.get(roll) ?? 0) - dy;
		const steps = Math.trunc(travel / WHEEL_ZOOM_NOTCH);
		wheelZoomCarry.set(roll, travel - steps * WHEEL_ZOOM_NOTCH);
		if (steps === 0) return;
		const direction = steps > 0 ? 1 : -1;
		const before = roll.zoom || 1;
		for (let count = 0; count < Math.abs(steps); count += 1) {
			if (!roll.stepZoom(direction, ax, ay)) break;
		}
		if ((roll.zoom || 1) === before) reportReject(roll._intents, 'limit', 'pointer');
		else roll._intents?.onHint?.({ kind: 'zoom', delta: direction, scale: roll.zoom }, 'pointer');
		return;
	}
	// A trackpad horizontal swipe (deltaX set, deltaY 0) still pans
	roll.scrollX = roll.scrollX + dx;
	roll._clampScrollX();
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/**
 * Touch brush/eraser: sliding a finger places or deletes continuously, matching press-and-drag on desktop.
 *
 * Only active inside the edit area (the left track panel and the timeline are excluded); staying on the
 * same cell does not re-place on touchmove, and the first press takes the standard placement path that
 * records undo. Brush pitch comes from the selected template or active piano key, otherwise centered.
 */
export function _paintStroke(roll: Roll, x: number, y: number, isStart: boolean): void {
	// Touch brush/eraser must only act inside the edit area (the left track panel and timeline are excluded)
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) {
		reportReject(roll._intents, 'outOfRange', 'pointer');
		return;
	}
	if (roll.currentTool === 'eraser') {
		// Eraser: single clear entry point (area clear / continuous clear)
		if (isStart) roll._intents?.onEditStart?.();
		roll._eraseAt(x, y);
		return;
	}
	const brushTick = roll._screenToTickNearest(x);
	const brushLayer = placementRow(roll, y);
	const brushKey = placementKey(roll);
	if (!isPlacementLayer(roll, brushLayer)) {
		reportReject(roll._intents, 'outOfRange', 'pointer');
		return;
	}
	// Do not re-place while staying on the same cell (touchmove hovers one cell for several frames)
	if (!isStart && roll._lastPaintTick === brushTick && roll._lastPaintLayer === brushLayer) return;
	roll._lastPaintTick = brushTick;
	roll._lastPaintLayer = brushLayer;
	// Single placement entry: plain place / sustain place (isStart goes through onNoteAdded / onNoteGroupAdded to record one undo)
	roll._placeBrushNote(brushTick, brushLayer, brushKey, isStart);
}

/**
 * Installs the wheel listener on the canvas.
 *
 * The listener sits on `canvas` with `passive: false`: the wheel must be able to stop the browser from
 * scrolling the whole page. `bindRollEvents` must have installed the track panel and brush methods
 * first; the wheel only calls them.
 */
export function bindWheelEvents(roll: Roll): void {
	roll.canvas.addEventListener('wheel', (event) => {
		_onWheel(roll, event);
	}, { passive: false });
}
