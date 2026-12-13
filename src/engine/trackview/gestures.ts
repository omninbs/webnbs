/**
 * The grid gesture machine: pointer, wheel and key input turned into edit intents.
 *
 * A gesture is decided once, on press, and then only reports: one drag is exactly one
 * `onMoveNotes` call carrying the total delta, so the app can batch it into a single undo step.
 * Everything transient — the drag offset, the marquee rectangle, the pan anchor — lives here and is
 * handed to the painter through `preview()`; the surface stays the only writer of the camera.
 *
 * Coordinates arrive as CSS pixels and the modifier keys the caller observed; the machine reads
 * document state through its host and never holds a note, a song or a camera of its own. A press on
 * the gutter names a layer instead of a cell, which is how the track column selects a track.
 */

import { TRACK_LAYOUT, zoomCameraAt, type Size, type TrackCamera } from './camera';
import { hitTest, noteIdsInRect, type Rect, type TrackIndex } from './hit';

/** Which pointer tool the editor is in: draw places notes, select picks them, erase removes them. */
export type TrackTool = 'draw' | 'select' | 'erase';

/** The edit operations a gesture may request; the surface forwards them to the app unchanged. */
export interface TrackIntents {
	onAddNote(tick: number, row: number): void;
	onMoveNotes(ids: readonly number[], deltaTick: number, deltaRow: number): void;
	onDeleteNotes(ids: readonly number[]): void;
	onSelect(ids: readonly number[], additive: boolean): void;
	/** A press on the gutter row of a layer, which becomes the layer new notes go to. */
	onSelectLayer(row: number): void;
}

/** What the painter draws over the document while a gesture is in flight. */
export interface TrackPreview {
	marquee: Rect | null;
	dragTick: number;
	dragRow: number;
}

export interface GestureHost {
	camera(): TrackCamera;
	/** Writes the camera; the surface clamps and repaints. */
	setCamera(patch: Partial<TrackCamera>): void;
	size(): Size;
	rowCount(): number;
	/** The active pointer tool, read once on press. */
	tool(): TrackTool;
	/** Content length in ticks, which bounds the horizontal fit and the zoom anchor. */
	contentTicks(): number;
	index(): TrackIndex;
	selection(): ReadonlySet<number>;
	/** Asks for a repaint of transient feedback. */
	refresh(): void;
	intents: TrackIntents;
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
	deltaX: number;
	deltaY: number;
	shift: boolean;
	ctrl: boolean;
}

export interface KeyInput {
	key: string;
}

export interface TrackGestures {
	pointerDown(input: PointerInput): void;
	pointerMove(x: number, y: number): void;
	pointerUp(): void;
	cancel(): void;
	wheel(input: WheelInput): void;
	/** Returns whether the key was consumed. */
	key(input: KeyInput): boolean;
	preview(): TrackPreview | null;
}

type Mode = 'idle' | 'pan' | 'move' | 'marquee' | 'erase';

const DRAG_THRESHOLD_MOUSE = 3;
const DRAG_THRESHOLD_TOUCH = 8;
const WHEEL_ZOOM_RATE = 0.0015;

export function createGestures(host: GestureHost): TrackGestures {
	let mode: Mode = 'idle';
	let startX = 0;
	let startY = 0;
	let lastX = 0;
	let lastY = 0;
	let threshold = DRAG_THRESHOLD_MOUSE;
	let dragged = false;
	let additive = false;
	let movingIds: readonly number[] = [];
	let marquee: Rect | null = null;
	let dragTick = 0;
	let dragRow = 0;
	/** Notes the current erase gesture has swept; deleted once, on release. */
	let erased: number[] = [];

	const reset = (): void => {
		mode = 'idle';
		dragged = false;
		movingIds = [];
		marquee = null;
		dragTick = 0;
		dragRow = 0;
		erased = [];
	};

	const consumeKey = (input: KeyInput): boolean => {
		if (input.key !== 'Delete' && input.key !== 'Backspace') return false;
		const ids = [...host.selection()];
		if (ids.length === 0) return false;
		host.intents.onDeleteNotes(ids);
		return true;
	};

	/** A press picks the meaning of the whole gesture: pan, move, marquee, or a click that adds. */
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
		const hit = hitTest(host.index(), host.camera(), input.x, input.y, host.rowCount());
		if (hit.type === 'gutter') {
			if (hit.row >= 0 && hit.row < host.rowCount()) host.intents.onSelectLayer(hit.row);
			return;
		}
		if (hit.type !== 'grid' && hit.type !== 'note') return;
		if (host.tool() === 'erase') {
			mode = 'erase';
			if (hit.type === 'note') erased.push(hit.note.id);
			return;
		}
		if (hit.type === 'grid') {
			// Draw places the note on the press itself; select now and drag out a marquee.
			if (host.tool() === 'draw') host.intents.onAddNote(hit.tick, hit.row);
			else mode = 'marquee';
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
				topRow: camera.topRow - stepY / TRACK_LAYOUT.rowHeight,
			});
			return;
		}
		if (!dragged) {
			if (Math.abs(x - startX) < threshold && Math.abs(y - startY) < threshold) return;
			dragged = true;
		}
		if (mode === 'erase') {
			const hit = hitTest(host.index(), camera, x, y, host.rowCount());
			if (hit.type === 'note' && !erased.includes(hit.note.id)) erased.push(hit.note.id);
			return;
		}
		if (mode === 'move') {
			dragTick = Math.round((x - startX) / camera.pxPerTick);
			dragRow = Math.round((y - startY) / TRACK_LAYOUT.rowHeight);
			host.refresh();
			return;
		}
		marquee = rectBetween(startX, startY, x, y);
		host.refresh();
	};

	const consumePointerUp = (): void => {
		if (mode === 'erase') {
			// One sweep, one undo step: the gesture commits every note it touched at once.
			if (erased.length > 0) host.intents.onDeleteNotes(erased);
			reset();
			host.refresh();
			return;
		}
		if (mode === 'move' && (dragTick !== 0 || dragRow !== 0)) {
			host.intents.onMoveNotes(movingIds, dragTick, dragRow);
		}
		if (mode === 'marquee' && dragged && marquee) {
			host.intents.onSelect(
				noteIdsInRect(host.index(), host.camera(), marquee, host.rowCount()),
				additive,
			);
		}
		// A click on empty grid in select mode is a plain deselect, not a placement.
		if (mode === 'marquee' && !dragged) host.intents.onSelect([], additive);
		const wasDragging = mode === 'move' || mode === 'marquee';
		reset();
		if (wasDragging) host.refresh();
	};

	/**
	 * Rows scroll by default, shift scrolls time, and ctrl or cmd scales time at the pointer.
	 *
	 * Rows keep a fixed height, so a zoom never changes how many layers are visible; only the tick
	 * scale and, through it, the horizontal window move.
	 */
	const consumeWheel = (input: WheelInput): void => {
		const camera = host.camera();
		if (input.ctrl) {
			const factor = clampZoom(Math.exp(-input.deltaY * WHEEL_ZOOM_RATE));
			host.setCamera(
				zoomCameraAt(
					camera,
					host.size(),
					input.x,
					factor,
					host.contentTicks(),
					host.rowCount(),
				),
			);
			return;
		}
		const horizontal = input.deltaX + (input.shift ? input.deltaY : 0);
		const vertical = input.shift ? 0 : input.deltaY;
		host.setCamera({
			leftTick: camera.leftTick + horizontal / camera.pxPerTick,
			topRow: camera.topRow + vertical / TRACK_LAYOUT.rowHeight,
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
		preview: () =>
			marquee || dragTick !== 0 || dragRow !== 0 ? { marquee, dragTick, dragRow } : null,
	};
}

function clampZoom(factor: number): number {
	return Math.min(4, Math.max(0.25, factor));
}

function rectBetween(x0: number, y0: number, x1: number, y1: number): Rect {
	return {
		x: Math.min(x0, x1),
		y: Math.min(y0, y1),
		width: Math.abs(x1 - x0),
		height: Math.abs(y1 - y0),
	};
}
