/**
 * Public entry of the NBS grid engine.
 *
 * The app layer creates one surface per canvas, feeds it getters and intent callbacks, and asks it
 * to repaint whenever its own signals change; nothing below this file is part of that contract.
 *
 * Everything here is browser-side and Preact-free, so the surface can be driven by any caller that
 * can supply the state it reads. The camera, the painter and the hit-tester are this engine's own
 * and share nothing mutable with the piano roll.
 */

export { createTrackSurface, type TrackSurface, type TrackSurfaceOptions } from './surface';
export {
	TRACK_LAYOUT,
	TRACK_LIMITS,
	clampCamera,
	contentBottom,
	fitCamera,
	tickToX,
	xToTick,
	rowToY,
	yToRow,
	visibleRows,
	visibleTicks,
	type TrackCamera,
} from './camera';
export { paint, ticksPerBar, type TrackColors, type TrackPaintFrame } from './painter';
export { usedRowRange, type TrackHit, type TrackIndex } from './hit';
export type { TrackIntents, TrackPreview, TrackTool } from './gestures';
