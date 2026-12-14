/**
 * The one mounted canvas surface: the handle the app moves a camera it does not own.
 *
 * The engine surface keeps its own scroll, scale and measured size, so nothing here stores a camera,
 * a window or an extent. A command, a fit and a reveal ask for the mounted surface and call it, which
 * is why no second camera can drift from what the canvas draws.
 *
 * The mount publishes its surface through `attachCanvasSurface` and releases it on dispose; while no
 * editor page is up the handle is absent and every move is a no-op instead of an error.
 */

import type { RollWindow, RollWindowTarget, SurfaceSize } from '@/engine/roll/surface';

/** The camera verbs the app asks of a mounted canvas; the engine surface implements them. */
export interface CanvasSurface {
	/** Measured CSS extent, so a caller has a size even before the first layout. */
	size(): SurfaceSize;
	/** The window the canvas draws now. */
	getWindow(): RollWindow;
	/** Scrolls that window, clamped by the surface's own limits. */
	setWindow(next: RollWindowTarget): void;
	/** Moves the scale one breakpoint in or out around the drawing area centre. */
	zoomStep(direction: 1 | -1): void;
	/** Frames the document in the drawing area. */
	fitContent(): void;
	/** Returns to the home view: default scale, document floor, first row. */
	resetView(): void;
}

/** The surface mounted right now, or `null` while no editor page is up. */
let mounted: CanvasSurface | null = null;

/** Publishes a mounted surface; the returned disposer releases it when the mount ends. */
export function attachCanvasSurface(surface: CanvasSurface): () => void {
	mounted = surface;
	return () => {
		if (mounted === surface) mounted = null;
	};
}

/** The surface the app may move, or `null` when the editor page is not mounted. */
export function canvasSurface(): CanvasSurface | null {
	return mounted;
}

/** Steps the mounted canvas one zoom breakpoint; the surface holds the ladder and its limits. */
export function zoomCanvasStep(direction: 1 | -1): void {
	mounted?.zoomStep(direction);
}

/** Returns the mounted canvas to the readable home view rather than a zoom-to-fit. */
export function resetCanvasView(): void {
	mounted?.resetView();
}

/** Frames the whole document in the mounted canvas, at the smallest scale still worth reading. */
export function fitCanvas(): void {
	mounted?.fitContent();
}
