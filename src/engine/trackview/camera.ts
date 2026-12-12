/**
 * Camera and layout maths for the NBS grid: the one mapping between ticks, rows and pixels.
 *
 * Rows are layers and columns are ticks, so a cell addresses a slot rather than a pitch; a row is a
 * fixed band of `theme.css` height whatever the song holds, while time scales freely. The ruler and
 * the row gutter are part of the mapping instead of chrome painted over the grid, so the painter,
 * the hit-tester and the gesture machine all agree where a tick and a layer begin.
 *
 * Coordinates are CSS pixels and floats in document units. Clamping and fitting are offered here so
 * no caller has to invent a bound; the surface remains the only writer of the camera.
 */

/**
 * Fixed chrome the content starts after, mirroring `--gutter-w`, `--ruler-h` and `--row-h`.
 *
 * The gutter names a row and the ruler dates a tick, so neither is part of the content; the row
 * height is a constant because a layer is one line of text tall and never scales.
 */
export const TRACK_LAYOUT = { gutterWidth: 168, rulerHeight: 24, rowHeight: 24 } as const;

/** How far time may be scaled; the surface clamps every write against these. */
export const TRACK_LIMITS = { minPxPerTick: 1.5, maxPxPerTick: 60 } as const;

/** The slice of the grid on screen and its scale. */
export interface TrackCamera {
	/** Tick at the left edge of the content, just right of the gutter. */
	leftTick: number;
	/** Layer row at the top edge of the content; rows increase downwards. */
	topRow: number;
	pxPerTick: number;
}

/** Canvas extent in CSS pixels. */
export interface Size {
	width: number;
	height: number;
}

/** Inclusive tick span. */
export interface TickRange {
	first: number;
	last: number;
}

/** Inclusive row span; rows increase downwards, so `first` sits above `last`. */
export interface RowRange {
	first: number;
	last: number;
}

/** Rows of padding a fit leaves above the used layers, at least one so the grid never hugs. */
const FIT_ROW_PADDING = 1;

function clamp(value: number, low: number, high: number): number {
	return Math.min(high, Math.max(low, value));
}

/** Width of the content area, which excludes the gutter painted over the left edge. */
export function gridWidth(size: Size): number {
	return Math.max(0, size.width - TRACK_LAYOUT.gutterWidth);
}

/** Height in which rows can appear, which excludes the ruler always painted across the top. */
export function gridHeight(size: Size): number {
	return Math.max(0, size.height - TRACK_LAYOUT.rulerHeight);
}

/** Whole rows the content area can hold, at least one so a tiny canvas still addresses a row. */
export function rowsOnScreen(size: Size): number {
	return Math.max(1, Math.floor(gridHeight(size) / TRACK_LAYOUT.rowHeight));
}

export function tickToX(camera: TrackCamera, tick: number): number {
	return TRACK_LAYOUT.gutterWidth + (tick - camera.leftTick) * camera.pxPerTick;
}

export function xToTick(camera: TrackCamera, x: number): number {
	return camera.leftTick + (x - TRACK_LAYOUT.gutterWidth) / camera.pxPerTick;
}

/** Whole tick under a screen x; the fractional cell the pointer is in belongs to it. */
export function tickAtX(camera: TrackCamera, x: number): number {
	return Math.max(0, Math.floor(xToTick(camera, x)));
}

/** Top edge of a row in screen space, measured below the ruler. */
export function rowToY(camera: TrackCamera, row: number): number {
	return TRACK_LAYOUT.rulerHeight + (row - camera.topRow) * TRACK_LAYOUT.rowHeight;
}

export function yToRow(camera: TrackCamera, y: number): number {
	return camera.topRow + (y - TRACK_LAYOUT.rulerHeight) / TRACK_LAYOUT.rowHeight;
}

/** The row whose band covers a screen y, whether or not the document has such a layer. */
export function rowAtY(camera: TrackCamera, y: number): number {
	return Math.floor(yToRow(camera, y));
}

/** Whether a screen y falls in the ruler band, which no row may be addressed through. */
export function inRuler(y: number): boolean {
	return y < TRACK_LAYOUT.rulerHeight;
}

/**
 * Screen y where the layer rows stop, so nothing of the grid is painted in the inert space a song
 * shorter than the canvas leaves below its last layer.
 */
export function contentBottom(camera: TrackCamera, size: Size, rowCount: number): number {
	const rows = Math.max(0, rowCount - camera.topRow);
	return Math.min(size.height, TRACK_LAYOUT.rulerHeight + rows * TRACK_LAYOUT.rowHeight);
}

/** Ticks overlapping the canvas, one tick of margin so a half-visible cell still paints. */
export function visibleTicks(camera: TrackCamera, size: Size): TickRange {
	return {
		first: Math.max(0, tickAtX(camera, TRACK_LAYOUT.gutterWidth) - 1),
		last: Math.ceil(xToTick(camera, size.width)) + 1,
	};
}

/** Rows overlapping the canvas, clamped to the layers the song has. */
export function visibleRows(camera: TrackCamera, size: Size, rowCount: number): RowRange {
	return {
		first: Math.max(0, rowAtY(camera, TRACK_LAYOUT.rulerHeight) - 1),
		last: Math.min(Math.max(0, rowCount - 1), Math.ceil(yToRow(camera, size.height)) + 1),
	};
}

/**
 * Keeps a camera inside the document: no scrolling before tick zero, past the last tick, or past
 * the last layer, and no scale outside the limits. A view wider or taller than the document pins to
 * its start rather than leaving a gap.
 */
export function clampCamera(
	camera: TrackCamera,
	size: Size,
	contentTicks: number,
	rowCount: number,
): TrackCamera {
	const pxPerTick = clamp(camera.pxPerTick, TRACK_LIMITS.minPxPerTick, TRACK_LIMITS.maxPxPerTick);
	const lastLeftTick = Math.max(0, contentTicks - gridWidth(size) / pxPerTick);
	const lastTopRow = Math.max(0, rowCount - rowsOnScreen(size));
	return {
		pxPerTick,
		leftTick: clamp(camera.leftTick, 0, lastLeftTick),
		topRow: clamp(camera.topRow, 0, lastTopRow),
	};
}

/**
 * Frames the song: the content length across the width and the topmost used layer under the ruler.
 *
 * Rows are a fixed height, so a vertical fit only scrolls: a song with fewer layers than the canvas
 * holds simply starts at its first layer. The result is already clamped, so a caller may hand it
 * straight to the camera writer.
 */
export function fitCamera(
	size: Size,
	contentTicks: number,
	used: RowRange | null,
	rowCount: number,
): TrackCamera {
	return clampCamera(
		{
			leftTick: 0,
			topRow: used ? Math.max(0, used.first - FIT_ROW_PADDING) : 0,
			pxPerTick: gridWidth(size) / Math.max(1, contentTicks),
		},
		size,
		contentTicks,
		rowCount,
	);
}

/**
 * Scales time around a fixed screen point, so the tick under the pointer stays under it.
 *
 * The anchor is measured in document units before the scale changes, which is what keeps the same
 * tick under the cursor whatever the zoom step is; the rows keep their fixed height, so the
 * vertical scroll is untouched.
 */
export function zoomCameraAt(
	camera: TrackCamera,
	size: Size,
	x: number,
	factor: number,
	contentTicks: number,
	rowCount: number,
): TrackCamera {
	const tickUnder = xToTick(camera, x);
	const pxPerTick = clamp(
		camera.pxPerTick * factor,
		TRACK_LIMITS.minPxPerTick,
		TRACK_LIMITS.maxPxPerTick,
	);
	return clampCamera(
		{
			pxPerTick,
			topRow: camera.topRow,
			leftTick: tickUnder - (x - TRACK_LAYOUT.gutterWidth) / pxPerTick,
		},
		size,
		contentTicks,
		rowCount,
	);
}
