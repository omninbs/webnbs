/**
 * The piano view painter: one pass from the live scene to the grid, the gutter and the note-volume lane.
 *
 * The scene is the only thing the painter reads — the snapshot the shell pushed, the camera, the
 * surface extents and the feedback the gesture machine publishes — so a frame never depends on when
 * it runs. Nothing is written back except the expired entries of the flash map and the painter's own
 * mark for the note-volume lane, which leaves the view the only writer of the state it owns.
 *
 * Painting and hit testing share one mapping, so the cell a press falls in is always the cell the
 * grid drew.
 */

import { instrumentColor } from '@/core/song/palette';
import { contentLength, contentStart } from '@/core/song/song';
import { volumeLevelFromGain, type VolumeLevel } from '@/core/music/gain';
import { TICKS_PER_BEAT } from '@/core/music';
import type { Timebase } from '@/core/music';
import { registerOf, rowOf } from '@/core/music/register';
import { KEY_MAX, KEY_MIN } from '@/core/song/types';
import type { ViewNote as Note, ViewSong as Song } from '@/core/tracks/view';
import { ORIGIN_SHADE, pitchClassLabel } from './config';
import {
	KEYBOARD_WIDTH,
	RULER_HEIGHT,
	blackKeyWidth,
	clamp,
	gridHeight,
	gridWidth,
	isBlackKey,
	isCKey,
	keyBlackRect,
	keyFaceRect,
	keyToY,
	octaveBottomY,
	pitchClass,
	tickToX,
	volumeLevelAlpha,
	visibleTicks,
	whiteKeyHeight,
	xToTick,
	yToKey,
} from './piano-layout';
import type { AxisSpan, NoteIndex, PianoCamera, SurfaceRect, SurfaceSize } from './piano-layout';
import { focuses, scopeOf } from './piano-scope';
import { envelope, spent } from './piano-light';
import type { PianoLight } from './piano-light';
import type {
	PianoPlacement,
	PianoWindowLabels,
	PianoWindowTool,
} from './piano-window';

const BG = '#1d1d1d';
const GRID_MINOR = 'rgba(255, 255, 255, 0.045)';
const GRID_BEAT = 'rgba(255, 255, 255, 0.12)';
const GRID_BAR = 'rgba(255, 255, 255, 0.14)';
/** Lowest pixel spacing a grid level may hold before it folds away: 2rem, the readable minimum. */
const GRID_MIN_SPACING = 32;
/** Row separators thinner than this add noise instead of pitch information, so they fold away. */
const ROW_LINE_MIN_PX = 6;
const ROW_WHITE = '#393939';
const ROW_BLACK = '#2a2a2a';
const ROW_LINE = 'rgba(255, 255, 255, 0.05)';
const RULER_BG = '#303030';
const RULER_TEXT = 'rgba(242,242,242, 0.62)';
const RULER_TICK = 'rgba(255, 255, 255, 0.22)';
/** Fill of a note whose row is outside the register: the note itself turns red, whatever its instrument. */
const ILLEGAL_FILL = '#8f2f2f';
/** Label colour on an out-of-range note. */
const ILLEGAL_TEXT = '#ffb4b4';
const MAP_TRACK = 'rgba(255, 255, 255, 0.12)';
const MAP_VIEW = 'rgba(111,169,230, 0.85)';
const KEY_WHITE = '#e6e6e6';
const KEY_BLACK = '#242424';
const KEY_LINE = 'rgba(29,29,29, 0.35)';
const KEY_TEXT = '#333333';
const KEY_TEXT_LIGHT = 'rgba(242,242,242, 0.85)';
/** Tint a white key takes while its note sounds; the alpha is the note's own envelope over time. */
const KEY_LIT = '236, 110, 158';
/**
 * How much of the key light a white key takes. A full flood turns the face into a solid pink slab
 * that competes with the notes; this share keeps it a key that is lit.
 */
const WHITE_LIT_ALPHA = 0.62;
/**
 * How much purple a sounding black key takes: enough to read on near-black, not enough to wash the
 * light pitch label off the face.
 */
const BLACK_LIT_ALPHA = 0.6;
/** The purple a sounding black key takes: distinct from the pink of the white keys at a glance. */
const BLACK_LIT = '168, 85, 247';
const PLAYHEAD = '#4772b3';
const ACCENT = '#5b86c9';
const VOLUME_LANE_BG = '#222222';
const VOLUME_LANE_GRID = 'rgba(255, 255, 255, 0.055)';
const VOLUME_LANE_LINE = 'rgba(242,242,242, 0.85)';
const VOLUME_LANE_HANDLE = '#f2f2f2';
const VOLUME_LANE_LINE_SELECTED = '#5b86c9';
const VOLUME_LANE_HANDLE_SELECTED = '#99c6ff';
const VOLUME_LANE_LABEL = 'rgba(242,242,242, 0.5)';

/** Transient feedback the gesture machine publishes and the painter draws over the notes. */
export interface PianoPreview {
	/** Row held down in the keyboard gutter, tinted so the press is seen immediately. */
	pressKey: number | null;
	/** Whether the pointer has dragged far enough to move the selected notes, and by how much. */
	moveActive: boolean;
	dragTick: number;
	dragKey: number;
	/** The additive selection rectangle. */
	marquee: SurfaceRect | null;
	/** Empty cells the current draw gesture will commit on release. */
	pending: PianoPlacement[];
	/** Note ids the erase gesture has already marked for deletion. */
	erased: Set<number>;
}

/**
 * Everything the piano painter and the gesture machine read: the snapshot, the camera and the
 * live surface.
 *
 * The window is the only writer of the snapshot and the camera; the gesture machine publishes
 * nothing but its own feedback, and the painter draws that without writing it back.
 */
export interface PianoScene {
	song: Song;
	/** The bar grid the document is divided by; the ruler and the grid share it with the roll page. */
	timebase: Timebase;

	selection: ReadonlySet<number>;
	activeLayer: number;
	activeInstrument: number;
	playhead: number;
	tool: PianoWindowTool;
	onlyCurrent: boolean;
	/** Global preview: gestures may inspect and seek but never edit the document. */
	readOnly: boolean;
	camera: PianoCamera;
	size: SurfaceSize;
	volumeLaneSize: SurfaceSize;
	/** The rows the song's registers cover; the keyboard draws them and dims the rest. */
	span: AxisSpan;
	index: NoteIndex;
	/** Device pixels per CSS pixel both backbuffers are scaled by. */
	dpr: number;
	labels: PianoWindowLabels;
	/** Rows whose note is sounding, with the moment it started and the length of its sample. */
	flashes: Map<number, PianoLight>;
	preview: PianoPreview;
	/** Sensory volume level the lane previews while a drag runs, by note id. */
	volumePreview: Map<number, VolumeLevel>;
}

/** One frame's worth of tiny blocks sharing a fill tone, accumulated into a single path. */
interface BlockBatch {
	path: Path2D;
	fill: string;
	alpha: number;
}

/** The painter: one frame per call, plus the mark that keeps the note-volume lane honest. */
export interface PianoPainter {
	/** Draws the scene and reports whether a lit row still needs the next frame. */
	paint(now: number): boolean;
	/** Marks the note-volume lane stale, so the next frame redraws it. */
	invalidateVolumeLane(): void;
}

export function createPianoPainter(
	canvas: HTMLCanvasElement,
	volumeCanvas: HTMLCanvasElement,
	scene: PianoScene,
): PianoPainter {
	const context = canvas.getContext('2d');
	const volumeContext = volumeCanvas.getContext('2d');
	if (!context) throw new Error('piano view requires a 2d canvas context');
	if (!volumeContext) throw new Error('piano view requires a 2d note-volume context');
	const ctx: CanvasRenderingContext2D = context;
	const volumeCtx: CanvasRenderingContext2D = volumeContext;
	let volumeLaneDirty = true;

	const inFocus = (note: Note): boolean => focuses(scopeOf(scene), note);

	return {
		paint,
		invalidateVolumeLane() {
			volumeLaneDirty = true;
		},
	};

	/** Draws the current scene and reports whether a lit row needs another frame. */
	function paint(now: number): boolean {
		const { size, flashes } = scene;
		for (const [row, light] of flashes) {
			if (spent(light, now)) flashes.delete(row);
		}
		const lights = rowLights(now);
		ctx.setTransform(scene.dpr, 0, 0, scene.dpr, 0, 0);
		ctx.clearRect(0, 0, size.width, size.height);
		ctx.fillStyle = BG;
		ctx.fillRect(0, 0, size.width, size.height);
		ctx.save();
		ctx.beginPath();
		ctx.rect(KEYBOARD_WIDTH, RULER_HEIGHT, size.width - KEYBOARD_WIDTH, gridHeight(size));
		ctx.clip();
		paintRows();
		paintGrid();
		paintOriginShade();
		paintNotes();
		paintPending();
		paintMarquee();
		paintPlayhead();
		ctx.restore();
		paintKeyboard(lights);
		paintRuler();
		paintRegisterDim();
		paintVolumeLane();
		return flashes.size > 0;
	}

	/**
	 * Dims every row outside the song's registers, the way the editor marks the pitch range.
	 *
	 * Only the grid is dimmed: the keyboard stays its own bright reference, so a pitch name can be read
	 * whatever register it falls in. The view itself stays free to scroll anywhere.
	 */
	function paintRegisterDim(): void {
		// The band only exists while the instrument filter is on: with every instrument shown, every
		// row is editable and nothing is dimmed. The filter is what makes a register the subject.
		if (!scene.onlyCurrent) return;
		const { camera, size } = scene;
		const band = registerOf(scene.song, scene.activeInstrument).band;
		const bandTop = clamp(keyToY(camera, band.high), RULER_HEIGHT, size.height);
		const bandBottom = clamp(keyToY(camera, band.low) + camera.pxPerKey, RULER_HEIGHT, size.height);
		const gridLeft = KEYBOARD_WIDTH;
		const gridWide = size.width - gridLeft;
		if (gridWide <= 0) return;
		ctx.save();
		ctx.beginPath();
		ctx.rect(gridLeft, RULER_HEIGHT, gridWide, size.height - RULER_HEIGHT);
		ctx.clip();
		ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
		if (bandTop > RULER_HEIGHT) ctx.fillRect(gridLeft, RULER_HEIGHT, gridWide, bandTop - RULER_HEIGHT);
		if (bandBottom < size.height) ctx.fillRect(gridLeft, bandBottom, gridWide, size.height - bandBottom);
		ctx.restore();
	}

	/** Dims the lead-in left of tick 0: grid, ruler and note-volume lane mark it the same way, under the notes. */
	function paintOriginShade(): void {
		const { camera, size } = scene;
		const x = tickToX(camera, 0);
		if (x <= KEYBOARD_WIDTH) return;
		ctx.fillStyle = ORIGIN_SHADE;
		ctx.fillRect(KEYBOARD_WIDTH, RULER_HEIGHT, Math.min(x, size.width) - KEYBOARD_WIDTH, gridHeight(size));
	}

	/** Alternating key bands over the keyboard axis only; outside it the stage keeps its background. */
	function paintRows(): void {
		const { camera, size } = scene;
		const topKey = Math.ceil(yToKey(camera, RULER_HEIGHT));
		const bottomKey = Math.floor(yToKey(camera, size.height));
		for (let key = topKey; key >= bottomKey; key -= 1) {
			const y = keyToY(camera, key);
			if (y > size.height || y + camera.pxPerKey < RULER_HEIGHT) continue;
			ctx.fillStyle = isBlackKey(key) ? ROW_BLACK : ROW_WHITE;
			ctx.fillRect(KEYBOARD_WIDTH, y, size.width - KEYBOARD_WIDTH, camera.pxPerKey);
			if (camera.pxPerKey < ROW_LINE_MIN_PX) continue;
			ctx.fillStyle = ROW_LINE;
			ctx.fillRect(KEYBOARD_WIDTH, y + camera.pxPerKey - 1, size.width - KEYBOARD_WIDTH, 1);
		}
	}

	/**
	 * Three vertical weights, tick 1px, beat 2px, bar 3px, folded by pixel spacing.
	 *
	 * A level disappears whole once its lines would sit closer than 2rem, and the bar level coarsens
	 * by powers of four when even it is too dense; each surviving level fades in as the zoom opens,
	 * so a zoomed-out grid stays legible instead of turning into a grey wash.
	 */
	function paintGrid(): void {
		const { camera, size, timebase } = scene;
		const ticksPerBar = timebase.ticksPerBar;
		const first = Math.floor(camera.leftTick) - 1;
		const last = Math.ceil(camera.leftTick + gridWidth(size) / camera.pxPerTick) + 1;
		const fade = (step: number): number =>
			Math.min(1, (step * camera.pxPerTick - GRID_MIN_SPACING) / GRID_MIN_SPACING);
		let scale = 1;
		while (ticksPerBar * scale * camera.pxPerTick < GRID_MIN_SPACING && scale < 256) scale *= 4;
		const beatStep = TICKS_PER_BEAT * scale;
		const barStep = ticksPerBar * scale;
		const line = (step: number, width: number, color: string, skip: number): void => {
			if (step * camera.pxPerTick < GRID_MIN_SPACING) return;
			ctx.globalAlpha = fade(step);
			ctx.strokeStyle = color;
			ctx.lineWidth = width;
			ctx.beginPath();
			for (let tick = Math.ceil(first / step) * step; tick <= last; tick += step) {
				if (skip > 0 && tick % skip === 0) continue;
				const x = Math.round(tickToX(camera, tick)) + 0.5;
				if (x < KEYBOARD_WIDTH) continue;
				ctx.moveTo(x, RULER_HEIGHT);
				ctx.lineTo(x, size.height);
			}
			ctx.stroke();
		};
		line(scale, 1, GRID_MINOR, beatStep);
		line(beatStep, 2, GRID_BEAT, barStep);
		line(barStep, 3, GRID_BAR, 0);
		ctx.globalAlpha = 1;
		ctx.lineWidth = 1;
	}

	/** The red playhead, two pixels wide. */
	function paintPlayhead(): void {
		const { camera, size, playhead } = scene;
		const x = Math.round(tickToX(camera, playhead)) + 0.5;
		if (x < KEYBOARD_WIDTH || x > size.width) return;
		ctx.fillStyle = PLAYHEAD;
		ctx.fillRect(x - 1, RULER_HEIGHT, 2, gridHeight(size));
	}

	/**
	 * Paints every visible note block; out-of-scope notes stay visible but dimmed.
	 *
	 * A block too small to carry an outline is accumulated into the frame's batch for its fill tone
	 * and drawn with one fill at the end, so a zoomed-out song costs a few fills instead of one path
	 * and one stroke per note. Larger blocks keep the textured pass with selection and labels.
	 */
	function paintNotes(): void {
		const { camera, index, size } = scene;
		const first = Math.floor(camera.leftTick) - 1;
		const last = Math.ceil(camera.leftTick + gridWidth(size) / camera.pxPerTick) + 1;
		const batches = new Map<string, BlockBatch>();
		const markers: { x: number; y: number; width: number; count: number; alpha: number }[] = [];
		for (const tick of visibleTicks(index, first, last)) {
			const bucket = index.byTick.get(tick);
			if (!bucket) continue;
			const cells = new Map<string, Note[]>();
			for (const note of bucket) {
				if (scene.preview.erased.has(note.id)) continue;
				const row = registerOf(scene.song, note.instrument).rowOf(note);
				const key = `${note.tick}:${row}`;
				const list = cells.get(key) ?? [];
				list.push(note);
				cells.set(key, list);
			}
			for (const group of cells.values()) {
				for (const note of group) paintNote(note, batches);
				if (group.length < 2) continue;
				const marker = multiplicityMarker(group[0], group.length);
				if (marker) markers.push(marker);
			}
		}
		for (const batch of batches.values()) {
			ctx.save();
			ctx.globalAlpha = batch.alpha;
			ctx.fillStyle = batch.fill;
			ctx.fill(batch.path);
			ctx.restore();
		}
		for (const marker of markers) paintMultiplicity(marker);
	}

	/** The pill position for several notes sharing one visible cell. */
	function multiplicityMarker(
		note: Note,
		count: number,
	): { x: number; y: number; width: number; count: number; alpha: number } | null {
		const { camera, preview, selection, size } = scene;
		const moving = preview.moveActive && selection.has(note.id);
		const tick = note.tick + (moving ? preview.dragTick : 0);
		const row = registerOf(scene.song, note.instrument).rowOf(note) + (moving ? preview.dragKey : 0);
		const x = tickToX(camera, tick);
		const y = keyToY(camera, row);
		const width = Math.max(camera.pxPerTick, 4);
		if (x + width < KEYBOARD_WIDTH || x > size.width) return null;
		if (y + camera.pxPerKey < RULER_HEIGHT || y > size.height) return null;
		return { x, y, width, count, alpha: inFocus(note) ? 1 : 0.35 };
	}

	/** Draws a count pill with a stacked-note icon over a cell holding more than one note. */
	function paintMultiplicity(marker: { x: number; y: number; width: number; count: number; alpha: number }): void {
		const { size } = scene;
		const label = String(marker.count);
		ctx.save();
		ctx.globalAlpha = marker.alpha;
		ctx.font = 'bold 9px "Segoe UI", system-ui, sans-serif';
		const iconW = 7;
		const gap = 3;
		const textW = ctx.measureText(label).width;
		const width = Math.max(16, iconW + gap + textW + 5);
		const height = 12;
		const x = clamp(marker.x + marker.width - width, KEYBOARD_WIDTH + 1, size.width - width - 1);
		const y = clamp(marker.y + 1, RULER_HEIGHT + 1, size.height - height - 1);
		ctx.fillStyle = 'rgba(12, 12, 12, 0.85)';
		ctx.fillRect(x, y, width, height);
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
		ctx.lineWidth = 1;
		ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, width - 1), height - 1);
		const ix = x + 4;
		const iy = y + Math.round((height - 7) / 2);
		ctx.strokeStyle = '#f2f2f2';
		ctx.strokeRect(ix + 2.5, iy + 0.5, 4, 4);
		ctx.fillStyle = 'rgba(12, 12, 12, 1)';
		ctx.fillRect(ix + 0.5, iy + 2.5, 4, 4);
		ctx.strokeStyle = '#f2f2f2';
		ctx.strokeRect(ix + 0.5, iy + 2.5, 4, 4);
		ctx.fillStyle = '#f2f2f2';
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		ctx.fillText(label, ix + iconW + gap, y + height / 2 + 0.5);
		ctx.restore();
	}

	/** One textured note block, with the drag preview offset applied to selected notes. */
	function paintNote(note: Note, batches: Map<string, BlockBatch>): void {
		const { camera, preview, selection, size } = scene;
		const moving = preview.moveActive && selection.has(note.id);
		const tick = note.tick + (moving ? preview.dragTick : 0);
		const register = registerOf(scene.song, note.instrument);
		const key = register.rowOf(note) + (moving ? preview.dragKey : 0);
		const x = tickToX(camera, tick);
		const y = keyToY(camera, key);
		const width = Math.max(camera.pxPerTick, 4);
		if (x + width < KEYBOARD_WIDTH || x > size.width) return;
		if (y + camera.pxPerKey < RULER_HEIGHT || y > size.height) return;
		const alpha = volumeLevelAlpha(volumeLevelFromGain(note.gain)) * (inFocus(note) ? 1 : 0.24);
		const blockWidth = Math.max(3, width - 2);
		const blockHeight = Math.max(4, camera.pxPerKey - 2);
		// A note outside its own register keeps its block and goes red even as a sliver, so a
		// zoomed-out view still tells the two apart.
		const illegal = !register.holds(rowOf(key));
		if ((blockWidth < 4 || blockHeight < 4) && !illegal) {
			const batchKey = `${note.instrument}:${alpha}`;
			let batch = batches.get(batchKey);
			if (!batch) {
				batch = { path: new Path2D(), fill: instrumentColor(note.instrument), alpha };
				batches.set(batchKey, batch);
			}
			batch.path.rect(x + 1, y + 1, blockWidth, blockHeight);
			return;
		}
		paintBlock(x, y, width, camera.pxPerKey, note.instrument, key, selection.has(note.id), alpha);
	}

	/** A note block: a flat square, its top highlight, edge and pitch label. */
	function paintBlock(
		x: number,
		y: number,
		width: number,
		height: number,
		instrument: number,
		key: number,
		isSelected: boolean,
		alpha: number,
	): void {
		const bx = x + 1;
		const by = y + 1;
		const bw = Math.max(3, width - 2);
		const bh = Math.max(4, height - 2);
		ctx.save();
		ctx.globalAlpha = alpha;
		ctx.beginPath();
		ctx.rect(bx, by, bw, bh);
		// Out of range is a fill colour, not a badge: a corner dot means overlap, and a badge is lost
		// on a two-pixel sliver while the fill never is.
		const illegal = !registerOf(scene.song, instrument).holds(rowOf(key));
		ctx.fillStyle = illegal ? ILLEGAL_FILL : instrumentColor(instrument);
		ctx.fill();
		ctx.strokeStyle = isSelected ? ACCENT : 'rgba(0, 0, 0, 0.55)';
		ctx.lineWidth = isSelected ? 2 : 1;
		ctx.stroke();
		// The one-pixel top highlight keeps a flat fill reading as a block.
		ctx.globalAlpha = alpha * 0.22;
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(bx + 1, by + 1, Math.max(0, bw - 2), 1);
		ctx.globalAlpha = alpha;
		if (bw >= 22 && bh >= 12) {
			const text = pitchClassLabel(rowOf(key));
			ctx.fillStyle = illegal ? ILLEGAL_TEXT : readableOn(instrumentColor(instrument));
			ctx.textAlign = 'left';
			ctx.textBaseline = 'middle';
			ctx.font = labelFont(ctx, text, bw - 6, bh * 0.34, 8, 16, 'bold');
			ctx.fillText(text, bx + 3, by + bh / 2);
		}
		ctx.restore();
	}

	/** Ghost blocks for the cells the current draw gesture will commit on release. */
	function paintPending(): void {
		const { activeInstrument, camera, preview } = scene;
		for (const placement of preview.pending) {
			const x = tickToX(camera, placement.tick);
			const y = keyToY(camera, placement.key);
			const width = Math.max(camera.pxPerTick, 4);
			// The preview carries the same verdict a committed note would: a row is out of range the
			// moment it is under the cursor, never only after release.
			const illegal = !registerOf(scene.song, activeInstrument).holds(rowOf(placement.key));
			ctx.save();
			ctx.globalAlpha = 0.5;
			ctx.fillStyle = illegal ? ILLEGAL_FILL : instrumentColor(activeInstrument);
			ctx.fillRect(x + 1, y + 1, Math.max(1, width - 2), Math.max(1, camera.pxPerKey - 2));
			ctx.globalAlpha = 1;
			ctx.strokeStyle = illegal ? ILLEGAL_TEXT : ACCENT;
			ctx.lineWidth = 1;
			ctx.setLineDash([3, 2]);
			ctx.strokeRect(x + 1.5, y + 1.5, Math.max(1, width - 3), Math.max(1, camera.pxPerKey - 3));
			ctx.restore();
		}
	}

	/** The additive selection rectangle. */
	function paintMarquee(): void {
		const { marquee } = scene.preview;
		if (!marquee) return;
		ctx.save();
		ctx.fillStyle = 'rgba(111,169,230, 0.16)';
		ctx.strokeStyle = ACCENT;
		ctx.lineWidth = 1;
		ctx.setLineDash([4, 3]);
		ctx.fillRect(marquee.x, marquee.y, marquee.width, marquee.height);
		ctx.strokeRect(marquee.x + 0.5, marquee.y + 0.5, marquee.width, marquee.height);
		ctx.restore();
	}

	/** Rows holding notes at the playhead, so the keyboard mirrors what is sounding. */
	function soundingRows(): Set<number> {
		const rows = new Set<number>();
		for (const note of scene.index.byTick.get(Math.floor(scene.playhead)) ?? []) {
			if (!inFocus(note)) continue;
			rows.add(registerOf(scene.song, note.instrument).rowOf(note));
		}
		return rows;
	}

	/**
	 * Every lit row and its brightness this instant: rows the playhead is sitting on at full, struck
	 * keys on their own envelope.
	 */
	function rowLights(now: number): Map<number, number> {
		const lights = new Map<number, number>();
		for (const row of soundingRows()) lights.set(row, 1);
		if (scene.preview.pressKey !== null) lights.set(scene.preview.pressKey, 1);
		for (const [row, light] of scene.flashes) {
			const level = envelope(light, now);
			if (level > (lights.get(row) ?? 0)) lights.set(row, level);
		}
		return lights;
	}

	/** Tints a key with its note's light. One flat fill, no shading: what changes is the alpha. */
	function paintKeyLight(x: number, y: number, w: number, h: number, level: number, lit: string): void {
		ctx.fillStyle = `rgba(${lit}, ${level.toFixed(3)})`;
		ctx.fillRect(x, y, w, h);
	}

	/** Draws the piano keyboard on the left as real white key faces with black keys on top. */
	function paintKeyboard(lights: ReadonlyMap<number, number>): void {
		const { camera, size } = scene;
		const top = RULER_HEIGHT;
		const height = gridHeight(size);
		const whiteHeight = whiteKeyHeight(camera);
		ctx.save();
		ctx.beginPath();
		ctx.rect(0, top, KEYBOARD_WIDTH, height);
		ctx.clip();

		const low = Math.floor(yToKey(camera, size.height));
		// Rows under the playhead and rows whose note is sounding light up, so the gutter answers
		// the music being heard and shows how long each note lasts.
		const high = Math.ceil(yToKey(camera, RULER_HEIGHT));
		// The gutter is one continuous keyboard down the whole column, like any piano roll;
		// `paintRegisterDim` dims the part of it that lies outside the song's registers.
		ctx.fillStyle = KEY_WHITE;
		ctx.fillRect(0, top, KEYBOARD_WIDTH, height);
		const blockTop = top;
		const blockBottom = size.height;

		const anchor = octaveBottomY(camera, KEY_MAX - pitchClass(KEY_MAX));
		const firstLine = Math.ceil((top - anchor) / whiteHeight) - 1;
		const lastLine = Math.floor((size.height - anchor) / whiteHeight) + 1;
		ctx.fillStyle = KEY_LINE;
		for (let line = firstLine; line <= lastLine; line += 1) {
			const y = Math.round(anchor + line * whiteHeight);
			if (y <= blockTop || y > blockBottom) continue;
			ctx.fillRect(0, y - 1, KEYBOARD_WIDTH, 1);
		}

		ctx.textAlign = 'right';
		ctx.textBaseline = 'middle';
		for (let key = low; key <= high; key += 1) {
			if (isBlackKey(key)) continue;
			const face = keyFaceRect(camera, key);
			if (face.y > size.height || face.y + face.h < top) continue;
			const level = lights.get(key) ?? 0;
			if (level > 0.01) paintKeyLight(0, face.y, KEYBOARD_WIDTH, face.h, level * WHITE_LIT_ALPHA, KEY_LIT);
			// Beyond the song's key range the row is still a key, but it has no pitch to name.
			if (key < KEY_MIN || key > KEY_MAX) continue;
			const text = pitchClassLabel(rowOf(key));
			ctx.font = `${isCKey(key) ? 'bold ' : ''}9px "Segoe UI", system-ui, sans-serif`;
			ctx.fillStyle = KEY_TEXT;
			ctx.fillText(text, KEYBOARD_WIDTH - 5, Math.round(face.y + face.h / 2) + 0.5);
		}

		const blackWidth = blackKeyWidth();
		for (let key = low; key <= high; key += 1) {
			if (!isBlackKey(key)) continue;
			const face = keyBlackRect(camera, key);
			if (face.y > size.height || face.y + face.h < top) continue;
			ctx.fillStyle = KEY_BLACK;
			ctx.fillRect(0, face.y, blackWidth, face.h);
			ctx.fillStyle = KEY_LINE;
			ctx.fillRect(blackWidth - 1, face.y, 1, face.h);
			ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
			ctx.fillRect(0, face.y, Math.max(0, blackWidth - 1), 1);
			if (face.h >= 11 && key >= KEY_MIN && key <= KEY_MAX) {
				const text = pitchClassLabel(rowOf(key));
				ctx.font = '9px "Segoe UI", system-ui, sans-serif';
				ctx.fillStyle = KEY_TEXT_LIGHT;
				ctx.fillText(text, blackWidth - 4, Math.round(face.y + face.h / 2) + 0.5);
			}
			const blackLevel = lights.get(key) ?? 0;
			if (blackLevel > 0.01) paintKeyLight(0, face.y, blackWidth, face.h, blackLevel * BLACK_LIT_ALPHA, BLACK_LIT);
		}

		ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
		ctx.fillRect(KEYBOARD_WIDTH - 1, top, 1, height);
		ctx.restore();
	}

	/** Measure ruler with bar numbers, the view map and the playhead marker. */
	function paintRuler(): void {
		const { camera, labels, playhead, size, song, timebase } = scene;
		const ticksPerBar = timebase.ticksPerBar;
		ctx.fillStyle = RULER_BG;
		ctx.fillRect(0, 0, size.width, RULER_HEIGHT);
		const mapHeight = 4;
		const mapY = RULER_HEIGHT - mapHeight - 4;
		const first = Math.floor(camera.leftTick) - 1;
		const last = Math.ceil(camera.leftTick + gridWidth(size) / camera.pxPerTick) + 1;

		ctx.strokeStyle = RULER_TICK;
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (let tick = Math.ceil(first / ticksPerBar) * ticksPerBar; tick <= last; tick += ticksPerBar) {
			const x = Math.round(tickToX(camera, tick)) + 0.5;
			if (x < KEYBOARD_WIDTH) continue;
			ctx.moveTo(x, 0);
			ctx.lineTo(x, mapY);
		}
		ctx.stroke();

		ctx.font = '10px "Segoe UI", system-ui, sans-serif';
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		ctx.fillStyle = RULER_TEXT;
		const step = rulerBarStep(ticksPerBar);
		const lastBar = Math.floor(last / ticksPerBar);
		for (let bar = Math.ceil(first / ticksPerBar / step) * step; bar <= lastBar; bar += step) {
			const x = Math.round(tickToX(camera, bar * ticksPerBar)) + 0.5;
			if (x < KEYBOARD_WIDTH) continue;
			ctx.fillText(String(bar + 1), x + 3, 10);
		}

		const mapStart = Math.min(0, contentStart(song));
		const originX = tickToX(camera, 0);
		if (originX > KEYBOARD_WIDTH) {
			ctx.fillStyle = ORIGIN_SHADE;
			ctx.fillRect(KEYBOARD_WIDTH, 0, Math.min(originX, size.width) - KEYBOARD_WIDTH, mapY);
		}
		const mapEnd = Math.max(mapStart + 1, contentLength(song));
		const mapWidth = Math.max(1, size.width - KEYBOARD_WIDTH);
		ctx.fillStyle = MAP_TRACK;
		ctx.fillRect(KEYBOARD_WIDTH, mapY, mapWidth, mapHeight);
		const visibleStart = xToTick(camera, KEYBOARD_WIDTH);
		const visibleEnd = xToTick(camera, size.width);
		const from = clamp((visibleStart - mapStart) / (mapEnd - mapStart), 0, 1);
		const to = clamp((visibleEnd - mapStart) / (mapEnd - mapStart), 0, 1);
		ctx.fillStyle = MAP_VIEW;
		ctx.fillRect(KEYBOARD_WIDTH + from * mapWidth, mapY, Math.max(2, (to - from) * mapWidth), mapHeight);
		ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
		ctx.fillRect(KEYBOARD_WIDTH, mapY, 1, mapHeight);
		ctx.fillRect(KEYBOARD_WIDTH + mapWidth - 1, mapY, 1, mapHeight);

		ctx.fillStyle = RULER_BG;
		ctx.fillRect(0, 0, KEYBOARD_WIDTH, RULER_HEIGHT);
		ctx.fillStyle = RULER_TEXT;
		ctx.font = '9px "Segoe UI", system-ui, sans-serif';
		ctx.textAlign = 'center';
		ctx.fillText(labels.measure, KEYBOARD_WIDTH / 2, 10);

		const playheadX = Math.round(tickToX(camera, playhead)) + 0.5;
		if (playheadX >= KEYBOARD_WIDTH && playheadX <= size.width) {
			ctx.fillStyle = PLAYHEAD;
			ctx.beginPath();
			ctx.moveTo(playheadX - 4, 0);
			ctx.lineTo(playheadX + 4, 0);
			ctx.lineTo(playheadX, 7);
			ctx.closePath();
			ctx.fill();
		}
		ctx.textAlign = 'left';
	}

	/** Widest bar number decides how many bars a label may skip. */
	function rulerBarStep(ticksPerBar: number): number {
		const barWidth = ticksPerBar * scene.camera.pxPerTick;
		if (barWidth >= 40) return 1;
		if (barWidth >= 20) return 2;
		if (barWidth >= 10) return 4;
		return 8;
	}

	/** Note-volume lane: a fine stem with a square handle per note. */
	function paintVolumeLane(): void {
		if (!volumeLaneDirty) return;
		volumeLaneDirty = false;
		const { camera, dpr, labels, selection, volumeLaneSize, song, volumePreview } = scene;
		if (volumeLaneSize.width <= 0 || volumeLaneSize.height <= 0) return;
		volumeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
		volumeCtx.clearRect(0, 0, volumeLaneSize.width, volumeLaneSize.height);
		volumeCtx.fillStyle = VOLUME_LANE_BG;
		volumeCtx.fillRect(0, 0, volumeLaneSize.width, volumeLaneSize.height);
		const originX = tickToX(camera, 0);
		if (originX > KEYBOARD_WIDTH) {
			volumeCtx.fillStyle = ORIGIN_SHADE;
			volumeCtx.fillRect(KEYBOARD_WIDTH, 0, Math.min(originX, volumeLaneSize.width) - KEYBOARD_WIDTH, volumeLaneSize.height);
		}

		volumeCtx.fillStyle = VOLUME_LANE_LABEL;
		volumeCtx.font = '9px "Segoe UI", system-ui, sans-serif';
		volumeCtx.textAlign = 'left';
		volumeCtx.textBaseline = 'middle';
		volumeCtx.fillText(labels.noteVolume, 6, 12);

		const top = 18;
		const bottom = Math.max(top + 4, volumeLaneSize.height - 6);
		volumeCtx.strokeStyle = VOLUME_LANE_GRID;
		volumeCtx.beginPath();
		volumeCtx.moveTo(KEYBOARD_WIDTH, bottom - (bottom - top) * 0.5 + 0.5);
		volumeCtx.lineTo(volumeLaneSize.width, bottom - (bottom - top) * 0.5 + 0.5);
		volumeCtx.stroke();

		for (const note of song.notes) {
			if (!inFocus(note)) continue;
			const x = Math.round(tickToX(camera, note.tick)) + 0.5;
			if (x < KEYBOARD_WIDTH || x > volumeLaneSize.width) continue;
			const volumeLevel = volumePreview.get(note.id) ?? volumeLevelFromGain(note.gain);
			const y = bottom - (bottom - top) * clamp(volumeLevel, 0, 1);
			const selected = selection.has(note.id);
			volumeCtx.strokeStyle = selected ? VOLUME_LANE_LINE_SELECTED : VOLUME_LANE_LINE;
			volumeCtx.lineWidth = 1;
			volumeCtx.beginPath();
			volumeCtx.moveTo(x, bottom);
			volumeCtx.lineTo(x, y);
			volumeCtx.stroke();
			volumeCtx.fillStyle = selected ? VOLUME_LANE_HANDLE_SELECTED : VOLUME_LANE_HANDLE;
			volumeCtx.fillRect(x - 2.5, y - 3, 5, 6);
		}

		volumeCtx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
		volumeCtx.beginPath();
		volumeCtx.moveTo(KEYBOARD_WIDTH + 0.5, 0);
		volumeCtx.lineTo(KEYBOARD_WIDTH + 0.5, volumeLaneSize.height);
		volumeCtx.stroke();
	}
}

/** A label font that grows with its cell and shrinks until the text fits the given width. */
function labelFont(
	ctx: CanvasRenderingContext2D,
	text: string,
	maxWidth: number,
	preferred: number,
	min: number,
	max: number,
	weight: string,
): string {
	const font = (size: number): string => `${weight ? `${weight} ` : ''}${size}px "Segoe UI", system-ui, sans-serif`;
	for (let size = Math.min(max, Math.max(min, Math.round(preferred))); size > min; size -= 1) {
		ctx.font = font(size);
		if (ctx.measureText(text).width <= maxWidth) return font(size);
	}
	return font(min);
}

/** Text tone that stays readable on an instrument fill: dark on light hues, light on dark ones. */
function readableOn(fill: string): string {
	const value = Number.parseInt(fill.slice(1), 16);
	const r = (value >> 16) & 255;
	const g = (value >> 8) & 255;
	const b = value & 255;
	const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
	return luminance > 0.58 ? 'rgba(0, 0, 0, 0.8)' : 'rgba(255, 255, 255, 0.94)';
}
