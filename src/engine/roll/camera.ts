/**
 * Camera geometry for the roll: the one mapping between document ticks/keys and canvas pixels.
 *
 * The canvas is not all grid. A key column owns the left edge and a ruler the top edge, and that
 * origin belongs to the mapping instead of to each caller: the helpers below add it on the way out
 * and subtract it on the way back, so painter, hit test and gesture agree on which cell a pixel is
 * over and nothing is painted under the chrome.
 *
 * Coordinates are CSS pixels. Fitting and clamping are pure functions of a camera, a viewport and
 * the document's content; the app applies them at the single door that writes the camera.
 */

import { KEY_MAX, KEY_MIN } from '@/core/song/types';

/**
 * Pixels of chrome the grid sits beside: the key column on the left, the ruler on top.
 *
 * The sizes are the ones `styles/theme.css` declares for a canvas key column and ruler, so the roll
 * and the grid view share one origin: 64px of keys, 24px of ruler.
 */
export const ROLL_LAYOUT = {
	keyColumnWidth: 64,
	rulerHeight: 24,
} as const;

/** Scale range a camera may hold, so a fit or a wheel step cannot leave what the roll can draw. */
export const CAMERA_LIMITS = {
	minPxPerTick: 2,
	maxPxPerTick: 120,
	minPxPerKey: 6,
	maxPxPerKey: 40,
} as const;

/** The slice of the grid on screen and its scale; structurally identical to the app's camera. */
export interface Camera {
	/** Tick at the grid's left edge. */
	leftTick: number;
	/** Key at the grid's top edge; keys decrease downwards. */
	topKey: number;
	pxPerTick: number;
	pxPerKey: number;
}

/** Canvas extent in CSS pixels. */
export interface Size {
	width: number;
	height: number;
}

/** A rectangle in CSS pixels, screen space. */
export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Inclusive tick span, the unit every range query speaks in. */
export interface TickRange {
	first: number;
	last: number;
}

/** Inclusive key span, `top` above `bottom` because keys increase upwards. */
export interface KeyRange {
	top: number;
	bottom: number;
}

/** The document extent a fit frames: its length and the keys its notes use, before padding. */
export interface ContentBounds {
	ticks: number;
	bottomKey: number;
	topKey: number;
}

/** Rows of padding a fit leaves above and below the used key range. */
const FIT_KEY_PADDING = 2;

/** The part of the canvas the grid occupies; the chrome outside it paints over no grid at all. */
export function contentRect(size: Size): Rect {
	return {
		x: ROLL_LAYOUT.keyColumnWidth,
		y: ROLL_LAYOUT.rulerHeight,
		width: Math.max(0, size.width - ROLL_LAYOUT.keyColumnWidth),
		height: Math.max(0, size.height - ROLL_LAYOUT.rulerHeight),
	};
}

/** Screen x of a tick, measured from the canvas edge so the key column is included. */
export function tickToX(camera: Camera, tick: number): number {
	return ROLL_LAYOUT.keyColumnWidth + (tick - camera.leftTick) * camera.pxPerTick;
}

/** Document tick at a screen x; the inverse of `tickToX` for every x, column included. */
export function xToTick(camera: Camera, x: number): number {
	return camera.leftTick + (x - ROLL_LAYOUT.keyColumnWidth) / camera.pxPerTick;
}

/** Screen y of a key row's top edge, measured from the canvas edge so the ruler is included. */
export function keyToY(camera: Camera, key: number): number {
	return ROLL_LAYOUT.rulerHeight + (camera.topKey - key) * camera.pxPerKey;
}

/** Document key coordinate at a screen y; the inverse of `keyToY` for every y, ruler included. */
export function yToKey(camera: Camera, y: number): number {
	return camera.topKey - (y - ROLL_LAYOUT.rulerHeight) / camera.pxPerKey;
}

/** The key whose row covers `y`, rounding towards the row a pixel belongs to. */
export function keyAtY(camera: Camera, y: number): number {
	return Math.ceil(yToKey(camera, y));
}

/** Ticks overlapping the grid, one tick of margin so half-visible cells still paint. */
export function visibleTicks(camera: Camera, size: Size): TickRange {
	const rect = contentRect(size);
	return {
		first: Math.max(0, Math.floor(xToTick(camera, rect.x)) - 1),
		last: Math.ceil(xToTick(camera, rect.x + rect.width)) + 1,
	};
}

/** Keys overlapping the grid, one row of margin so a partly visible row still paints. */
export function visibleKeys(camera: Camera, size: Size): KeyRange {
	const rect = contentRect(size);
	return {
		top: Math.min(KEY_MAX, keyAtY(camera, rect.y) + 1),
		bottom: Math.max(KEY_MIN, keyAtY(camera, rect.y + rect.height) - 1),
	};
}

/** Holds a scale between two bounds, the one clamp every axis and limit pair shares. */
export function clampScale(scale: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, scale));
}

/**
 * Keeps a camera inside the document and inside its own scale: no scroll before tick zero, past
 * the last tick, or more than half a viewport beyond the highest and lowest key.
 *
 * The pitch slack at both ends is deliberate — it lets an edge row reach the middle of the screen
 * instead of sticking to it — and it is the only freedom left: everything else pins to the
 * document. Scale is clamped into `CAMERA_LIMITS` here too, so no writer can hand over a camera
 * the rest of the roll cannot draw.
 */
export function clampCamera(camera: Camera, size: Size, contentTicks: number): Camera {
	const rect = contentRect(size);
	const pxPerTick = clampScale(
		camera.pxPerTick,
		CAMERA_LIMITS.minPxPerTick,
		CAMERA_LIMITS.maxPxPerTick,
	);
	const pxPerKey = clampScale(camera.pxPerKey, CAMERA_LIMITS.minPxPerKey, CAMERA_LIMITS.maxPxPerKey);
	const keySpan = rect.height / pxPerKey;
	const lastLeftTick = Math.max(0, contentTicks - rect.width / pxPerTick);
	return {
		pxPerTick,
		pxPerKey,
		leftTick: Math.min(Math.max(0, camera.leftTick), lastLeftTick),
		topKey: Math.min(KEY_MAX + keySpan / 2, Math.max(keySpan / 2, camera.topKey)),
	};
}

/**
 * Frames content in a viewport: the document's length across and its used key range down, each
 * filled and centred, at a scale the limits allow.
 *
 * The key range is padded by a couple of rows and kept on the 88-key axis, so a two-note song still
 * reads as pitch. A viewport without a content area yields the extreme scales instead of a division
 * by zero; `clampCamera` then decides what is visible.
 */
export function fitCamera(size: Size, bounds: ContentBounds): Camera {
	const rect = contentRect(size);
	const bottomKey = Math.max(KEY_MIN, bounds.bottomKey - FIT_KEY_PADDING);
	const topKey = Math.min(KEY_MAX, bounds.topKey + FIT_KEY_PADDING);
	const ticks = Math.max(1, bounds.ticks);
	const rows = Math.max(1, topKey - bottomKey + 1);
	const pxPerTick = clampScale(
		rect.width / ticks,
		CAMERA_LIMITS.minPxPerTick,
		CAMERA_LIMITS.maxPxPerTick,
	);
	const pxPerKey = clampScale(rect.height / rows, CAMERA_LIMITS.minPxPerKey, CAMERA_LIMITS.maxPxPerKey);
	return clampCamera(
		{
			leftTick: ticks / 2 - rect.width / pxPerTick / 2,
			topKey: (bottomKey + topKey) / 2 + rect.height / pxPerKey / 2,
			pxPerTick,
			pxPerKey,
		},
		size,
		ticks,
	);
}
