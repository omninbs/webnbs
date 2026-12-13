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
import { instrumentColor } from '@/core/song/palette';
import { ORIGIN_SHADE } from './config';
import type { Roll } from './roll';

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
	/** Grid opacity (0-1, 1 = fully transparent); the legacy gridAlpha = 1 - gridOpacity. */
	gridAlpha: number;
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
		gridAlpha: 1 - roll.gridOpacity,
	};
}

// ============ Backdrop / row bands / grid lines ============
/** Paints the backdrop, alternating row bands, tick/beat/bar lines, row separators and mute masks (static layer). */
export function paintGrid(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const geo = gridGeometry(roll);
	paintBackdrop(ctx, geo);
	paintRowBands(roll, ctx, geo);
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
	const { w, h, pw, cellH, timelineHeight, gridAlpha } = geo;
	const rowCount = roll._rowCount();
	const rowStart = Math.max(0, Math.floor(roll.scrollY / cellH));
	const rowEnd = Math.min(rowCount - 1, Math.ceil((roll.scrollY + h - timelineHeight) / cellH));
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
			? 'rgba(255, 255, 255, ' + (0.025 * gridAlpha) + ')'
			: 'rgba(0, 0, 0, ' + (0.10 * gridAlpha) + ')';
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
		const top = roll._rowScreenY(row);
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
	fillParityRuns(0, 'rgba(255, 255, 255, ' + (0.025 * gridAlpha) + ')');
	fillParityRuns(1, 'rgba(0, 0, 0, ' + (0.10 * gridAlpha) + ')');
}

/**
 * Vertical lines (along ticks), laid only over the track rows, with nothing below the last track row.
 *
 * Three weights: bar lines (a 4/4 bar: 4 beats × 4 ticks = 16 ticks) 3px / beat lines (4 ticks) 2px / tick
 * dividers 1px; each of the two lighter levels skips the coarser one so two lines never stack on one x.
 * The lower bound is row count × row height minus the scroll offset, the same formula as `trackAreaBottom`
 * in the legacy `_drawGrid`; when the rows fill the canvas it naturally becomes the canvas height.
 */
function paintTickLines(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const { w, h, pw, cellW, cellH, timelineHeight, gridAlpha } = geo;
	const rowCount = roll._rowCount();
	// Actual on-screen position of the track area (lyric/audio rows included)
	const top = timelineHeight;
	const bottom = Math.min(h, timelineHeight + rowCount * cellH - roll.scrollY);
	if (!(rowCount > 0) || !(bottom > top)) return;

	const tickStart = Math.floor(roll.scrollX / cellW);
	const tickEnd = Math.ceil((roll.scrollX + w - pw) / cellW);
	const strokeTicks = (mod: number, lineWidth: number, alpha: number, halfPixel: boolean, skip?: number): void => {
		ctx.lineWidth = lineWidth;
		ctx.strokeStyle = 'rgba(255, 255, 255, ' + (alpha * gridAlpha) + ')';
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
	const { w, h, pw, cellH, timelineHeight, gridAlpha } = geo;
	const rowStart = Math.max(0, Math.floor(roll.scrollY / cellH));
	const rowEnd = Math.min(roll._rowCount() - 1, Math.ceil((roll.scrollY + h - timelineHeight) / cellH));

	// Collapse: as the row height shrinks, drop the faint per-row lines first and then the octave lines, so a zoomed-out view does not blur into grey
	const octaveFade = Math.min(1, (12 * cellH - 2) / 6);
	const rowFade = Math.min(1, (cellH - 4) / 6);

	if (octaveFade > 0) {
		ctx.lineWidth = 1;
		ctx.strokeStyle = 'rgba(255,255,255,' + (0.1 * gridAlpha * octaveFade) + ')';
		ctx.beginPath();
		for (let row = rowStart; row <= rowEnd; row++) {
			if (row % 12 !== 0) continue;
			const y = roll._rowScreenY(row);
			if (y < timelineHeight || y > h) continue;
			ctx.moveTo(pw, y);
			ctx.lineTo(w, y);
		}
		ctx.stroke();
	}

	if (rowFade > 0) {
		ctx.lineWidth = 0.5;
		ctx.strokeStyle = 'rgba(255, 255, 255, ' + (0.03 * gridAlpha * rowFade) + ')';
		ctx.beginPath();
		for (let row = rowStart; row <= rowEnd; row++) {
			if (row % 12 === 0) continue;
			const y = roll._rowScreenY(row);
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
	const th = roll.timelineAtBottom ? roll._timelineRect().top : cfg.timelineHeight;

	// Backdrop (ruler region)
	ctx.fillStyle = 'rgba(29,29,29, ' + roll.panelAlpha + ')';
	ctx.fillRect(0, rulerTop, w, Math.max(1, rb.height));

	// Divider between the ruler and the progress bar
	ctx.strokeStyle = 'rgba(255,255,255,0.1)';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(0, th - 0.5);
	ctx.lineTo(w, th - 0.5);
	ctx.stroke();

	// Above the left track area (down to the ruler's bottom edge; lyric rows paint their own left labels)
	ctx.fillStyle = 'rgba(22,22,22, ' + roll.panelAlpha + ')';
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

	// Bar backdrop: the strip under the minimap, always the same weight.
	const pbAlpha = 0.35;
	ctx.fillStyle = 'rgba(0, 0, 0, ' + pbAlpha + ')';
	ctx.fillRect(0, barY, w, barHeight);

	// Note minimap (the timeline preview): besides the explicit dirty flag, a change of total length or canvas
	// size must rebuild it too, so opening a project cannot draw it with the previous range
	const mapW = Math.floor(w);
	const mapH = Math.floor(cfg.progressBarHeight);
	const map = progressMiniMap(roll, mapW, mapH);
	if (map) {
		ctx.save();
		ctx.globalAlpha = 0.95;
		ctx.drawImage(map, 0, barY, w, barHeight);
		ctx.restore();
	}

	// Region: a translucent band plus its two edges
	if (roll.regionStart >= 0 && roll.regionEnd > roll.regionStart && roll.totalTicks > 0) {
		const rx0 = roll._progressTickToX(roll.regionStart);
		const rx1 = roll._progressTickToX(roll.regionEnd);
		ctx.save();
		ctx.fillStyle = 'rgba(111,169,230, 0.20)';
		ctx.fillRect(rx0, barY, Math.max(2, rx1 - rx0), barHeight);
		ctx.strokeStyle = 'rgba(111,169,230, 0.95)';
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(Math.round(rx0) + 0.5, barY);
		ctx.lineTo(Math.round(rx0) + 0.5, barY + barHeight);
		ctx.moveTo(Math.round(rx1) + 0.5, barY);
		ctx.lineTo(Math.round(rx1) + 0.5, barY + barHeight);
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

	// Thumb fill (low opacity so the note minimap below stays visible)
	ctx.fillStyle = 'rgba(111,169,230, 0.16)';
	ctx.fillRect(thumbX, barY, thumbW, barHeight);
	// Highlight line: on the top edge in top mode, mirrored to the bottom edge in bottom mode
	ctx.fillStyle = 'rgba(111,169,230, 0.85)';
	ctx.fillRect(thumbX, roll.timelineAtBottom ? barY + barHeight - 2 : barY, thumbW, 2);

	// Decorative ticks (mirrored to the top edge in bottom mode)
	ctx.strokeStyle = 'rgba(255,255,255,0.08)';
	ctx.lineWidth = 0.5;
	const tickStep = Math.max(1, Math.floor((roll.totalTicks - startTick) / 16));
	if (roll.totalTicks > startTick) {
		for (let t = startTick; t <= roll.totalTicks; t += tickStep) {
			const x = roll._progressTickToX(t);
			ctx.beginPath();
			if (roll.timelineAtBottom) {
				ctx.moveTo(x, barY);
				ctx.lineTo(x, barY + 4);
			} else {
				ctx.moveTo(x, barY + barHeight - 4);
				ctx.lineTo(x, barY + barHeight);
			}
			ctx.stroke();
		}
	}

	// Playhead mark (a thin red line, display only, not draggable)
	paintProgressPlayheadMark(roll, ctx, roll._getDisplayTick(), roll.totalTicks);
}

/** Repaints only the progress bar region of the timeline bar (light enough for the high-frequency playback loop). */
export function paintProgressBarOnly(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const pb = roll._progressBarRect();
	// Refill the timeline backdrop before repainting the bar, without clearing the whole layer
	ctx.fillStyle = 'rgba(48,48,48, ' + roll.panelAlpha + ')';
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
	ctx.fillStyle = 'rgba(237,87,0, 0.85)';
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

/**
 * Rebuilds the minimap: colour = instrument, opacity = volume, laid out horizontally by tick.
 *
 * Vertically it follows pitch (low notes at the bottom, high at the top) or track position (layer 0 at the
 * top), depending on `timelineMapMode`; when the size is unusable it stays dirty and is rebuilt once the
 * layout is ready.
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
	ctx.clearRect(0, 0, w, h);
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

	let minKey = 127;
	let maxKey = -1;
	for (const note of notes) {
		const key = note.key;
		if (!Number.isFinite(key)) continue;
		if (key < minKey) minKey = key;
		if (key > maxKey) maxKey = key;
	}
	if (maxKey < 0) {
		roll._miniMapDirty = false;
		return cache;
	}

	const span = Math.max(1, maxKey - minKey);
	const padTop = 2;
	const availH = Math.max(1, h - padTop - 2);
	const blockH = Math.max(1, Math.min(4, availH * 0.08));
	const tickSpan = Math.max(1, totalTicks - documentStart(roll));
	const pxPerTick = w / tickSpan;

	// Track mode: use the layer distribution (layer 0 at the top)
	const useTrack = roll.timelineMapMode === 'track';
	let minLayer = Infinity;
	let maxLayer = -Infinity;
	if (useTrack) {
		for (const note of notes) {
			const layer = Number.isFinite(note.layer) ? note.layer : 0;
			if (layer < minLayer) minLayer = layer;
			if (layer > maxLayer) maxLayer = layer;
		}
		if (!Number.isFinite(minLayer)) {
			minLayer = 0;
			maxLayer = 0;
		}
	}
	const spanLayer = Math.max(1, maxLayer - minLayer);

	for (const note of notes) {
		if (!Number.isFinite(note.tick)) continue;
		const x = roll._progressTickToX(note.tick) * (w / Math.max(1, roll.displayWidth));
		const frac = useTrack
			? ((Number.isFinite(note.layer) ? note.layer : 0) - minLayer) / spanLayer
			: ((Number.isFinite(note.key) ? note.key : minKey) - minKey) / span;
		// In track mode a smaller layer sits higher; in pitch mode the high notes stay on top
		const y = useTrack ? padTop + frac * (availH - blockH) : padTop + (1 - frac) * (availH - blockH);
		const velocity = Number.isFinite(note.velocity) ? note.velocity : 100;
		ctx.globalAlpha = 0.2 + 0.8 * Math.max(0, Math.min(1, velocity / 100));
		ctx.fillStyle = instrumentColor(note.instrument);
		ctx.fillRect(x, y, Math.max(1, pxPerTick * 0.9), blockH);
	}
	ctx.globalAlpha = 1;
	roll._miniMapDirty = false;
	return cache;
}

// ============ Marquee rect ============
/** The legacy marquee: grid coordinates only (tick/layer), so scrolling or paging cannot make it drift. */
interface SelectionGridRect {
	tick1: number;
	tick2: number;
	layer1: number;
	layer2: number;
}

function isGridSelectionRect(rect: unknown): rect is SelectionGridRect {
	if (!rect || typeof rect !== 'object') return false;
	const value = rect as Partial<SelectionGridRect>;
	return Number.isFinite(value.tick1) && Number.isFinite(value.tick2)
		&& Number.isFinite(value.layer1) && Number.isFinite(value.layer2);
}

/**
 * The marquee rect, converted from grid coordinates to screen coordinates so it cannot drift when the view
 * scrolls or pages.
 *
 * `Roll._selectionRect` is currently declared as screen coordinates `{ x0, y0, x1, y1 }`, which does not
 * match the legacy grid shape; nothing is painted here until the field becomes
 * `{ tick1, tick2, layer1, layer2 }` (see the handover notes).
 */
export function paintSelectionRect(roll: Roll, ctx: CanvasRenderingContext2D): void {
	if (!roll._isSelecting || !roll._selectionRect) return;
	const rect = roll._selectionRect;
	if (!isGridSelectionRect(rect)) return;
	// Nothing is painted until the drag leaves the first cell, so a click on empty space does not flash a one-cell box
	if (rect.tick1 === rect.tick2 && rect.layer1 === rect.layer2) return;
	const cellH = roll._cfg.cellH * roll._zoomY();
	const x1 = roll._tickToScreen(rect.tick1);
	const y1 = roll._layerToScreen(rect.layer1);
	const x2 = roll._tickToScreen(rect.tick2 + 1);
	const y2 = roll._layerToScreen(rect.layer2) + cellH;
	const sx = Math.min(x1, x2);
	const sy = Math.min(y1, y2);
	const sw = Math.abs(x2 - x1);
	const sh = Math.abs(y2 - y1);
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

