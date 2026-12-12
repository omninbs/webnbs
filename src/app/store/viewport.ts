/**
 * The two canvas cameras: what slice of each surface is on screen, at which scale, in which window.
 *
 * Neither surface keeps a camera of its own, so `view.fit` can frame the one on screen and a later
 * restore of the view state has one place to read. The roll's axes are tick and key, the grid's are
 * tick and layer row, so each has its own camera type and its own clamp, and `setCamera` /
 * `setGridCamera` are the only doors into them: every write — pointer, command or framing — is
 * clamped there against the window and the document, so no caller has to know the bounds, and a
 * camera read anywhere is one its surface can draw.
 */

import { signal } from '@preact/signals';
import { contentLength } from '@/core/song/song';
import {
	CAMERA_LIMITS,
	clampCamera,
	clampScale,
	contentRect,
	xToTick,
	yToKey,
	type Camera,
	type Size,
} from '@/engine/roll';
import {
	clampCamera as clampGridCamera,
	fitCamera as fitGridCamera,
	usedRowRange,
	type TrackCamera,
} from '@/engine/trackview';
import { song } from './document';

export { CAMERA_LIMITS };

export const camera = signal<Camera>({ leftTick: 0, topKey: 87, pxPerTick: 14, pxPerKey: 16 });

/** Roll canvas extent in CSS pixels; zero until a surface reports one. */
export const rollViewport = signal<Size>({ width: 0, height: 0 });

export function setCamera(next: Partial<Camera>): void {
	camera.value = clampCamera(
		{ ...camera.value, ...next },
		rollViewport.value,
		contentLength(song.value),
	);
}

/** Zoom around a fixed screen point, so the grid does not slide under the cursor. */
export function zoomAt(screenX: number, screenY: number, factor: number, size: Size): void {
	const current = camera.value;
	const rect = contentRect(size);
	const pxPerTick = clampScale(
		current.pxPerTick * factor,
		CAMERA_LIMITS.minPxPerTick,
		CAMERA_LIMITS.maxPxPerTick,
	);
	const pxPerKey = clampScale(
		current.pxPerKey * factor,
		CAMERA_LIMITS.minPxPerKey,
		CAMERA_LIMITS.maxPxPerKey,
	);
	setCamera({
		pxPerTick,
		pxPerKey,
		leftTick: xToTick(current, screenX) - (screenX - rect.x) / pxPerTick,
		topKey: yToKey(current, screenY) + (screenY - rect.y) / pxPerKey,
	});
}

export const gridCamera = signal<TrackCamera>({ leftTick: 0, topRow: 0, pxPerTick: 14 });

/** Grid canvas extent in CSS pixels; zero until a surface reports one. */
export const gridViewport = signal<Size>({ width: 0, height: 0 });

export function setGridCamera(next: TrackCamera): void {
	gridCamera.value = clampGridCamera(
		next,
		gridViewport.value,
		contentLength(song.value),
		song.value.layers.length,
	);
}

/**
 * Frames the grid on the document: its length across, its first used layer under the ruler.
 *
 * Every load path and the fit command reach the grid through this, and it does nothing before the
 * surface has a size, so the caller may fire it in any order.
 */
export function frameGrid(): void {
	const size = gridViewport.value;
	if (size.width <= 0 || size.height <= 0) return;
	const current = song.value;
	setGridCamera(
		fitGridCamera(size, contentLength(current), usedRowRange(current), current.layers.length),
	);
}

/** Whether this session has already framed the grid, so a remount keeps the view the user chose. */
let gridFramed = false;

/** Records the grid extent the fit measures against, framing the document the first time. */
export function setGridViewport(size: Size): void {
	gridViewport.value = size;
	if (gridFramed || size.width <= 0 || size.height <= 0) return;
	gridFramed = true;
	frameGrid();
}
