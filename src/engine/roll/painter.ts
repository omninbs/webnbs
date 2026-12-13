/**
 * The roll painter: one stateless pass from a frame description to pixels.
 *
 * `paint` reads nothing but its frame, keeps no state between calls and never touches the
 * document, so the surface stays free to paint the same frame twice or skip it entirely. The
 * visible tick and key ranges are computed first and every loop walks those ranges only; a note
 * off screen is never visited.
 *
 * The context is expected to arrive already scaled to CSS pixels, which is what `dpr` is used for:
 * snapping hairlines to device pixels so the grid stays sharp at any scale.
 */

import { segmentsInRange, type Segment } from '@/core/segments';
import { instrumentColor } from '@/core/song/palette';
import { TICKS_PER_BEAT } from '@/core/song/time';
import type { Note, Song } from '@/core/song/types';
import {
	ROLL_LAYOUT,
	contentRect,
	keyToY,
	tickToX,
	visibleKeys,
	visibleTicks,
	type Camera,
	type KeyRange,
	type Rect,
	type Size,
	type TickRange,
} from './camera';
import { forEachNoteBetween, type NoteIndex } from './hit';

/** Logical canvas colours and the custom property in `styles/theme.css` each one reads. */
const COLOR_TOKENS = {
	background: '--bg-editor',
	rowEven: '--canvas-row-even',
	rowOdd: '--canvas-row-odd',
	rowRule: '--line',
	gridTick: '--canvas-tick',
	gridBeat: '--canvas-beat',
	gridBar: '--canvas-bar',
	keyColumn: '--canvas-key-column',
	keyWhite: '--canvas-key-white',
	keyBlack: '--canvas-key-black',
	keyLitWhite: '--bg-widget-active',
	keyLitBlack: '--bg-widget',
	keySelected: '--accent',
	keyLine: '--line-strong',
	keyText: '--text',
	keyTextOnAccent: '--text-on-accent',
	ruler: '--canvas-ruler',
	rulerCorner: '--bg-inset',
	rulerText: '--text-dim',
	chromeLine: '--line-strong',
	noteEdge: '--canvas-note-line',
	selection: '--canvas-selection',
	playhead: '--playhead',
	loopFill: '--canvas-loop',
	loopEdge: '--canvas-selection',
	segmentEven: '--canvas-segment-even',
	segmentOdd: '--canvas-segment-odd',
	segmentRule: '--canvas-segment-rule',
	segmentText: '--canvas-segment-text',
	marqueeFill: '--accent-soft',
	marqueeEdge: '--canvas-selection',
} as const;

/** The palette one paint pass draws with, resolved from the stylesheet instead of declared here. */
export type CanvasColors = Record<keyof typeof COLOR_TOKENS, string>;

/** Inclusive loop window in ticks. */
export interface LoopRange {
	startTick: number;
	endTick: number;
}

/** Transient feedback the painter draws after the document: marquee and pending drag offset. */
export interface PaintPreview {
	marquee: Rect | null;
	dragTick: number;
	dragKey: number;
}

/** Everything one paint pass needs; the painter never reads anything else. */
export interface PaintFrame {
	/** Canvas size in CSS pixels. */
	width: number;
	height: number;
	/** Device pixels per CSS pixel the context is scaled by. */
	dpr: number;
	camera: Camera;
	song: Song;
	/** Index of `song`, supplied so a frame never rescans the document. */
	notes: NoteIndex;
	selection: ReadonlySet<number>;
	activeLayer: number;
	loop: LoopRange | null;
	playheadTick: number;
	/** Ticks between two bar lines. */
	ticksPerBar: number;
	/** Named windows to shade behind the grid, in any order; the painter clips them to the view. */
	segments?: readonly Segment[];
	/** Palette resolved once when the surface mounts; the painter owns no colour of its own. */
	colors: CanvasColors;
	preview?: PaintPreview | null;
}

/** Lowest pixel spacing a grid level needs before it is worth drawing: 2rem, dense enough to read. */
const GRID_MIN_SPACING = 32;
/** Alpha of notes that belong to a layer other than the active one. */
const INACTIVE_LAYER_ALPHA = 0.42;
const NOTE_RADIUS = 2;
/** Rows of pitch a key bar leaves above and below itself, so it never fills its whole row. */
const NOTE_HEIGHT_INSET = 4;
/** Narrowest a note bar may be drawn, so a tick-sized note is still a target and a label. */
const NOTE_MIN_WIDTH = 4;
/** Velocity bands, low to high: the alpha a bar is filled with at each step of the ladder. */
const VELOCITY_ALPHA = [0.55, 0.78, 1] as const;
/** Velocity steps that separate the bands: under 50 is soft, under 85 is medium, above is loud. */
const VELOCITY_BAND_STEPS = [50, 85] as const;
const NBS_MIDI_OFFSET = 21;
const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);
/** Position of each pitch class among an octave's seven white keys, `-1` for a black key. */
const WHITE_INDEX = [0, -1, 1, -1, 2, 3, -1, 4, -1, 5, -1, 6];
/** White key a black key sits astride: the one immediately below it in pitch. */
const BLACK_LOWER_WHITE: Record<number, number> = { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 };
/** Share of the key column a black key covers, leaving white key face visible to its right. */
const BLACK_KEY_SHARE = 0.62;
/** Height of a white key face as a share of one semitone row: an octave of twelve rows holds seven. */
const WHITE_KEY_ROWS = 12 / 7;
/** Share of a white key face a black key covers, riding the boundary it sits on. */
const BLACK_KEY_SHARE_HEIGHT = 0.62;
const LABEL_FONT = '9px ui-monospace, "JetBrains Mono", monospace';
const RULER_FONT = '10px ui-monospace, "JetBrains Mono", monospace';
/** Space between a band's left edge and its name, in CSS pixels. */
const SEGMENT_LABEL_PAD = 4;
/** Length of the marks a ruler level draws up from the ruler's lower edge: tick, beat, bar. */
const RULER_MARKS = [2, 3, 6] as const;
/** Space between a bar number and its mark, in CSS pixels. */
const RULER_PAD = 4;
/** Alpha of the halo either side of the playhead. */
const PLAYHEAD_HALO_ALPHA = 0.28;

/** Pitch classes a note is drawn for, bucketed for the key column's highlight. */
export interface PitchMarks {
	/** Keys holding at least one note in view. */
	lit: ReadonlySet<number>;
	/** Keys holding at least one selected note in view. */
	selected: ReadonlySet<number>;
}

export function paint(ctx: CanvasRenderingContext2D, frame: PaintFrame): void {
	const size = frameSize(frame);
	const grid = contentRect(size);
	ctx.fillStyle = frame.colors.background;
	ctx.fillRect(0, 0, frame.width, frame.height);
	const ticks = visibleTicks(frame.camera, size);
	const keys = visibleKeys(frame.camera, size);
	ctx.save();
	ctx.beginPath();
	ctx.rect(grid.x, grid.y, grid.width, grid.height);
	ctx.clip();
	paintRows(ctx, frame, grid, keys);
	paintSegmentBands(ctx, frame, ticks, grid);
	paintTickGrid(ctx, frame, ticks);
	paintLoop(ctx, frame);
	paintPlayhead(ctx, frame, grid);
	const marks = paintNotes(ctx, frame, ticks, keys);
	ctx.restore();
	paintKeyColumn(ctx, frame, keys, marks);
	paintRuler(ctx, frame, ticks);
	paintMarquee(ctx, frame, grid);
}

/**
 * Resolves the canvas palette from the custom properties of the stylesheet.
 *
 * Reading the tokens instead of declaring colours here is what keeps the canvas, the CSS grid and
 * the panels from drifting apart; the palette is resolved once at mount, never per frame.
 *
 * A property the stylesheet does not define resolves to `transparent`, so a missing token paints
 * nothing instead of leaving the previous fill style in place.
 */
export function resolveCanvasColors(element: Element): CanvasColors {
	const styles = getComputedStyle(element);
	const colors = {} as CanvasColors;
	for (const [name, token] of Object.entries(COLOR_TOKENS)) {
		colors[name as keyof CanvasColors] = styles.getPropertyValue(token).trim() || 'transparent';
	}
	return colors;
}

/** Ticks between two bar lines: the song's beats per bar, four ticks to the beat. */
export function ticksPerBar(song: Song): number {
	return Math.max(1, song.timeSignature) * TICKS_PER_BEAT;
}

function frameSize(frame: PaintFrame): Size {
	return { width: frame.width, height: frame.height };
}

function hairline(value: number, dpr: number): number {
	return Math.round(value * dpr) / dpr;
}

function pitchClass(key: number): number {
	return ((key + NBS_MIDI_OFFSET) % 12 + 12) % 12;
}

function isBlackKey(key: number): boolean {
	return BLACK_PITCH_CLASSES.has(pitchClass(key));
}

function isCKey(key: number): boolean {
	return pitchClass(key) === 0;
}

function octaveOf(key: number): number {
	return Math.floor((key + NBS_MIDI_OFFSET) / 12);
}

function keyLabel(key: number): string {
	return PITCH_NAMES[pitchClass(key)] + (octaveOf(key) - 1);
}

/** Shade of the octave band a key belongs to: neighbouring octaves alternate, like grid rows do. */
function octaveShade(colors: CanvasColors, key: number): string {
	return octaveOf(key) % 2 === 0 ? colors.rowEven : colors.rowOdd;
}

/** The visible pitch range widened by two rows, so a key face cut by the viewport still paints. */
function widenedKeys(keys: KeyRange): KeyRange {
	return { top: keys.top + 2, bottom: keys.bottom - 2 };
}

/** Y of the lower edge of the C row `key` belongs to: an octave band's bottom, and its boundary. */
function octaveBottom(frame: PaintFrame, key: number): number {
	const { camera } = frame;
	return keyToY(camera, key - pitchClass(key)) + camera.pxPerKey;
}

/** Face of the white key `key` owns: keys are drawn as a piano, seven faces per octave. */
function whiteKeyFace(frame: PaintFrame, key: number): Rect {
	const { camera } = frame;
	const height = camera.pxPerKey * WHITE_KEY_ROWS;
	const index = WHITE_INDEX[pitchClass(key)];
	const bottom = octaveBottom(frame, key);
	return { x: 0, y: bottom - (index + 1) * height, width: 0, height };
}

/** Bar a black key is drawn as: a short narrow key riding the boundary between two white keys. */
function blackKeyFace(frame: PaintFrame, key: number): Rect {
	const { camera } = frame;
	const height = camera.pxPerKey * WHITE_KEY_ROWS * BLACK_KEY_SHARE_HEIGHT;
	const lower = BLACK_LOWER_WHITE[pitchClass(key)];
	const center = octaveBottom(frame, key) - (lower + 1) * camera.pxPerKey * WHITE_KEY_ROWS;
	return { x: 0, y: center - height / 2, width: 0, height };
}

/** Pitch rows in octave bands: alternate octaves alternate shade, one rule per octave boundary. */
function paintRows(
	ctx: CanvasRenderingContext2D,
	frame: PaintFrame,
	grid: Rect,
	keys: KeyRange,
): void {
	const { camera, colors } = frame;
	const boundaries: number[] = [];
	let runColor = '';
	let runTop = 0;
	const flush = (bottom: number): void => {
		if (runColor === '') return;
		ctx.fillStyle = runColor;
		ctx.fillRect(grid.x, runTop, grid.width, bottom - runTop);
	};
	for (let key = keys.top; key >= keys.bottom; key -= 1) {
		const y = keyToY(camera, key);
		if (pitchClass(key) === 0) boundaries.push(y + camera.pxPerKey);
		const color = octaveShade(colors, key);
		if (color === runColor) continue;
		flush(y);
		runColor = color;
		runTop = y;
	}
	flush(keyToY(camera, keys.bottom) + camera.pxPerKey);
	ctx.strokeStyle = colors.rowRule;
	ctx.lineWidth = 1;
	ctx.beginPath();
	for (const y of boundaries) {
		const sy = hairline(y, frame.dpr);
		ctx.moveTo(grid.x, sy);
		ctx.lineTo(grid.x + grid.width, sy);
	}
	ctx.stroke();
}

/**
 * Shaded windows behind the grid: a tint per segment, a one-pixel rule along its top, and the name
 * where the band is wide enough to hold it.
 *
 * Only the windows overlapping the visible ticks are visited — sorted and clipped by the segment
 * module — and the tint alternates between neighbours, so two passages that touch stay separable.
 * A band too narrow for its name keeps the tint and the rule, so a scrunched view still shows where
 * one passage ends and the next begins.
 */
function paintSegmentBands(
	ctx: CanvasRenderingContext2D,
	frame: PaintFrame,
	ticks: TickRange,
	grid: Rect,
): void {
	const bands = segmentsInRange(frame.segments ?? [], ticks.first, ticks.last);
	if (bands.length === 0) return;
	ctx.font = LABEL_FONT;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	for (let index = 0; index < bands.length; index += 1) {
		const band = bands[index];
		const left = tickToX(frame.camera, band.startTick);
		const width = Math.max(1, tickToX(frame.camera, band.endTick) - left);
		ctx.fillStyle = band.color ?? (index % 2 === 0 ? frame.colors.segmentEven : frame.colors.segmentOdd);
		ctx.fillRect(left, grid.y, width, grid.height);
		ctx.fillStyle = frame.colors.segmentRule;
		ctx.fillRect(hairline(left, frame.dpr), grid.y, width, 1);
		if (!band.name) continue;
		if (ctx.measureText(band.name).width + SEGMENT_LABEL_PAD * 2 > width) continue;
		ctx.fillStyle = frame.colors.segmentText;
		ctx.fillText(band.name, left + SEGMENT_LABEL_PAD, grid.y + SEGMENT_LABEL_PAD + 3);
	}
}

/** Tick grid in three levels: bar, beat and — when there is room — every single tick. */
function paintTickGrid(ctx: CanvasRenderingContext2D, frame: PaintFrame, ticks: TickRange): void {
	const { camera, colors } = frame;
	const levels = [
		{ step: 1, color: colors.gridTick },
		{ step: TICKS_PER_BEAT, color: colors.gridBeat },
		{ step: frame.ticksPerBar, color: colors.gridBar },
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
			const x = hairline(tickToX(camera, tick), frame.dpr);
			ctx.moveTo(x, 0);
			ctx.lineTo(x, frame.height);
		}
		ctx.stroke();
	}
}

function paintLoop(ctx: CanvasRenderingContext2D, frame: PaintFrame): void {
	const loop = frame.loop;
	if (!loop || loop.endTick <= loop.startTick) return;
	const start = tickToX(frame.camera, loop.startTick);
	const end = tickToX(frame.camera, loop.endTick);
	ctx.fillStyle = frame.colors.loopFill;
	ctx.fillRect(start, 0, end - start, frame.height);
	ctx.strokeStyle = frame.colors.loopEdge;
	ctx.lineWidth = 1;
	ctx.beginPath();
	for (const edge of [start, end]) {
		const x = hairline(edge, frame.dpr);
		ctx.moveTo(x, 0);
		ctx.lineTo(x, frame.height);
	}
	ctx.stroke();
}

/**
 * Note bars, plus the pitches they light up in the key column.
 *
 * The format stores no duration, so a bar covers the single tick cell its note occupies — the same
 * block the grid view draws — and never grows narrower than a visible minimum. Its fill is the
 * instrument colour at the alpha of its velocity band, and every bar keeps a dark edge so two
 * touching bars stay apart. The selection outline is drawn last, over that edge, so a selected bar
 * reads in the accent without losing its shape.
 */
function paintNotes(
	ctx: CanvasRenderingContext2D,
	frame: PaintFrame,
	ticks: TickRange,
	keys: KeyRange,
): PitchMarks {
	const { camera, notes, selection } = frame;
	const dragTick = frame.preview?.dragTick ?? 0;
	const dragKey = frame.preview?.dragKey ?? 0;
	const height = Math.max(1, camera.pxPerKey - NOTE_HEIGHT_INSET);
	const bars: { note: Note; x: number; y: number; width: number }[] = [];
	const lit = new Set<number>();
	const selectedKeys = new Set<number>();
	forEachNoteBetween(notes, ticks.first, ticks.last, (note) => {
		lit.add(note.key);
		if (selection.has(note.id)) selectedKeys.add(note.key);
		if (note.key < keys.bottom || note.key > keys.top) return;
		const dragging = selection.has(note.id);
		const tick = note.tick + (dragging ? dragTick : 0);
		const key = note.key + (dragging ? dragKey : 0);
		bars.push({
			note,
			x: tickToX(camera, tick) + 0.5,
			y: keyToY(camera, key) + (camera.pxPerKey - height) / 2 + 0.5,
			width: Math.max(NOTE_MIN_WIDTH, camera.pxPerTick - 1),
		});
	});
	const buckets = new Map<string, { color: string; alpha: number; bars: typeof bars }>();
	for (const bar of bars) {
		const inactive = bar.note.layer !== frame.activeLayer;
		const alpha = velocityAlpha(bar.note.velocity) * (inactive ? INACTIVE_LAYER_ALPHA : 1);
		const color = instrumentColor(bar.note.instrument);
		const bucketKey = `${color}|${alpha}`;
		const bucket = buckets.get(bucketKey);
		if (bucket) bucket.bars.push(bar);
		else buckets.set(bucketKey, { color, alpha, bars: [bar] });
	}
	for (const bucket of buckets.values()) {
		ctx.globalAlpha = bucket.alpha;
		ctx.fillStyle = bucket.color;
		ctx.beginPath();
		for (const bar of bucket.bars) barPath(ctx, bar, height);
		ctx.fill();
	}
	ctx.globalAlpha = 1;
	ctx.strokeStyle = frame.colors.noteEdge;
	ctx.lineWidth = 1;
	ctx.beginPath();
	for (const bar of bars) barPath(ctx, bar, height);
	ctx.stroke();
	const selected = bars.filter((bar) => selection.has(bar.note.id));
	if (selected.length > 0) {
		ctx.strokeStyle = frame.colors.selection;
		ctx.beginPath();
		for (const bar of selected) barPath(ctx, bar, height);
		ctx.stroke();
	}
	return { lit, selected: selectedKeys };
}

/** One note bar as a rounded rectangle; the radius shrinks with the bar so a short note stays square. */
function barPath(
	ctx: CanvasRenderingContext2D,
	bar: { x: number; y: number; width: number },
	height: number,
): void {
	const radius = Math.min(NOTE_RADIUS, bar.width / 2, height / 2);
	roundedRect(ctx, bar.x, bar.y, bar.width, height, radius);
}

/** Alpha a velocity of `0`–`100` is filled at, read as one of three steps. */
function velocityAlpha(velocity: number): number {
	if (velocity < VELOCITY_BAND_STEPS[0]) return VELOCITY_ALPHA[0];
	if (velocity < VELOCITY_BAND_STEPS[1]) return VELOCITY_ALPHA[1];
	return VELOCITY_ALPHA[2];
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
 * The keyboard on the left: white key faces, black keys riding their boundaries, octave labels.
 *
 * The column is opaque and the grid clips around it, so no grid line ever crosses a key. A pitch
 * carrying a note is lifted to the widget grey, and a pitch carrying a selected note takes the
 * accent and light text, which is what makes the column read as part of the selection.
 */
function paintKeyColumn(
	ctx: CanvasRenderingContext2D,
	frame: PaintFrame,
	keys: KeyRange,
	marks: PitchMarks,
): void {
	const { colors } = frame;
	const width = ROLL_LAYOUT.keyColumnWidth;
	const blackWidth = Math.round(width * BLACK_KEY_SHARE);
	const top = ROLL_LAYOUT.rulerHeight;
	const range = widenedKeys(keys);
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, top, width, Math.max(0, frame.height - top));
	ctx.clip();
	ctx.fillStyle = colors.keyColumn;
	ctx.fillRect(0, top, width, frame.height - top);
	ctx.fillStyle = colors.keyWhite;
	ctx.fillRect(0, top, width, frame.height - top);
	ctx.font = LABEL_FONT;
	ctx.textAlign = 'right';
	ctx.textBaseline = 'middle';
	for (let key = range.top; key >= range.bottom; key -= 1) {
		if (isBlackKey(key)) continue;
		const face = whiteKeyFace(frame, key);
		if (face.y > frame.height || face.y + face.height < top) continue;
		const selected = marks.selected.has(key);
		if (selected || marks.lit.has(key)) {
			ctx.fillStyle = selected ? colors.keySelected : colors.keyLitWhite;
			ctx.fillRect(0, face.y, width, face.height);
		}
		ctx.fillStyle = colors.keyLine;
		ctx.fillRect(0, hairline(face.y, frame.dpr), width, 1);
		if (!isCKey(key)) continue;
		ctx.fillStyle = selected ? colors.keyTextOnAccent : colors.keyText;
		ctx.fillText(keyLabel(key), width - 5, face.y + face.height / 2);
	}
	for (let key = range.top; key >= range.bottom; key -= 1) {
		if (!isBlackKey(key)) continue;
		const face = blackKeyFace(frame, key);
		if (face.y > frame.height || face.y + face.height < top) continue;
		const selected = marks.selected.has(key);
		let color = colors.keyBlack;
		if (selected) color = colors.keySelected;
		else if (marks.lit.has(key)) color = colors.keyLitBlack;
		ctx.fillStyle = color;
		ctx.fillRect(0, face.y, blackWidth, face.height);
		ctx.fillStyle = colors.keyLine;
		ctx.fillRect(blackWidth - 1, face.y, 1, face.height);
	}
	ctx.restore();
	ctx.fillStyle = colors.chromeLine;
	ctx.fillRect(width - 1, top, 1, frame.height - top);
}

/**
 * The timeline ruler: bar numbers over marks in the same three weights the grid uses.
 *
 * Each level — bar, beat, tick — draws a shorter mark in a dimmer colour than the one coarser than
 * it, so the ruler and the grid it labels change contrast together and a bar is always the
 * strongest line of the pair.
 */
function paintRuler(ctx: CanvasRenderingContext2D, frame: PaintFrame, ticks: TickRange): void {
	const { camera, colors } = frame;
	const height = ROLL_LAYOUT.rulerHeight;
	ctx.fillStyle = colors.ruler;
	ctx.fillRect(0, 0, frame.width, height);
	ctx.fillStyle = colors.rulerCorner;
	ctx.fillRect(0, 0, ROLL_LAYOUT.keyColumnWidth, height);
	ctx.fillStyle = colors.chromeLine;
	ctx.fillRect(0, height - 1, frame.width, 1);
	const levels = [
		{ step: 1, color: colors.gridTick, mark: RULER_MARKS[0] },
		{ step: TICKS_PER_BEAT, color: colors.gridBeat, mark: RULER_MARKS[1] },
		{ step: frame.ticksPerBar, color: colors.gridBar, mark: RULER_MARKS[2] },
	];
	ctx.lineWidth = 1;
	for (let i = 0; i < levels.length; i += 1) {
		const level = levels[i];
		if (level.step * camera.pxPerTick < GRID_MIN_SPACING) continue;
		const coarser = levels[i + 1];
		ctx.strokeStyle = level.color;
		ctx.beginPath();
		const first = Math.ceil(ticks.first / level.step) * level.step;
		for (let tick = first; tick <= ticks.last; tick += level.step) {
			if (coarser && tick % coarser.step === 0) continue;
			const x = hairline(tickToX(camera, tick), frame.dpr);
			if (x < ROLL_LAYOUT.keyColumnWidth) continue;
			ctx.moveTo(x, height - level.mark);
			ctx.lineTo(x, height);
		}
		ctx.stroke();
	}
	const barStep = labelBarStep(ctx, frame, ticks);
	ctx.font = RULER_FONT;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = colors.rulerText;
	const firstBar = Math.ceil(ticks.first / (frame.ticksPerBar * barStep)) * barStep;
	const lastBar = Math.floor(ticks.last / frame.ticksPerBar);
	for (let bar = firstBar; bar <= lastBar; bar += barStep) {
		const x = hairline(tickToX(camera, bar * frame.ticksPerBar), frame.dpr);
		if (x < ROLL_LAYOUT.keyColumnWidth) continue;
		ctx.fillText(String(bar + 1), x + RULER_PAD, height / 2 - 1);
	}
}

/** Bar spacing for ruler labels: the widest number decides, doubled until two cannot overlap. */
function labelBarStep(
	ctx: CanvasRenderingContext2D,
	frame: PaintFrame,
	ticks: TickRange,
): number {
	const barWidth = frame.ticksPerBar * frame.camera.pxPerTick;
	ctx.font = RULER_FONT;
	const widest = ctx.measureText(String(Math.floor(ticks.last / frame.ticksPerBar) + 1)).width;
	let bars = 1;
	while (bars * barWidth < widest + RULER_PAD * 2) bars *= 2;
	return bars;
}

/** The playhead: a one-pixel line with a halo, drawn under the notes it is passing. */
function paintPlayhead(ctx: CanvasRenderingContext2D, frame: PaintFrame, grid: Rect): void {
	const x = tickToX(frame.camera, frame.playheadTick);
	if (x < grid.x || x > grid.x + grid.width) return;
	const snapped = hairline(x, frame.dpr);
	ctx.fillStyle = frame.colors.playhead;
	ctx.globalAlpha = PLAYHEAD_HALO_ALPHA;
	ctx.fillRect(snapped - 1, grid.y, 3, grid.height);
	ctx.globalAlpha = 1;
	ctx.fillRect(snapped, grid.y, 1, grid.height);
}

function paintMarquee(ctx: CanvasRenderingContext2D, frame: PaintFrame, grid: Rect): void {
	const marquee = frame.preview?.marquee;
	if (!marquee) return;
	const { colors } = frame;
	ctx.save();
	ctx.beginPath();
	ctx.rect(grid.x, grid.y, grid.width, grid.height);
	ctx.clip();
	ctx.fillStyle = colors.marqueeFill;
	ctx.fillRect(marquee.x, marquee.y, marquee.width, marquee.height);
	ctx.strokeStyle = colors.marqueeEdge;
	ctx.lineWidth = 1;
	ctx.setLineDash([4, 3]);
	ctx.strokeRect(
		hairline(marquee.x, frame.dpr) + 0.5,
		hairline(marquee.y, frame.dpr) + 0.5,
		marquee.width,
		marquee.height,
	);
	ctx.restore();
}
