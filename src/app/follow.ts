/**
 * Framing the canvas on a document, and revealing a position a command moved to.
 *
 * The mounted surface owns its camera, so this module only decides when something other than the
 * pointer moves it: a document that arrives is framed once, and a seek that lands outside the window
 * brings the playhead into the middle of it. Both go through the surface handle and neither keeps a
 * window of its own, so a fit is never measured against an extent the canvas is not drawing in.
 *
 * Following during playback is the surface's own frame hook: it reads the transport tick and the
 * follow switch the mount pushed into it, so there is no second follower here to fight the pointer.
 */

import { position } from './store/transport';
import { canvasSurface, resetCanvasView } from './surface';

/** Share of the window a revealed position sits from the left edge; the middle reads as "here". */
const REVEAL_SHARE = 0.5;

/**
 * Homes the mounted canvas on the document: readable scale, the first tick, the first row.
 *
 * A fresh document, a load and a fit all land here, because shrinking a long song until it fits would
 * draw a layer row a few pixels tall. The user zooms out on purpose; opening never guesses.
 */
export function frameSong(): void {
	resetCanvasView();
}

/** Brings the transport position into view when a command moved it outside the window. */
export function revealPlayhead(): void {
	const surface = canvasSurface();
	if (!surface) return;
	const window = surface.getWindow();
	if (!(window.ticks > 0)) return;
	const tick = position.value;
	if (tick >= window.leftTick && tick < window.leftTick + window.ticks) return;
	surface.setWindow({ leftTick: tick - window.ticks * REVEAL_SHARE });
}
