/**
 * Background and grid painter for the roll.
 *
 * Called on the offscreen static layer, so it paints only what is a pure function of scroll, zoom,
 * row count, layout and canvas size: the two-tone backdrop, the alternating row bands, the tick and
 * beat lines, the row separators and the mask over muted tracks. Notes, lane blocks and the chrome
 * painted above them are not its concern.
 *
 * The ruler, the navigation strip and the marquee change with playback and dragging, so they are
 * exported beside the grid for the dynamic pass. The strip's minimap is cached per roll inside this
 * module — `Roll` owns only the `_miniMapDirty` flag and no offscreen field.
 */

import { TICKS_PER_BEAT, barAt } from '@/core/music';
import { volumeLevelFromGain } from '@/core/music/gain';
import { instrumentColor } from '@/core/song/palette';
import { hexToRgb, ORIGIN_SHADE, rgbToStr } from './config';
import { marqueeCellsOf, marqueeOf } from './marquee';
import type { Roll } from './roll';

// Opaque canvas chrome colours: the timeline strip, ruler, track panel and minimap are flat surfaces, never translucent overlays.
const TIMELINE_BG = '#1f1f1f';
const RULER_BG = '#1d1d1d';
const RULER_PANEL_BG = '#161616';
const MINIMAP_ACCENT = '#6fa9e6';
const MINIMAP_ACCENT_DIM = '#4772b3';

// ============ Grid geometry ============
/** Pixel metrics one grid frame needs (all derived from the current zoom, panel width and timeline). */
interface GridGeometry {
	w: number;
	h: number;
	/** Width of the left track info column: the grid and the masks start there, the left column is painted by the panel. */
	pw: number;
	cellW: number;
	cellH: number;
	timelineHeight: number;
}

function gridGeometry(roll: Roll): GridGeometry {
	const cfg = roll._cfg;
	return {
		w: roll.displayWidth,
		h: roll.displayHeight,
		pw: roll._currentPanelWidth,
		cellW: cfg.cellW * roll._zoomX(),
		cellH: cfg.cellH * roll._zoomY(),
		timelineHeight: cfg.timelineHeight,
	};
}

// ============ Backdrop / row bands / grid lines ============
/** Paints the backdrop, alternating row bands, tick/beat/bar lines, row separators and mute masks (static layer). */
export function paintGrid(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const geo = gridGeometry(roll);
	paintBackdrop(ctx, geo);
	paintRowBands(roll, ctx, geo);
	paintNewTrackRow(roll, ctx, geo);
	paintTickLines(roll, ctx, geo);
	paintRowSeparators(roll, ctx, geo);
	paintOriginShade(roll, ctx, geo);
	paintMutedOverlays(roll, ctx, geo);
}

/** Dims the lead-in: every column left of tick 0 is outside the song, exactly as on the ruler. */
function paintOriginShade(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const x = roll._tickToScreen(0);
	if (x <= geo.pw) return;
	ctx.fillStyle = ORIGIN_SHADE;
	ctx.fillRect(geo.pw, geo.timelineHeight, Math.min(x, geo.w) - geo.pw, geo.h - geo.timelineHeight);
}

/** Canvas backdrop: one colour for the timeline bar and left track column and another for the edit area. */
function paintBackdrop(ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const { w, h, pw, timelineHeight } = geo;
	// The two colour regions do not overlap: fill the timeline bar and left track column first, then the edit area
	ctx.fillStyle = '#303030';
	ctx.fillRect(0, 0, w, timelineHeight);
	ctx.fillRect(0, timelineHeight, pw, h - timelineHeight);
	ctx.fillStyle = '#2a2a2a';
	ctx.fillRect(pw, timelineHeight, w - pw, h - timelineHeight);
}

/**
 * Alternating row bands (one dark, one light), laid down before the vertical lines as a background.
 *
 * Adjacent rows of the same parity are merged into a run first, then all runs of one parity share a single
 * path and one fill; when a drag reorder offsets or overlaps rows it falls back to per-row painting, keeping
 * the original stacking order.
 */
function paintRowBands(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const { w, h, pw, cellH, timelineHeight } = geo;
	const rowCount = roll._rowCount();
	const openTail = roll.newTrackStart >= 0;
	const rowStart = Math.max(0, Math.floor(roll.scrollY / cellH));
	const visibleEnd = Math.ceil((roll.scrollY + h - timelineHeight) / cellH);
	const rowEnd = openTail ? visibleEnd : Math.min(rowCount - 1, visibleEnd);
	const batch = !(roll._trackAnim && roll._trackAnim.active);
	// parity -> [top, bottom, ...]
	const runs: number[][] = [[], []];
	let runActive = false;
	let runTop = 0;
	let runBottom = 0;
	let runParity = 0;

	const fillRow = (parity: number, top: number, bottom: number): void => {
		// Even rows (0, 2, 4...) are brighter, odd rows darker; the grid opacity is applied
		ctx.fillStyle = parity === 0
			? 'rgba(255, 255, 255, 0.025)'
			: 'rgba(0, 0, 0, 0.10)';
		ctx.fillRect(pw, top, w - pw, bottom - top);
	};
	const flushRun = (): void => {
		if (!runActive) return;
		if (batch) {
			runs[runParity].push(runTop, runBottom);
		} else {
			fillRow(runParity, runTop, runBottom);
		}
		runActive = false;
	};

	for (let row = rowStart; row <= rowEnd; row++) {
		const top = row < rowCount ? roll._rowScreenY(row) : roll._rowY(row);
		if (top + cellH < timelineHeight || top > h) continue;
		const parity = row % 2;
		// A track reorder animation can pull rows apart, so merge only when they truly touch (keeping the stacking order)
		if (runActive && parity === runParity && Math.abs(top - runBottom) < 0.01) {
			runBottom = top + cellH;
			continue;
		}
		flushRun();
		runActive = true;
		runTop = top;
		runBottom = top + cellH;
		runParity = parity;
	}
	flushRun();
	if (!batch) return;

	// One path per parity, at most two fills per frame (instead of a fillRect per row)
	const fillParityRuns = (parity: number, style: string): void => {
		const list = runs[parity];
		if (!list.length) return;
		ctx.fillStyle = style;
		ctx.beginPath();
		for (let i = 0; i < list.length; i += 2) {
			ctx.rect(pw, list[i], w - pw, list[i + 1] - list[i]);
		}
		ctx.fill();
	};
	fillParityRuns(0, 'rgba(255, 255, 255, 0.025)');
	fillParityRuns(1, 'rgba(0, 0, 0, 0.10)');
}

/** Tints the extra new-track row and draws its dashed top edge in Global view. */
function paintNewTrackRow(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	if (roll.newTrackStart < 0) return;
	const row = roll._rowIndexOfTrack(roll.newTrackStart);
	if (row < 0) return;
	const top = roll._rowScreenY(row);
	if (top + geo.cellH < geo.timelineHeight || top > geo.h) return;
	ctx.fillStyle = 'rgba(71,114,179,0.10)';
	ctx.fillRect(geo.pw, top, geo.w - geo.pw, geo.cellH);
	ctx.save();
	ctx.strokeStyle = 'rgba(111,169,230,0.45)';
	ctx.lineWidth = 1;
	ctx.setLineDash([4, 3]);
	ctx.beginPath();
	ctx.moveTo(geo.pw, Math.round(top) + 0.5);
	ctx.lineTo(geo.w, Math.round(top) + 0.5);
	ctx.stroke();
	ctx.restore();
}

/**
 * Vertical lines (along ticks), laid over the track rows; Global view extends them through the open tail.
 *
 * Three weights: bar lines (a 4/4 bar: 4 beats × 4 ticks = 16 ticks) 3px / beat lines (4 ticks) 2px / tick
 * dividers 1px; each of the two lighter levels skips the coarser one so two lines never stack on one x.
 * The lower bound is row count × row height minus the scroll offset; when the rows fill the canvas it
 * naturally becomes the canvas height.
 */
function paintTickLines(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const { w, h, pw, cellW, cellH, timelineHeight } = geo;
	const rowCount = roll._rowCount();
	const openTail = roll.newTrackStart >= 0;
	// Actual on-screen position of the track area (lyric/audio rows included); Global's open tail fills the canvas
	const top = timelineHeight;
	const bottom = openTail ? h : Math.min(h, timelineHeight + rowCount * cellH - roll.scrollY);
	if (!(bottom > top) || (!openTail && !(rowCount > 0))) return;

	const tickStart = Math.floor(roll.scrollX / cellW);
	const tickEnd = Math.ceil((roll.scrollX + w - pw) / cellW);
	const strokeTicks = (mod: number, lineWidth: number, alpha: number, halfPixel: boolean, skip?: number): void => {
		ctx.lineWidth = lineWidth;
		ctx.strokeStyle = 'rgba(255, 255, 255, ' + alpha + ')';
		ctx.beginPath();
		for (let tick = tickStart; tick <= tickEnd; tick++) {
			if (tick % mod !== 0) continue;
			if (skip !== undefined && tick % skip === 0) continue;
			const x = halfPixel
				? Math.round(roll._tickToScreen(tick)) + 0.5
				: Math.round(roll._tickToScreen(tick));
			if (x < pw || x > w) continue;
			ctx.moveTo(x, top);
			ctx.lineTo(x, bottom);
		}
		ctx.stroke();
	};
	// Collapse: when zooming out, a thin level is dropped wholesale and the coarser level takes over, then it
	// fades back in once there is room. Blender's 3D grid also picks levels by pixel spacing, so one screen
	// density never shows more than one or two levels; 2rem = 32px is the smallest readable spacing, and below
	// that the fine lines vanish entirely instead of getting denser.
	const minSpacing = 32;
	const fade = (step: number): number => Math.min(1, (step * cellW - minSpacing) / minSpacing);
	const timebase = roll.timebase;
	if (!timebase) return;
	const bar = timebase.ticksPerBar;
	let barStep = bar;
	while (barStep * cellW < minSpacing && barStep < 4096) barStep *= 4;
	const levels = [
		{ step: Math.max(1, Math.round(barStep / bar)), lineWidth: 1, alpha: 0.05 },
		{ step: Math.max(1, Math.round(barStep / TICKS_PER_BEAT)), lineWidth: 2, alpha: 0.10 },
		{ step: barStep, lineWidth: 3, alpha: 0.16 },
	];
	for (let i = levels.length - 1; i >= 0; i--) {
		const level = levels[i];
		if (level.step * cellW < minSpacing) continue;
		const coarser = levels[i + 1];
		strokeTicks(level.step, level.lineWidth, level.alpha * fade(level.step), i === 0, coarser ? coarser.step : undefined);
	}
}

/** Horizontal lines (per row): a bright line every 12 rows (an octave) and a faint one on the others; follows the reorder offsets. */
function paintRowSeparators(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const { w, h, pw, cellH, timelineHeight } = geo;
	const rowCount = roll._rowCount();
	const openTail = roll.newTrackStart >= 0;
	const rowStart = Math.max(0, Math.floor(roll.scrollY / cellH));
	const visibleEnd = Math.ceil((roll.scrollY + h - timelineHeight) / cellH);
	const rowEnd = openTail ? visibleEnd : Math.min(rowCount - 1, visibleEnd);
	const rowY = (row: number): number => (row < rowCount ? roll._rowScreenY(row) : roll._rowY(row));

	// Collapse: as the row height shrinks, drop the faint per-row lines first and then the octave lines, so a zoomed-out view does not blur into grey
	const octaveFade = Math.min(1, (12 * cellH - 2) / 6);
	const rowFade = Math.min(1, (cellH - 4) / 6);

	if (octaveFade > 0) {
		ctx.lineWidth = 1;
		ctx.strokeStyle = 'rgba(255,255,255,' + (0.1 * octaveFade) + ')';
		ctx.beginPath();
		for (let row = rowStart; row <= rowEnd; row++) {
			if (row % 12 !== 0) continue;
			const y = rowY(row);
			if (y < timelineHeight || y > h) continue;
			ctx.moveTo(pw, y);
			ctx.lineTo(w, y);
		}
		ctx.stroke();
	}

	if (rowFade > 0) {
		ctx.lineWidth = 0.5;
		ctx.strokeStyle = 'rgba(255, 255, 255, ' + (0.03 * rowFade) + ')';
		ctx.beginPath();
		for (let row = rowStart; row <= rowEnd; row++) {
			if (row % 12 === 0) continue;
			const y = rowY(row);
			if (y < timelineHeight || y > h) continue;
			ctx.moveTo(pw, y);
			ctx.lineTo(w, y);
		}
		ctx.stroke();
	}
}

/** Muted/soloed tracks get a translucent black mask; while any track is soloed, every non-soloed track is treated as muted. */
function paintMutedOverlays(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const { w, h, pw, cellH, timelineHeight } = geo;
	const rowStart = Math.floor(roll.scrollY / cellH);
	const rowEnd = Math.ceil((roll.scrollY + h - timelineHeight) / cellH);

	let hasSolo = false;
	for (let layer = 0; layer < roll.trackCount; layer++) {
		if (roll.getTrackInfo(layer).solo) {
			hasSolo = true;
			break;
		}
	}

	for (let layer = Math.max(0, rowStart); layer <= Math.min(roll.trackCount - 1, rowEnd); layer++) {
		const info = roll.getTrackInfo(layer);
		const shouldMute = hasSolo ? !info.solo : info.muted;
		if (!shouldMute) continue;
		const y = roll._layerToScreen(layer);
		if (y + cellH < timelineHeight || y > h) continue;
		ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
		ctx.fillRect(pw, y, w - pw, cellH);
	}
}

// ============ Time ruler ============
/** Time ruler: ruler backdrop, its divider from the progress bar, the backdrop above the left track area, three tick levels and the tick numbers. */
export function paintTimeline(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const w = roll.displayWidth;
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	const rb = roll._rulerRect();
	const rulerTop = rb.top;
	const rulerBottom = rb.bottom;
	// Divider between the timeline bar and the edit area (at the bar's bottom edge in top layout, its top edge in bottom layout)
	const th = cfg.timelineHeight;

	// Backdrop (ruler region)
	ctx.fillStyle = RULER_BG;
	ctx.fillRect(0, rulerTop, w, Math.max(1, rb.height));

	// Divider between the ruler and the progress bar
	ctx.strokeStyle = '#343434';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(0, th - 0.5);
	ctx.lineTo(w, th - 0.5);
	ctx.stroke();

	// Above the left track area (down to the ruler's bottom edge; lyric rows paint their own left labels)
	ctx.fillStyle = RULER_PANEL_BG;
	ctx.fillRect(0, rulerTop, pw, Math.max(1, rb.height));

	paintRulerTicks(roll, ctx, rulerTop, rulerBottom, cfg.cellW * roll._zoomX());
	const originX = roll._tickToScreen(0);
	if (originX > pw) {
		ctx.fillStyle = ORIGIN_SHADE;
		ctx.fillRect(pw, rulerTop, Math.min(originX, w) - pw, Math.max(1, rb.height));
	}
}

/**
 * Ruler ticks and tick numbers: thinned out adaptively by pixel density, so at the smallest sizes not every
 * tick is drawn.
 *
 * The three levels mirror a ruler: major ticks (with numbers) / mid ticks (medium lines) / minor ticks
 * (short lines); one level shares a single path, avoiding a beginPath/stroke per tick.
 */
function paintRulerTicks(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	rulerTop: number,
	rulerBottom: number,
	cellW: number,
): void {
	const w = roll.displayWidth;
	const pw = roll._currentPanelWidth;
	const tickStart = Math.floor(roll.scrollX / cellW);
	const tickEnd = Math.ceil((roll.scrollX + w - pw) / cellW);

	// Labels count bars, never raw ticks: a bar is as wide as the document's time signature says.
	const timebase = roll.timebase;
	if (!timebase) return;
	const bar = timebase.ticksPerBar;
	const barPx = bar * cellW;
	let labelEvery = 1;
	while (barPx * labelEvery < 80 && labelEvery < 256) labelEvery *= 2;
	const majorStep = bar * labelEvery;
	// Unlabelled bars keep their own medium ticks; while every bar carries a label, beats do.
	const midStep = labelEvery > 1 ? bar : Math.max(1, Math.min(TICKS_PER_BEAT, bar));
	// Minor ticks: a quarter of the mid step, but at least 6px apart in pixels
	let minorStep = Math.max(1, Math.floor(midStep / 4));
	while (minorStep > 1 && minorStep * cellW < 6) minorStep = Math.max(1, Math.floor(minorStep / 2));

	// Minor ticks (shortest lines, faintest)
	ctx.strokeStyle = 'rgba(255,255,255,0.07)';
	ctx.lineWidth = 0.5;
	ctx.beginPath();
	for (let t = Math.ceil(tickStart / minorStep) * minorStep; t <= tickEnd; t += minorStep) {
		if (t % midStep === 0) continue;
		const x = roll._tickToScreen(t);
		if (x < pw || x > w) continue;
		ctx.moveTo(x, rulerBottom - 6);
		ctx.lineTo(x, rulerBottom - 3);
	}
	ctx.stroke();

	// Mid ticks (medium lines, medium brightness)
	ctx.strokeStyle = 'rgba(255,255,255,0.16)';
	ctx.lineWidth = 0.75;
	ctx.beginPath();
	for (let t = Math.ceil(tickStart / midStep) * midStep; t <= tickEnd; t += midStep) {
		if (t % majorStep === 0) continue;
		const x = roll._tickToScreen(t);
		if (x < pw || x > w) continue;
		ctx.moveTo(x, rulerBottom - 9);
		ctx.lineTo(x, rulerBottom - 3);
	}
	ctx.stroke();

	// Major ticks + labels (longest lines, brightest)
	ctx.font = 'bold 9px "Segoe UI", sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'top';
	ctx.fillStyle = '#b3b3b3';
	for (let tk = Math.floor(tickStart / majorStep) * majorStep; tk <= tickEnd; tk += majorStep) {
		const x = roll._tickToScreen(tk);
		if (x < pw || x > w) continue;
		ctx.strokeStyle = 'rgba(255,255,255,0.28)';
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.moveTo(x, rulerTop);
		ctx.lineTo(x, rulerBottom - 3);
		ctx.stroke();
		ctx.fillText(String(barAt(timebase, tk)), x, rulerTop + 2);
	}
}

// ============ Top navigator (pages / scrolls the view) ============
/** Navigator: backdrop, note minimap, region band, scroll thumb, decorative ticks and the playhead mark. */
export function paintProgressBar(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const w = roll.displayWidth;
	const cfg = roll._cfg;
	const pb = roll._progressBarRect();
	if (!(pb.height > 0)) return;
	const barY = pb.top;
	const barHeight = pb.height;

	// Opaque bar backdrop: the minimap strip is a flat surface, never an alpha overlay.
	ctx.fillStyle = TIMELINE_BG;
	ctx.fillRect(0, barY, w, barHeight);

	// Note minimap (the timeline preview): besides the explicit dirty flag, a change of total length or canvas
	// size must rebuild it too, so opening a project cannot draw it with the previous range
	const mapW = Math.floor(w);
	const mapH = Math.floor(cfg.progressBarHeight);
	const map = progressMiniMap(roll, mapW, mapH);
	if (map) ctx.drawImage(map, 0, barY, w, barHeight);

	// Region: an opaque outline, leaving the minimap notes underneath fully visible.
	if (roll.regionStart >= 0 && roll.regionEnd > roll.regionStart && roll.totalTicks > 0) {
		const rx0 = Math.round(roll._progressTickToX(roll.regionStart)) + 0.5;
		const rx1 = Math.round(roll._progressTickToX(roll.regionEnd)) + 0.5;
		ctx.save();
		ctx.strokeStyle = MINIMAP_ACCENT_DIM;
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(rx0, barY);
		ctx.lineTo(rx0, barY + barHeight);
		ctx.moveTo(rx1, barY);
		ctx.lineTo(rx1, barY + barHeight);
		ctx.moveTo(rx0, barY + 0.5);
		ctx.lineTo(rx1, barY + 0.5);
		ctx.moveTo(rx0, barY + barHeight - 0.5);
		ctx.lineTo(rx1, barY + barHeight - 0.5);
		ctx.stroke();
		ctx.restore();
	}

	// Viewport band: projected with the same tick→x law the minimap and the playhead use, so the
	// band covers exactly the notes on screen instead of following a separate scroll ratio.
	const startTick = documentStart(roll);
	const cellW = cfg.cellW * roll._zoomX();
	const visibleTicks = Math.max(1, w - roll._editOriginX()) / cellW;
	const leftTick = (roll.scrollX - roll._editOriginX()) / cellW;
	const leftX = roll._progressTickToX(leftTick);
	const rightX = roll._progressTickToX(leftTick + visibleTicks);
	const thumbW = Math.max(30, Math.min(w, rightX - leftX));
	const thumbX = Math.max(0, Math.min(w - thumbW, leftX));

	// Viewport outline: an opaque frame instead of a translucent fill, so the minimap notes stay readable.
	ctx.strokeStyle = MINIMAP_ACCENT_DIM;
	ctx.lineWidth = 1;
	ctx.strokeRect(thumbX + 0.5, barY + 0.5, Math.max(1, thumbW - 1), Math.max(1, barHeight - 1));
	// Bright top edge marks the viewport band's anchor.
	ctx.fillStyle = MINIMAP_ACCENT;
	ctx.fillRect(thumbX, barY, thumbW, 2);

	// Decorative ticks (mirrored to the top edge in bottom mode)
	ctx.strokeStyle = '#2b2b2b';
	ctx.lineWidth = 0.5;
	const tickStep = Math.max(1, Math.floor((roll.totalTicks - startTick) / 16));
	if (roll.totalTicks > startTick) {
		for (let t = startTick; t <= roll.totalTicks; t += tickStep) {
			const x = roll._progressTickToX(t);
			ctx.beginPath();
			ctx.moveTo(x, barY + barHeight - 4);
			ctx.lineTo(x, barY + barHeight);
			ctx.stroke();
		}
	}

	// Playhead mark (a thin red line, display only, not draggable)
	paintProgressPlayheadMark(roll, ctx, roll._getDisplayTick(), roll.totalTicks);
}

/** Repaints only the progress bar region of the timeline bar (light enough for the high-frequency playback loop). */
export function paintProgressBarOnly(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const pb = roll._progressBarRect();
	// Refill the opaque timeline backdrop before repainting the bar, without clearing the whole layer
	ctx.fillStyle = TIMELINE_BG;
	ctx.fillRect(0, pb.top, roll.displayWidth, pb.height);
	paintProgressBar(roll, ctx);
}

/** Playhead mark on the progress bar (a thin red line, display only). */
export function paintProgressPlayheadMark(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	tick: number,
	totalTicks: number,
): void {
	if (!(totalTicks > 0) || !Number.isFinite(tick)) return;
	const pb = roll._progressBarRect();
	const x = roll._progressTickToX(tick);
	ctx.fillStyle = MINIMAP_ACCENT_DIM;
	ctx.fillRect(x - 1, pb.top + 2, 2, Math.max(1, pb.height - 4));
}

// ============ Timeline note minimap ============
/** Offscreen minimap cache; `Roll` has no field for it, so it is kept per roll in this module. */
interface MiniMapCache {
	canvas: HTMLCanvasElement;
	/** Song floor, length and canvas size the cache was built from; any change rebuilds it. */
	start: number;
	ticks: number;
	width: number;
	height: number;
}

const miniMaps = new WeakMap<Roll, MiniMapCache>();

/** Returns the current minimap, rebuilding it when the cache is stale. */
function progressMiniMap(roll: Roll, w: number, h: number): HTMLCanvasElement | null {
	const cache = miniMaps.get(roll);
	const fresh = !!cache && !roll._miniMapDirty && cache.start === documentStart(roll)
		&& cache.ticks === roll.totalTicks && cache.width === w && cache.height === h;
	if (fresh) return cache.canvas;
	const rebuilt = rebuildMiniMap(roll, w, h);
	return rebuilt ? rebuilt.canvas : null;
}

/** Mixes two colours into one opaque RGB value so volume never depends on canvas transparency. */
function blendOpaque(foreground: string, background: string, amount: number): string {
	const fg = hexToRgb(foreground);
	const bg = hexToRgb(background);
	return rgbToStr(
		bg.r + (fg.r - bg.r) * amount,
		bg.g + (fg.g - bg.g) * amount,
		bg.b + (fg.b - bg.b) * amount,
	);
}

/**
 * Rebuilds the minimap: colour = instrument, brightness = note-volume level, laid out horizontally by tick.
 *
 * Vertically it follows track position (layer 0 at the top); when the size is unusable it stays dirty
 * and is rebuilt once the layout is ready.
 */
function rebuildMiniMap(roll: Roll, w: number, h: number): MiniMapCache | null {
	if (!(w > 0) || !(h > 0)) {
		miniMaps.delete(roll);
		return null;
	}
	let cache = miniMaps.get(roll);
	if (!cache) {
		cache = { canvas: document.createElement('canvas'), start: Number.NaN, ticks: -1, width: -1, height: -1 };
		miniMaps.set(roll, cache);
	}
	const canvas = cache.canvas;
	if (canvas.width !== w || canvas.height !== h) {
		canvas.width = w;
		canvas.height = h;
	}
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	// Opaque minimap surface: notes are solid colours blended toward the strip colour for volume, never alpha fills.
	ctx.fillStyle = TIMELINE_BG;
	ctx.fillRect(0, 0, w, h);
	// Record the range/size this build used; any later change triggers a rebuild
	cache.start = documentStart(roll);
	cache.ticks = roll.totalTicks;
	cache.width = w;
	cache.height = h;
	const notes = roll.notes;
	const totalTicks = roll.totalTicks;
	if (!notes || !notes.length || !(totalTicks > 0)) {
		roll._miniMapDirty = false;
		return cache;
	}

	let minLayer = Infinity;
	let maxLayer = -Infinity;
	for (const note of notes) {
		const layer = Number.isFinite(note.layer) ? note.layer : 0;
		if (layer < minLayer) minLayer = layer;
		if (layer > maxLayer) maxLayer = layer;
	}
	if (!Number.isFinite(minLayer)) {
		minLayer = 0;
		maxLayer = 0;
	}
	const padTop = 2;
	const availH = Math.max(1, h - padTop - 2);
	const blockH = Math.max(1, Math.min(4, availH * 0.08));
	const tickSpan = Math.max(1, totalTicks - documentStart(roll));
	const pxPerTick = w / tickSpan;
	const spanLayer = Math.max(1, maxLayer - minLayer);

	for (const note of notes) {
		if (!Number.isFinite(note.tick)) continue;
		const x = roll._progressTickToX(note.tick) * (w / Math.max(1, roll.displayWidth));
		const layer = Number.isFinite(note.layer) ? note.layer : 0;
		const frac = (layer - minLayer) / spanLayer;
		const y = padTop + frac * (availH - blockH);
		const volumeLevel = volumeLevelFromGain(Number.isFinite(note.gain) ? note.gain : 1);
		const strength = 0.2 + 0.8 * volumeLevel;
		ctx.fillStyle = blendOpaque(instrumentColor(note.instrument), TIMELINE_BG, strength);
		ctx.fillRect(x, y, Math.max(1, pxPerTick * 0.9), blockH);
	}
	roll._miniMapDirty = false;
	return cache;
}

// ============ Marquee rect ============
/**
 * Paints the active marquee over the notes, from its grid coordinates to screen space so scrolling
 * cannot make it drift.
 *
 * `_isSelecting` gates the paint and a click that never leaves its first cell is skipped, so a click
 * on empty space does not flash a one-cell box. The rect belongs to the dynamic pass, never the
 * cached grid layer.
 */
export function paintSelectionRect(roll: Roll, ctx: CanvasRenderingContext2D): void {
	if (!roll._isSelecting) return;
	const rect = marqueeOf(roll);
	if (!rect) return;
	const cells = marqueeCellsOf(rect);
	if (cells.firstTick === cells.lastTick && cells.firstRow === cells.lastRow) return;
	const cellH = roll._cfg.cellH * roll._zoomY();
	const sx = roll._tickToScreen(cells.firstTick);
	const sy = roll._layerToScreen(cells.firstRow);
	const sw = roll._tickToScreen(cells.lastTick + 1) - sx;
	const sh = roll._layerToScreen(cells.lastRow) + cellH - sy;
	if (sw <= 2 && sh <= 2) return;
	ctx.fillStyle = roll._cfg.selectionColor;
	ctx.fillRect(sx, sy, sw, sh);
	ctx.strokeStyle = roll._cfg.selectionBorder;
	ctx.lineWidth = 1.5;
	ctx.strokeRect(sx, sy, sw, sh);
}

// ============ Small helpers ============
/** First tick the navigator and the minimap span: the document's floor, which may sit left of zero. */
function documentStart(roll: Roll): number {
	return Number.isFinite(roll.startTick) ? Math.min(0, roll.startTick) : 0;
}

