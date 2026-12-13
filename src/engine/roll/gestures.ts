/**
 * The gesture state machine: pointer, wheel and key input turned into edit intents.
 *
 * A gesture is decided once, on press, and then only reports: one drag is exactly one
 * `onMoveNotes` call carrying the total delta, so the app can batch it into a single undo step.
 * Everything transient — the drag offset, the marquee rectangle, the pan anchor — lives here and
 * is handed to the painter through `preview()`; the surface remains the only writer of the camera.
 *
 * Callers pass screen coordinates in CSS pixels and the modifier keys they observed; the machine
 * reads document state through the host and never holds a note or a song of its own.
 */

import type { NoteIndex } from './hit';
import { hitTest, noteIdsInRect } from './hit';
import { xToTick } from './camera';
import type { Camera, Rect, Size } from './camera';
import type { PaintPreview } from './painter';

/** The edit operations a gesture may request; the surface forwards them to the app unchanged. */
export interface RollIntents {
	onAddNote(tick: number, key: number): void;
	onMoveNotes(ids: readonly number[], deltaTick: number, deltaKey: number): void;
	onDeleteNotes(ids: readonly number[]): void;
	onSelect(ids: readonly number[], additive: boolean): void;
	onSeek(tick: number): void;
	onZoomAt(x: number, y: number, factor: number): void;
}

export interface GestureHost {
	camera(): Camera;
	/** Writes the camera; the surface clamps and repaints. */
	setCamera(patch: Partial<Camera>): void;
	size(): Size;
	index(): NoteIndex;
	activeLayer(): number;
	/** Pointer tool; draw places a note on an empty press, select marquees, erase removes. */
	tool(): 'draw' | 'select' | 'erase';
	selection(): ReadonlySet<number>;
	/** Asks for a repaint of transient feedback. */
	refresh(): void;
	intents: RollIntents;
}

export interface PointerInput {
	x: number;
	y: number;
	button: number;
	shift: boolean;
	/** Space held down, the pan modifier. */
	space: boolean;
	touch: boolean;
}

export interface WheelInput {
	x: number;
	y: number;
	deltaX: number;
	deltaY: number;
	shift: boolean;
	ctrl: boolean;
}

export interface KeyInput {
	key: string;
	shift: boolean;
}

export interface RollGestures {
	pointerDown(input: PointerInput): void;
	pointerMove(x: number, y: number): void;
	pointerUp(): void;
	cancel(): void;
	wheel(input: WheelInput): void;
	/** Returns whether the key was consumed. */
	key(input: KeyInput): boolean;
	preview(): PaintPreview | null;
}

type Mode = 'idle' | 'pan' | 'move' | 'marquee' | 'seek' | 'erase';

const DRAG_THRESHOLD_MOUSE = 3;
const DRAG_THRESHOLD_TOUCH = 8;
/** Ticks a bar, the tick-axis counterpart of an octave. */
const NUDGE_BAR_TICKS = 16;
const NUDGE_OCTAVE_KEYS = 12;
const WHEEL_ZOOM_RATE = 0.0015;

export function createGestures(host: GestureHost): RollGestures {
	let mode: Mode = 'idle';
	let startX = 0;
	let startY = 0;
	let lastX = 0;
	let lastY = 0;
	let startTick = 0;
	let startKey = 0;
	let threshold = DRAG_THRESHOLD_MOUSE;
	let dragged = false;
	let additive = false;
	let seekTick = 0;
	let movingIds: readonly number[] = [];
	let marquee: Rect | null = null;
	let dragTick = 0;
	let dragKey = 0;
	/** Notes the current erase gesture has swept; deleted once, on release. */
	let erased: number[] = [];

	const reset = (): void => {
		mode = 'idle';
		dragged = false;
		movingIds = [];
		marquee = null;
		dragTick = 0;
		dragKey = 0;
		erased = [];
	};

	const nudgeSelection = (deltaTick: number, deltaKey: number): boolean => {
		const ids = [...host.selection()];
		if (ids.length === 0) return false;
		host.intents.onMoveNotes(ids, deltaTick, deltaKey);
		return true;
	};

	const consumeKey = (input: KeyInput): boolean => {
		if (input.key === 'Delete' || input.key === 'Backspace') {
			const ids = [...host.selection()];
			if (ids.length === 0) return false;
			host.intents.onDeleteNotes(ids);
			return true;
		}
		const tickStep = input.shift ? NUDGE_BAR_TICKS : 1;
		const keyStep = input.shift ? NUDGE_OCTAVE_KEYS : 1;
		if (input.key === 'ArrowLeft') return nudgeSelection(-tickStep, 0);
		if (input.key === 'ArrowRight') return nudgeSelection(tickStep, 0);
		if (input.key === 'ArrowUp') return nudgeSelection(0, keyStep);
		if (input.key === 'ArrowDown') return nudgeSelection(0, -keyStep);
		return false;
	};

	const consumePointerDown = (input: PointerInput): void => {
		if (mode !== 'idle') return;
		startX = input.x;
		startY = input.y;
		lastX = input.x;
		lastY = input.y;
		threshold = input.touch ? DRAG_THRESHOLD_TOUCH : DRAG_THRESHOLD_MOUSE;
		additive = input.shift;
		if (input.button === 1 || input.space) {
			mode = 'pan';
			return;
		}
		if (input.button !== 0) return;
		const hit = hitTest(
			host.index(),
			host.camera(),
			input.x,
			input.y,
			host.activeLayer(),
		);
		if (hit.type === 'ruler') {
			// A ruler drag translates time: the playhead follows the pointer, never a whole tick.
			mode = 'seek';
			seekTick = xToTick(host.camera(), input.x);
			host.intents.onSeek(Math.max(0, seekTick));
			return;
		}
		if (hit.type === 'keys' || hit.type === 'outside') return;
		startTick = hit.tick;
		startKey = hit.key;
		if (host.tool() === 'erase') {
			mode = 'erase';
			if (hit.type === 'note') erased.push(hit.note.id);
			return;
		}
		if (hit.type === 'grid') {
			mode = 'marquee';
			return;
		}
		const selection = host.selection();
		movingIds = selection.has(hit.note.id) ? [...selection] : [hit.note.id];
		if (!selection.has(hit.note.id)) host.intents.onSelect([hit.note.id], additive);
		mode = 'move';
	};

	const consumePointerMove = (x: number, y: number): void => {
		if (mode === 'idle') return;
		const camera = host.camera();
		if (mode === 'pan') {
			const stepX = x - lastX;
			const stepY = y - lastY;
			lastX = x;
			lastY = y;
			host.setCamera({
				leftTick: camera.leftTick - stepX / camera.pxPerTick,
				topKey: camera.topKey + stepY / camera.pxPerKey,
			});
			return;
		}
		if (!dragged) {
			if (Math.abs(x - startX) < threshold && Math.abs(y - startY) < threshold) return;
			dragged = true;
		}
		if (mode === 'erase') {
			const hit = hitTest(host.index(), camera, x, y, host.activeLayer());
			if (hit.type === 'note' && !erased.includes(hit.note.id)) erased.push(hit.note.id);
			return;
		}
		if (mode === 'move') {
			dragTick = Math.round((x - startX) / camera.pxPerTick);
			dragKey = -Math.round((y - startY) / camera.pxPerKey);
			host.refresh();
			return;
		}
		if (mode === 'marquee') {
			marquee = rectBetween(startX, startY, x, y);
			host.refresh();
			return;
		}
		if (mode === 'seek') {
			const tick = Math.max(0, xToTick(camera, x));
			if (Math.abs(tick - seekTick) < 1e-4) return;
			seekTick = tick;
			host.intents.onSeek(tick);
		}
	};

	const consumePointerUp = (): void => {
		if (mode === 'erase') {
			// One sweep, one undo step, exactly as the grid commits its erase.
			if (erased.length > 0) host.intents.onDeleteNotes(erased);
			reset();
			host.refresh();
			return;
		}
		if (mode === 'move' && (dragTick !== 0 || dragKey !== 0)) {
			host.intents.onMoveNotes(movingIds, dragTick, dragKey);
		}
		if (mode === 'marquee' && dragged && marquee) {
			host.intents.onSelect(noteIdsInRect(host.index(), host.camera(), marquee), additive);
		}
		if (mode === 'marquee' && !dragged && host.tool() === 'draw') host.intents.onAddNote(startTick, startKey);
		const wasDragging = mode === 'move' || mode === 'marquee';
		reset();
		if (wasDragging) host.refresh();
	};

	const consumeWheel = (input: WheelInput): void => {
		if (input.ctrl) {
			host.intents.onZoomAt(input.x, input.y, Math.exp(-input.deltaY * WHEEL_ZOOM_RATE));
			return;
		}
		const camera = host.camera();
		const horizontal = input.deltaX + (input.shift ? input.deltaY : 0);
		const vertical = input.shift ? 0 : input.deltaY;
		host.setCamera({
			leftTick: camera.leftTick + horizontal / camera.pxPerTick,
			topKey: camera.topKey - vertical / camera.pxPerKey,
		});
	};

	return {
		pointerDown: consumePointerDown,
		pointerMove: consumePointerMove,
		pointerUp: consumePointerUp,
		cancel: () => {
			reset();
			host.refresh();
		},
		wheel: consumeWheel,
		key: consumeKey,
		preview: () => (marquee || dragTick !== 0 || dragKey !== 0 ? { marquee, dragTick, dragKey } : null),
	};
}

function rectBetween(x0: number, y0: number, x1: number, y1: number): Rect {
	return {
		x: Math.min(x0, x1),
		y: Math.min(y0, y1),
		width: Math.abs(x1 - x0),
		height: Math.abs(y1 - y0),
	};
}
