/**
 * The NBS grid painter: one stateless pass from a frame description to pixels.
 *
 * `paint` reads nothing but its frame, keeps no state between calls and never touches the document,
 * so the surface may paint the same frame twice or skip it entirely. The visible tick and row ranges
 * are computed once, first, and every loop walks those ranges only; a note off screen is never
 * visited.
 *
 * Three regions share one coordinate space: the ruler dates the ticks across the top, the gutter
 * names the layers down the left, and the content between them carries the grid and its notes. Both
 * chrome regions are painted opaquely after the content, so nothing of the grid can appear under a
 * name or a bar number, and the content itself is clipped to where layer rows actually exist: the
 * space a short song leaves below its last layer stays empty.
 */

import { segmentsInRange, type Segment } from '@/core/segments';
import { TICKS_PER_BEAT } from '@/core/song/time';
import type { Note, Song } from '@/core/song/types';
import {
	TRACK_LAYOUT,
	contentBottom,
	rowToY,
	tickToX,
	visibleRows,
	visibleTicks,
	type RowRange,
	type Size,
	type TickRange,
	type TrackCamera,
} from './camera';
import { forEachNoteBetween, type TrackIndex, type Rect } from './hit';
import type { TrackPreview } from './gestures';

/** Logical canvas colours and the custom property in `styles/theme.css` each one reads. */
const COLOR_TOKENS = {
	background: '--bg-editor',
	rowEven: '--canvas-row-even',
	rowOdd: '--canvas-row-odd',
	tickLine: '--canvas-tick',
	beatLine: '--canvas-beat',
	barLine: '--canvas-bar',
	rowRule: '--line',
	ruler: '--canvas-ruler',
	rulerText: '--text-dim',
	rulerMark: '--line-soft',
	gutter: '--canvas-gutter',
	gutterLine: '--canvas-gutter-line',
	gutterRowRule: '--line',
	gutterActive: '--accent-soft',
	gutterActiveEdge: '--accent',
	gutterIndex: '--text-muted',
	gutterName: '--text-dim',
	gutterNameActive: '--text',
	gutterNameMuted: '--text-muted',
	gutterMark: '--warn',
	gutterChipEmpty: '--line-soft',
	selection: '--canvas-selection',
	playhead: '--playhead',
	playheadHalo: '--accent-soft',
	segmentEven: '--canvas-segment-even',
	segmentOdd: '--canvas-segment-odd',
	segmentRule: '--canvas-segment-rule',
	segmentText: '--canvas-segment-text',
	marqueeFill: '--accent-soft',
	marqueeEdge: '--canvas-selection',
} as const;

/** The palette one paint pass draws with, resolved from the stylesheet instead of declared here. */
export type TrackColors = Record<keyof typeof COLOR_TOKENS, string>;

/** Everything one paint pass needs; the painter never reads anything else. */
export interface TrackPaintFrame {
	/** Canvas size in CSS pixels. */
	width: number;
	height: number;
	/** Device pixels per CSS pixel the context is scaled by. */
	dpr: number;
	camera: TrackCamera;
	song: Song;
	/** Index of `song`, supplied so a frame never rescans the document. */
	notes: TrackIndex;
	selection: ReadonlySet<number>;
	/** Layer row the new notes go to and the row the gutter paints as active. */
	activeRow: number;
	/** Where the transport is, in ticks. */
	playheadTick: number;
	/** Ticks between two bar lines. */
	ticksPerBar: number;
	/** Named windows to shade behind the grid, in any order; the painter clips them to the view. */
	segments?: readonly Segment[];
	/** Palette resolved once when the surface mounts; the painter owns no colour of its own. */
	colors: TrackColors;
	preview?: TrackPreview | null;
}

/** Lowest pixel spacing a grid level needs before it is worth drawing: 2rem, dense enough to read. */
const GRID_MIN_SPACING = 32;
/** Alpha of notes that belong to a layer other than the active one. */
const INACTIVE_ROW_ALPHA = 0.42;
/** Note block geometry: `--note-inset` above and below, and a floor on the width. */
const NOTE_INSET = 3;
const NOTE_MIN_WIDTH = 4;
const NOTE_RADIUS = 2;
/** Ruler geometry: label padding, a bar mark, a beat mark, and the spacing a beat needs. */
const RULER_PAD = 4;
const BAR_MARK_HEIGHT = 6;
const BEAT_MARK_HEIGHT = 3;
const BEAT_MIN_SPACING = 10;
const LABEL_FONT = '12px Inter, system-ui, -apple-system, "Segoe UI", sans-serif';
const MONO_FONT = '11px ui-monospace, "JetBrains Mono", monospace';
const RULER_FONT = '10px ui-monospace, "JetBrains Mono", monospace';

/** Gutter columns, left to right: index, colour chip, mute mark, name. */
const GUTTER_PAD = 8;
const GUTTER_INDEX_WIDTH = 18;
const CHIP_SIZE = 10;
const CHIP_X = GUTTER_PAD + GUTTER_INDEX_WIDTH + 8;
const MARK_SIZE = 6;
const MARK_X = CHIP_X + CHIP_SIZE + 8;
const NAME_X = MARK_X + MARK_SIZE + 6;

export function paint(ctx: CanvasRenderingContext2D, frame: TrackPaintFrame): void {
	const view: Size = { width: frame.width, height: frame.height };
	ctx.fillStyle = frame.colors.background;
	ctx.fillRect(0, 0, frame.width, frame.height);
	const ticks = visibleTicks(frame.camera, view);
	const rows = visibleRows(frame.camera, view, frame.song.layers.length);
	const bottom = contentBottom(frame.camera, view, frame.song.layers.length);
	const content: Rect = {
		x: TRACK_LAYOUT.gutterWidth,
		y: TRACK_LAYOUT.rulerHeight,
		width: Math.max(0, frame.width - TRACK_LAYOUT.gutterWidth),
		height: Math.max(0, bottom - TRACK_LAYOUT.rulerHeight),
	};
	ctx.save();
	ctx.beginPath();
	ctx.rect(content.x, content.y, content.width, content.height);
	ctx.clip();
	paintRows(ctx, frame, rows);
	paintSegmentBands(ctx, frame, ticks);
	paintTickGrid(ctx, frame, ticks);
	paintNotes(ctx, frame, ticks, rows);
	paintPlayhead(ctx, frame);
	ctx.restore();
	paintMarquee(ctx, frame, content);
	paintRuler(ctx, frame, ticks);
	paintGutter(ctx, frame, rows, bottom);
}

/**
 * Resolves the grid palette from the custom properties of the stylesheet.
 *
 * Reading the tokens instead of declaring colours here is what keeps the canvas, the CSS grid and
 * the panels from drifting apart; the palette is resolved once at mount, never per frame. A property
 * the stylesheet does not define resolves to `transparent`, so a missing token paints nothing
 * instead of leaving the previous fill style in place.
 */
export function resolveTrackColors(element: Element): TrackColors {
	const styles = getComputedStyle(element);
	const colors = {} as TrackColors;
	for (const [name, token] of Object.entries(COLOR_TOKENS)) {
		colors[name as keyof TrackColors] = styles.getPropertyValue(token).trim() || 'transparent';
	}
	return colors;
}

/** Ticks between two bar lines: the song's beats per bar, four ticks to the beat. */
export function ticksPerBar(song: Song): number {
	return Math.max(1, song.timeSignature) * TICKS_PER_BEAT;
}

function hairline(value: number, dpr: number): number {
	return Math.round(value * dpr) / dpr;
}

/** One 24px band per layer, alternating so neighbouring tracks stay separable. */
function paintRows(ctx: CanvasRenderingContext2D, frame: TrackPaintFrame, rows: RowRange): void {
	const { camera, colors } = frame;
	for (let row = rows.first; row <= rows.last; row += 1) {
		const y = rowToY(camera, row);
		ctx.fillStyle = row % 2 === 0 ? colors.rowEven : colors.rowOdd;
		ctx.fillRect(0, y, frame.width, TRACK_LAYOUT.rowHeight);
	}
}

/**
 * Shaded windows behind the grid: a tint per segment, a one-pixel rule along its top, and the name
 * where the band is wide enough to hold it.
 *
 * Only the windows overlapping the visible ticks are visited, sorted and clipped by the segment
 * module, and the tint alternates between neighbours so two passages that touch stay separable.
 */
function paintSegmentBands(
	ctx: CanvasRenderingContext2D,
	frame: TrackPaintFrame,
	ticks: TickRange,
): void {
	const bands = segmentsInRange(frame.segments ?? [], ticks.first, ticks.last);
	if (bands.length === 0) return;
	ctx.font = MONO_FONT;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	for (let index = 0; index < bands.length; index += 1) {
		const band = bands[index];
		const left = tickToX(frame.camera, band.startTick);
		const width = Math.max(1, tickToX(frame.camera, band.endTick) - left);
		ctx.fillStyle =
			band.color ?? (index % 2 === 0 ? frame.colors.segmentEven : frame.colors.segmentOdd);
		ctx.fillRect(left, TRACK_LAYOUT.rulerHeight, width, frame.height);
		ctx.fillStyle = frame.colors.segmentRule;
		ctx.fillRect(hairline(left, frame.dpr), TRACK_LAYOUT.rulerHeight, width, 1);
		if (!band.name) continue;
		if (ctx.measureText(band.name).width + RULER_PAD * 2 > width) continue;
		ctx.fillStyle = frame.colors.segmentText;
		ctx.fillText(band.name, left + RULER_PAD, TRACK_LAYOUT.rulerHeight + 10);
	}
}

/**
 * Tick grid in three weights: bar, beat and — when there is room — every single tick.
 *
 * The three colours are the canvas contrast ladder, so the coarsest level is the only strong line
 * and no vertical line ever reads as bright as a note block.
 */
function paintTickGrid(ctx: CanvasRenderingContext2D, frame: TrackPaintFrame, ticks: TickRange): void {
	const { camera, colors } = frame;
	const levels = [
		{ step: 1, color: colors.tickLine },
		{ step: TICKS_PER_BEAT, color: colors.beatLine },
		{ step: frame.ticksPerBar, color: colors.barLine },
	];
	for (let i = 0; i < levels.length; i += 1) {
		const level = levels[i];
		if (level.step * camera.pxPerTick < GRID_MIN_SPACING) continue;
		const coarser = levels[i + 1];
		ctx.strokeStyle = level.color;
		ctx.lineWidth = 1;
		ctx.beginPath();
		const first = Math.ceil(ticks.first / level.step) * level.step;
		for (let tick = first; tick <= ticks.last; tick += level.step) {
			if (coarser && tick % coarser.step === 0) continue;
			const x = hairline(tickToX(camera, tick), frame.dpr) + 0.5;
			ctx.moveTo(x, TRACK_LAYOUT.rulerHeight);
			ctx.lineTo(x, frame.height);
		}
		ctx.stroke();
	}
}

/**
 * The ruler: bar numbers across the top, with beat marks once they are wide enough to read.
 *
 * Bar labels repeat by the smallest power-of-two multiple of a bar that clears the widest label, so
 * two numbers never touch whatever the zoom is; a coarser numbering step still marks every bar.
 */
function paintRuler(ctx: CanvasRenderingContext2D, frame: TrackPaintFrame, ticks: TickRange): void {
	ctx.fillStyle = frame.colors.ruler;
	ctx.fillRect(0, 0, frame.width, TRACK_LAYOUT.rulerHeight);
	const { camera, colors } = frame;
	const bar = frame.ticksPerBar;
	const pxPerBar = bar * camera.pxPerTick;
	const firstBar = Math.max(0, Math.ceil(ticks.first / bar));
	const lastBar = Math.ceil(ticks.last / bar);
	const beatFirst = Math.max(0, Math.ceil(ticks.first / TICKS_PER_BEAT));
	const bottom = TRACK_LAYOUT.rulerHeight;
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, 0, frame.width, bottom);
	ctx.clip();
	if (TICKS_PER_BEAT * camera.pxPerTick >= BEAT_MIN_SPACING) {
		ctx.fillStyle = colors.rulerMark;
		for (let beat = beatFirst; beat * TICKS_PER_BEAT <= ticks.last; beat += 1) {
			if ((beat * TICKS_PER_BEAT) % bar === 0) continue;
			const x = hairline(tickToX(camera, beat * TICKS_PER_BEAT), frame.dpr);
			ctx.fillRect(x, bottom - BEAT_MARK_HEIGHT, 1, BEAT_MARK_HEIGHT);
		}
	}
	ctx.font = RULER_FONT;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	const widest = ctx.measureText(String(lastBar + 1)).width + RULER_PAD * 2;
	let labelStep = 1;
	while (pxPerBar * labelStep < widest) labelStep *= 2;
	ctx.fillStyle = colors.rulerMark;
	for (let index = firstBar; index <= lastBar; index += 1) {
		const x = hairline(tickToX(camera, index * bar), frame.dpr);
		ctx.fillRect(x, bottom - BAR_MARK_HEIGHT, 1, BAR_MARK_HEIGHT);
	}
	ctx.fillStyle = colors.rulerText;
	for (let index = firstBar; index <= lastBar; index += 1) {
		if (index % labelStep !== 0) continue;
		ctx.fillText(String(index + 1), tickToX(camera, index * bar) + RULER_PAD, bottom / 2 - 1);
	}
	ctx.restore();
	ctx.fillStyle = frame.colors.gutterLine;
	ctx.fillRect(0, bottom - 1, frame.width, 1);
}

/** Notes as blocks of one row's height, bucketed by colour so a pass switches fill style once. */
function paintNotes(
	ctx: CanvasRenderingContext2D,
	frame: TrackPaintFrame,
	ticks: TickRange,
	rows: RowRange,
): void {
	const { camera, notes, selection } = frame;
	const dragTick = frame.preview?.dragTick ?? 0;
	const dragRow = frame.preview?.dragRow ?? 0;
	const height = TRACK_LAYOUT.rowHeight - NOTE_INSET * 2;
	const columnWidth = Math.max(NOTE_MIN_WIDTH, camera.pxPerTick - 1);
	const radius = Math.min(NOTE_RADIUS, columnWidth / 2);
	const blockPath = (note: Note): void => {
		const dragging = selection.has(note.id);
		const x = tickToX(camera, note.tick + (dragging ? dragTick : 0));
		const y = rowToY(camera, note.layer + (dragging ? dragRow : 0)) + NOTE_INSET;
		roundedRect(ctx, Math.round(x) + 0.5, y + 0.5, columnWidth, height, radius);
	};
	const buckets = new Map<string, { color: string; inactive: boolean; notes: Note[] }>();
	const selected: Note[] = [];
	forEachNoteBetween(notes, ticks.first, ticks.last, (note) => {
		if (note.layer < rows.first || note.layer > rows.last) return;
		const inactive = note.layer !== frame.activeRow;
		const color = notes.layerColors.get(note.layer) ?? frame.colors.gutterChipEmpty;
		const bucketKey = `${color}|${inactive ? 'dim' : 'lit'}`;
		const bucket = buckets.get(bucketKey);
		if (bucket) bucket.notes.push(note);
		else buckets.set(bucketKey, { color, inactive, notes: [note] });
		if (selection.has(note.id)) selected.push(note);
	});
	for (const bucket of buckets.values()) {
		ctx.globalAlpha = bucket.inactive ? INACTIVE_ROW_ALPHA : 1;
		ctx.fillStyle = bucket.color;
		ctx.beginPath();
		for (const note of bucket.notes) blockPath(note);
		ctx.fill();
	}
	ctx.globalAlpha = 1;
	if (selected.length === 0) return;
	ctx.strokeStyle = frame.colors.selection;
	ctx.lineWidth = 1;
	ctx.beginPath();
	for (const note of selected) blockPath(note);
	ctx.stroke();
}

function roundedRect(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	width: number,
	height: number,
	radius: number,
): void {
	if (radius <= 0.5) {
		ctx.rect(x, y, width, height);
		return;
	}
	ctx.moveTo(x + radius, y);
	ctx.arcTo(x + width, y, x + width, y + height, radius);
	ctx.arcTo(x + width, y + height, x, y + height, radius);
	ctx.arcTo(x, y + height, x, y, radius);
	ctx.arcTo(x, y, x + width, y, radius);
	ctx.closePath();
}

/**
 * The row gutter: index, colour chip, mute mark and name, on a plate of its own.
 *
 * The plate is opaque and drawn over the clipped content, so no part of the grid reaches it, and it
 * stops with the last layer. The active row is filled with the accent, a muted row carries a mark
 * and a dimmed name, and a name too long for the plate is cut with an ellipsis inside it.
 */
function paintGutter(
	ctx: CanvasRenderingContext2D,
	frame: TrackPaintFrame,
	rows: RowRange,
	bottom: number,
): void {
	const { camera, colors, song } = frame;
	const width = TRACK_LAYOUT.gutterWidth;
	const mid = TRACK_LAYOUT.rowHeight / 2;
	ctx.fillStyle = colors.gutter;
	ctx.fillRect(0, TRACK_LAYOUT.rulerHeight, width, Math.max(0, bottom - TRACK_LAYOUT.rulerHeight));
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, TRACK_LAYOUT.rulerHeight, width, Math.max(0, bottom - TRACK_LAYOUT.rulerHeight));
	ctx.clip();
	ctx.textBaseline = 'middle';
	for (let row = rows.first; row <= rows.last; row += 1) {
		const layer = song.layers[row];
		if (!layer) continue;
		const y = rowToY(camera, row);
		const active = row === frame.activeRow;
		if (active) {
			ctx.fillStyle = colors.gutterActive;
			ctx.fillRect(0, y, width, TRACK_LAYOUT.rowHeight);
			ctx.fillStyle = colors.gutterActiveEdge;
			ctx.fillRect(0, y, 2, TRACK_LAYOUT.rowHeight);
		}
		ctx.font = MONO_FONT;
		ctx.textAlign = 'right';
		ctx.fillStyle = active ? colors.gutterNameActive : colors.gutterIndex;
		ctx.fillText(String(row + 1), GUTTER_PAD + GUTTER_INDEX_WIDTH, y + mid);
		ctx.fillStyle = frame.notes.layerColors.get(row) ?? colors.gutterChipEmpty;
		ctx.beginPath();
		roundedRect(ctx, CHIP_X, y + mid - CHIP_SIZE / 2, CHIP_SIZE, CHIP_SIZE, 2);
		ctx.fill();
		const muted = layer.locked;
		if (muted) {
			ctx.fillStyle = colors.gutterMark;
			ctx.beginPath();
			ctx.arc(MARK_X + MARK_SIZE / 2, y + mid, MARK_SIZE / 2, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.font = LABEL_FONT;
		ctx.textAlign = 'left';
		ctx.fillStyle = active
			? colors.gutterNameActive
			: muted
				? colors.gutterNameMuted
				: colors.gutterName;
		const label = layer.name || String(row + 1);
		ctx.fillText(fitLabel(ctx, label, width - GUTTER_PAD - NAME_X), NAME_X, y + mid);
		ctx.fillStyle = colors.gutterRowRule;
		ctx.fillRect(GUTTER_PAD, y + TRACK_LAYOUT.rowHeight - 1, width - GUTTER_PAD, 1);
	}
	ctx.restore();
	ctx.fillStyle = colors.gutterLine;
	ctx.fillRect(width - 1, TRACK_LAYOUT.rulerHeight, 1, Math.max(0, bottom - TRACK_LAYOUT.rulerHeight));
}

/** Truncates a label with an ellipsis so it never spills out of its column. */
function fitLabel(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
	if (ctx.measureText(text).width <= maxWidth) return text;
	let cut = text;
	while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
	return `${cut}…`;
}

function paintPlayhead(ctx: CanvasRenderingContext2D, frame: TrackPaintFrame): void {
	const x = tickToX(frame.camera, frame.playheadTick);
	if (x < TRACK_LAYOUT.gutterWidth || x > frame.width) return;
	const at = hairline(x, frame.dpr);
	ctx.fillStyle = frame.colors.playheadHalo;
	ctx.fillRect(at - 2, TRACK_LAYOUT.rulerHeight, 5, frame.height);
	ctx.fillStyle = frame.colors.playhead;
	ctx.fillRect(at, TRACK_LAYOUT.rulerHeight, 1, frame.height);
}

function paintMarquee(ctx: CanvasRenderingContext2D, frame: TrackPaintFrame, content: Rect): void {
	const marquee = frame.preview?.marquee;
	if (!marquee) return;
	const top = Math.max(content.y, marquee.y);
	const bottom = Math.min(content.y + content.height, marquee.y + marquee.height);
	if (bottom <= top) return;
	ctx.save();
	ctx.beginPath();
	ctx.rect(content.x, content.y, content.width, content.height);
	ctx.clip();
	ctx.fillStyle = frame.colors.marqueeFill;
	ctx.fillRect(marquee.x, top, marquee.width, bottom - top);
	ctx.strokeStyle = frame.colors.marqueeEdge;
	ctx.lineWidth = 1;
	ctx.setLineDash([4, 3]);
	ctx.strokeRect(
		hairline(marquee.x, frame.dpr) + 0.5,
		hairline(top, frame.dpr) + 0.5,
		marquee.width,
		Math.max(0, bottom - top),
	);
	ctx.restore();
}
