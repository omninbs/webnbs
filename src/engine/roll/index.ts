/**
 * Public entry of the roll engine.
 *
 * The app layer creates one surface per canvas, feeds it getters and intent callbacks, and asks it
 * to repaint whenever its own signals change; the camera geometry it also needs — origin, limits,
 * clamp and fit — is pure and exported beside it, so no caller re-derives a mapping.
 *
 * Everything here is browser-side and Preact-free, so the surface can be driven by any caller that
 * can supply the state it reads.
 */

export { createRollSurface, type RollSurface, type RollSurfaceOptions } from './surface';
export {
	paint,
	ticksPerBar,
	type CanvasColors,
	type LoopRange,
	type PaintFrame,
	type PaintPreview,
} from './painter';
export {
	ROLL_LAYOUT,
	CAMERA_LIMITS,
	clampCamera,
	clampScale,
	contentRect,
	fitCamera,
	tickToX,
	xToTick,
	keyToY,
	yToKey,
	type Camera,
	type ContentBounds,
	type KeyRange,
	type Rect,
	type Size,
	type TickRange,
} from './camera';
export type { RollIntents } from './gestures';
