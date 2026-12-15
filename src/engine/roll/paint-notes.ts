/**
 * Note, highlight and playhead painter for the roll.
 *
 * Paints the dynamic layer over the static backdrop in the legacy order: the notes of every visible
 * tick (grouped by instrument colour, selection ring, volume alpha, play highlight), the placement
 * and deletion animations, the sustain preview and the find highlight. The playhead line and its
 * triangle are exposed beside it, because the caller decides whether they land in the main canvas
 * (playing) or in the overlay canvas (paused).
 *
 * It reads the roll's note array, index, animation queues and camera methods and writes no document
 * state; the note index is rebuilt only when the roll marks it dirty or hands over a new note array.
 * Display preferences (icon, pitch, block name, click count) are read as optional fields on the roll
 * — the engine may not import the app store — and fall back to the factory values in `config.ts`.
 *
 * The sprites are the legacy ones, loaded once per window with `new Image()` and repainted as they
 * arrive; block maths, colours and text metrics are the legacy figures unchanged.
 */

import { keyOf, registerFrom } from '@/core/music/register';
import { instrumentColor } from '@/core/song/palette';
import { KEY_CENTER, KEY_MAX, KEY_MIN } from '@/core/song/types';
import {
	DEFAULT_NOTE_DISPLAY_CFG,
	NOTE_BLOCK_NAMES,
	noteBlockClicks,
	noteCornerFlags,
	noteIconSize,
	noteTextSize,
	pitchClassLabel,
	type NoteDisplayConfig,
	type PitchLabelOptions,
} from './config';
import type { NoteAnim, Roll, RollNote } from './roll';

// ============ Display state the painter reads ============
/**
 * Fields the painter reads that `Roll` does not declare yet: display preferences and the animation phases of the
 * long-press pulse.
 *
 * The app layer is the only writer of these values; when a field is missing the factory defaults from
 * `config.ts` are used, so the picture does not change until `Roll` grows new fields. The names match the
 * signals in app/store/display.ts, so wiring them up is a plain per-field assignment.
 */
export interface RollPaintState {
	/** Icon/text size, position and colour on a note (Settings → Display → Note display). */
	noteDisplay?: NoteDisplayConfig;
	/** Show the right-click count on a note (noteblock.show_note_clicks). */
	noteClicks?: boolean;
	/** Show the Minecraft block name on a note (noteblock.show_note_block). */
	noteBlockNames?: boolean;
	/** Pitch labels carry the octave number; on by default. */
	octaveLabels?: boolean;
	/** Flat notation (Db/Eb); sharps by default. */
	flatNotation?: boolean;
	/** Brush config: the sustain preview is only painted when `mode === 'sustain'`. */
	brushConfig?: { mode?: string } | null;
	/** Colours of custom instruments (instrument >= 20); the built-in palette is used when absent. */
	customInstrumentColors?: Record<number, string> | null;
	/** Long-press pulse: whether the grow phase is running. */
	_isAnimating?: boolean;
	/** Long-press pulse: holding at the end of the grow phase. */
	_animHoldAtEnd?: boolean;
	/** Long-press pulse: ids of the notes taking part in the scale-up. */
	_animNoteIds?: string[];
	/** Long-press pulse: start time of the grow phase (performance.now). */
	_animStartTime?: number;
	/** Long-press pulse: duration of the grow phase. */
	_animDuration?: number;
	/** Fast duration of the long-press feedback (360ms), taking precedence over `_animDuration`. */
	_lpAnimDuration?: number;
	/** Long-press pulse: whether the shrink phase is running. */
	_animShrinking?: boolean;
	/** Start time of the shrink phase. */
	_shrinkStartTime?: number;
	/** Scale the shrink phase starts from (1.22 by default). */
	_shrinkFromScale?: number;
}

/** Drag preview snapshot (legacy `_dragPreview`): the float preview position and the snapped target cell. */
interface DragPreview {
	baseTick: number;
	baseLayer: number;
	previewTick: number;
	previewLayer: number;
	targetTick: number;
	targetLayer: number;
	keyDelta?: number;
	axis?: 'tick' | 'key' | null;
}

/** Drag origin snapshot (legacy `_dragNoteStart[id]`). */
interface DragOrigin {
	tick: number;
	layer: number;
	key?: number;
}

/** Animation queue item: in the legacy code `NoteAnim` also carried the note snapshot, used to hide the original note and paint its instrument/pitch. */
type AnimQueueItem = NoteAnim & { id?: string; instrument?: number; key?: number };

/** Per-note data one grouped draw needs. */
interface NoteBlockDraw {
	note: RollNote;
	drawX: number;
	drawW: number;
	ny: number;
	isSelected: boolean;
	pitchLabel: string;
	scale: number;
	highlightAlpha: number;
}

// ============ Sprites ============
/** 2D note-block texture, a 12px tile supplied by the operator. */
const NOTE_BLOCK_SPRITE_URL = new URL('../../assets/sprites/spr_block/note_block_12.png', import.meta.url).href;

/** Instrument icons (legacy `static/sprites/spr_instrumenticons/inst_<index>.png`), indexed by instrument number. */
const INSTRUMENT_SPRITE_MODULES = import.meta.glob<string>('../../assets/sprites/spr_instrumenticons/inst_*.png', {
	eager: true,
	query: '?url',
	import: 'default',
});

const INSTRUMENT_SPRITE_URLS: string[] = [];
for (const path of Object.keys(INSTRUMENT_SPRITE_MODULES)) {
	const match = /inst_(\d+)\.png$/.exec(path);
	if (match) INSTRUMENT_SPRITE_URLS[Number(match[1])] = INSTRUMENT_SPRITE_MODULES[path];
}

/** Loaded note sprites: one block texture plus one icon per instrument. */
interface NoteSprites {
	block: HTMLImageElement;
	icons: HTMLImageElement[];
}

let sprites: NoteSprites | null = null;
/** The roll painted last, so a frame can be added once a sprite finishes loading (legacy `img.onload = () => render()`). */
let repaintTarget: Roll | null = null;

/** Gets the note sprites (created and started loading on first call, then shared window-wide). */
function noteSprites(roll: Roll): NoteSprites {
	repaintTarget = roll;
	if (sprites) return sprites;
	const block = new Image();
	block.onload = () => repaintTarget?.requestRender();
	block.src = NOTE_BLOCK_SPRITE_URL;
	const icons: HTMLImageElement[] = [];
	for (let index = 0; index < INSTRUMENT_SPRITE_URLS.length; index++) {
		const url = INSTRUMENT_SPRITE_URLS[index];
		if (!url) continue;
		const icon = new Image();
		icon.onload = () => repaintTarget?.requestRender();
		icon.src = url;
		icons[index] = icon;
	}
	sprites = { block, icons };
	return sprites;
}

/** Whether the image can be drawn directly (the legacy `complete && naturalWidth > 0` test). */
function spriteReady(image: HTMLImageElement | undefined): image is HTMLImageElement {
	return !!image && image.complete && image.naturalWidth > 0;
}

// ============ Reading the display state ============
/** Spelling of the pitch labels: flat switch plus octave numbers (sharps with octave by default). */
function pitchOptions(state: RollPaintState): PitchLabelOptions {
	return { flat: !!state.flatNotation, octave: state.octaveLabels !== false };
}

/** Note display config; the factory defaults apply when nothing is injected. */
function noteDisplayOf(state: RollPaintState): Readonly<NoteDisplayConfig> {
	return state.noteDisplay ?? DEFAULT_NOTE_DISPLAY_CFG;
}

/** Volume opacity: 0 → 0.2, 100 → 1.0; always 1 when the switch is off (legacy `_velocityToOpacity`). */
function velocityToOpacity(roll: Roll, velocity: number): number {
	if (!roll.volumeOpacityEnabled) return 1;
	const value = Math.max(0, Math.min(100, velocity || 0));
	return 0.2 + (value / 100) * 0.8;
}

// ============ Note index ============
/** Note array the index was built from; `setNotesData` swaps in a new array, which is detected even without the dirty flag. */
const indexedNotes = new WeakMap<Roll, RollNote[]>();

/**
 * Rebuilds when the index is dirty or the whole song was swapped (the array reference changed), so the notes of
 * the previous song cannot be painted.
 *
 * The legacy code rebuilt only on `_noteIndexDirty`; this also compares the array reference, because the data
 * entry points on `Roll` currently do not mark the index dirty and a second load would reuse the old index.
 */
function ensureNoteIndex(roll: Roll): void {
	if (!roll._noteIndexDirty && indexedNotes.get(roll) === roll.notes) return;
	roll._rebuildNoteIndex();
	indexedNotes.set(roll, roll.notes);
}

// ============ Entry points ============
/**
 * Paints the note layer: notes → place/delete animations → sustain preview → find highlight.
 *
 * Lyric/audio lane blocks are not here: painting them belongs to the track painters wired up later.
 */
export function paintNotes(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const state = roll as Roll & RollPaintState;
	const art = noteSprites(roll);
	paintNoteBodies(roll, state, art, ctx);
	paintAnimatedNotes(roll, state, art, ctx);
	paintSustainPreview(roll, state, ctx);
	paintFindHighlight(roll, ctx);
}

/**
 * Playhead on the main canvas (drawn during playback, when the overlay is hidden).
 *
 * It only decides position and visibility, the drawing itself is left to `paintPlayheadLine`; nothing is
 * painted while stopped.
 */
export function paintPlayhead(roll: Roll): void {
	if (roll.playheadTick === null || roll.playheadTick === undefined) return;
	const w = roll.displayWidth;
	const pw = roll._editOriginX();
	const displayTick = roll._getDisplayTick();
	const x = playheadDrawX(roll, displayTick);
	if (x < pw || x > w) return;
	paintPlayheadLine(roll, roll.ctx, x);
}

/**
 * Playhead on the overlay (while not playing).
 *
 * Show/hide is handled by the caller first (the first half of the legacy `redrawPlaybackOverlay`); this
 * clears the overlay and paints the playhead, while the playhead mark on the progress bar belongs to the
 * timeline painter.
 */
export function paintPlaybackOverlay(roll: Roll): void {
	const ctx = roll._overlayCtx;
	if (!ctx) return;
	const w = roll.displayWidth;
	const h = roll.displayHeight;
	ctx.clearRect(0, 0, w, h);
	// The playhead stays visible while paused/editing (playheadTick === null means stopped and needs hiding)
	if (roll.playheadTick === null || roll.playheadTick === undefined) return;
	const pw = roll._editOriginX();
	const displayTick = roll._getDisplayTick();
	const x = playheadDrawX(roll, displayTick);
	if (x >= pw && x <= w) paintPlayheadLine(roll, ctx, x);
}

// ============ Notes ============
/** Paints the visible notes (legacy `_drawNotes`): the spatial index walks only visible ticks and strokes are grouped by instrument colour. */
function paintNoteBodies(
	roll: Roll,
	state: RollPaintState,
	art: NoteSprites,
	ctx: CanvasRenderingContext2D,
): void {
	const w = roll.displayWidth;
	const h = roll.displayHeight;
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	const cellW = cfg.cellW * roll._zoomX();
	const cellH = cfg.cellH * roll._zoomY();
	// Note inset (left/right padding in px; 0-16)
	const notePad = Math.max(0, Math.min(16, roll.notePadding || 0));
	const now = performance.now();

	// Drag preview: render whenever a drag is in progress (the notes must follow the pointer smoothly even before crossing a cell)
	const preview = roll._dragPreview as unknown as DragPreview | null;
	const dragActive = !!(preview && roll._isDraggingNote);
	const pitchAxis = roll.verticalAxis === 'pitch';
	const dragAxis = dragActive && preview ? preview.axis ?? null : null;
	const dragDeltaTick = dragActive && preview ? preview.previewTick - preview.baseTick : 0;
	const dragDeltaLayer = dragActive && preview ? preview.previewLayer - preview.baseLayer : 0;
	const dragDeltaKey = dragActive && preview ? preview.keyDelta ?? 0 : 0;
	const origins = roll._dragNoteStart as unknown as Record<string, DragOrigin>;

	// The notes playing a place/delete animation belong to paintAnimatedNotes
	const animTypes: Record<string, string> = {};
	for (const anim of roll._noteAnims as AnimQueueItem[]) {
		if (anim.id !== undefined) animTypes[anim.id] = anim.type;
	}
	const animScale = animationScale(state, now);
	const animNoteSet = animationNoteSet(state);

	// With a translucent info panel the notes are painted all the way to the left edge of the screen (the panel area included)
	const leftClip = roll.trackPanelAlpha < 0.999 ? 0 : pw;
	// Vertical clip: the notes stop at the timeline bar.
	const topClip = cfg.timelineHeight;

	ensureNoteIndex(roll);
	const tickStart = Math.floor((roll.scrollX - pw + leftClip) / cellW);
	const tickEnd = Math.ceil((roll.scrollX + w - pw) / cellW);
	const visited: Record<number, boolean> = {};
	// Batch optimisation: group by colour to cut down on fillStyle switches
	const buckets = new Map<string, NoteBlockDraw[]>();

	for (let tick = tickStart; tick <= tickEnd; tick++) {
		const bucket = roll._notesByTick[tick];
		if (!bucket) continue;
		for (const index of bucket) {
			if (visited[index]) continue;
			visited[index] = true;
			const note = roll.notes[index];
			if (!note) continue;
			if (note.id !== undefined && animTypes[note.id]) continue;

			const isSelected = note.id !== undefined && !!roll.selectedNotes[note.id];

			// Drag preview: selected notes render at the float preview position (the grab point follows the pointer smoothly)
			let drawTick = note.tick;
			let drawLayer = note.layer;
			const origin = isSelected && note.id !== undefined ? origins[note.id] : undefined;
			if (dragActive && origin) {
				if (pitchAxis) {
					drawTick = dragAxis === 'tick' ? origin.tick + dragDeltaTick : origin.tick;
					drawLayer = origin.layer;
				} else {
					drawTick = origin.tick + dragDeltaTick;
					drawLayer = Math.max(0, Math.min(roll.trackCount - 1, origin.layer + dragDeltaLayer));
				}
			}

			const nx = roll._tickToScreen(drawTick);
			const ny = roll._layerToScreen(drawLayer);
			if (nx + cellW < leftClip || nx > w || ny + cellH < topClip || ny > h) continue;

			const color = instrumentColor(note.instrument, { customColors: state.customInstrumentColors });
			const baseKey = typeof note.key === 'number' && note.key >= 0 ? note.key : KEY_CENTER;
			const pitchKey = pitchAxis && dragAxis === 'key' && origin
				? Math.max(KEY_MIN, Math.min(KEY_MAX, (origin.key ?? baseKey) + dragDeltaKey))
				: baseKey;
			const register = registerFrom(roll.registers, note.instrument);
			const animating = !!animNoteSet && note.id !== undefined && !!animNoteSet[note.id];

			// Notes being dragged keep their original size and are never scaled up
			const scale = animating ? animScale : 1;
			const item: NoteBlockDraw = {
				note: note,
				drawX: nx + notePad,
				drawW: Math.max(2, cellW - notePad * 2),
				ny: ny,
				isSelected: isSelected,
				pitchLabel: pitchClassLabel(register.row(keyOf(pitchKey)), pitchOptions(state)),
				scale: scale,
				highlightAlpha: highlightAlphaOf(roll, note, now),
			};
			const list = buckets.get(color);
			if (list) list.push(item);
			else buckets.set(color, [item]);
		}
	}

	for (const [color, items] of buckets) {
		for (const item of items) {
			drawNoteBlock(ctx, roll, state, art, item.drawX, item.ny, item.drawW, cellH, color,
				item.isSelected, item.pitchLabel, item.note, item.scale, item.highlightAlpha);
		}
	}

	// Drag preview: outline the snapped target cell of every selected note (where they land on release)
	if (dragActive && preview) {
		ctx.save();
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
		ctx.lineWidth = 2;
		ctx.setLineDash([4, 3]);
		const targetDeltaTick = preview.targetTick - preview.baseTick;
		const targetDeltaLayer = preview.targetLayer - preview.baseLayer;
		for (const id of Object.keys(roll.selectedNotes)) {
			const origin = origins[id];
			if (!origin) continue;
			const tick = origin.tick + targetDeltaTick;
			const layer = pitchAxis
				? origin.layer
				: Math.max(0, Math.min(roll.trackCount - 1, origin.layer + targetDeltaLayer));
			const tx = roll._tickToScreen(tick);
			const ty = roll._layerToScreen(layer);
			if (tx + cellW < leftClip || tx > w || ty + cellH < topClip || ty > h) continue;
			ctx.strokeRect(tx + 1, ty + 1, cellW - 2, cellH - 2);
		}
		ctx.restore();
	}
}

/** Playback highlight opacity: fades quickly from 0.72 to 0 (the legacy `_playHighlights` progress). */
function highlightAlphaOf(roll: Roll, note: RollNote, now: number): number {
	const highlight = note.id !== undefined ? roll._playHighlights[note.id] : undefined;
	if (!highlight) return 0;
	const progress = Math.min(1, Math.max(0, (now - highlight.startTime) / highlight.duration));
	return (1 - progress) * 0.72;
}

/** Scale of the long-press "select all" pulse: 1 → 1.22 while growing, back to 1 while shrinking (legacy `_getAnimationScale`). */
function animationScale(state: RollPaintState, now: number): number {
	if (state._animShrinking) {
		const t = Math.min(1, (now - (state._shrinkStartTime || 0)) / 160);
		const eased = 1 - Math.pow(1 - t, 3);
		const from = state._shrinkFromScale || 1.22;
		return from + (1 - from) * eased;
	}
	if (!state._isAnimating && !state._animHoldAtEnd) return 1;
	if (state._animHoldAtEnd) return 1.22;
	const elapsed = now - (state._animStartTime || 0);
	// The long-press feedback uses its own fast duration (360ms); other cases fall back to _animDuration
	const duration = state._lpAnimDuration || state._animDuration || 360;
	if (elapsed >= duration) return 1.22;
	const eased = 1 - Math.pow(1 - elapsed / duration, 2.5);
	return 1 + 0.22 * eased;
}

/** Set of note ids scaled by the pulse animation (legacy `_animNoteSet`); null when idle. */
function animationNoteSet(state: RollPaintState): Record<string, boolean> | null {
	const ids = state._animNoteIds;
	if (!(state._isAnimating || state._animHoldAtEnd) || !ids) return null;
	const set: Record<string, boolean> = {};
	for (const id of ids) set[id] = true;
	return set;
}

// ============ Single note block ============
/**
 * Paints one note block (legacy `_drawNoteBlock`): fill + texture + icon + pitch + block name + index.
 *
 * Size, position and colour of each element come from the note display settings; pitches outside the
 * Minecraft range (33-57) are marked in red when that setting is on.
 */
function drawNoteBlock(
	ctx: CanvasRenderingContext2D,
	roll: Roll,
	state: RollPaintState,
	art: NoteSprites,
	x: number,
	y: number,
	w: number,
	h: number,
	color: string,
	isSelected: boolean,
	pitchLabel: string,
	note: RollNote,
	scale: number,
	highlightAlpha: number,
): void {
	const display = noteDisplayOf(state);
	const cx = x + w / 2;
	const cy = y + h / 2;

	ctx.save();
	// The note block draws no shadow at all (fill/texture/icon), so nothing inherited from the outer state leaks in
	ctx.shadowColor = 'rgba(0,0,0,0)';
	ctx.shadowBlur = 0;
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = 0;
	if (scale !== 1) {
		ctx.translate(cx, cy);
		ctx.scale(scale, scale);
		ctx.translate(-cx, -cy);
	}

	// Volume opacity (notes ignore the background opacity; only the volume counts)
	const velocityAlpha = velocityToOpacity(roll, note.velocity);
	if (velocityAlpha < 1) ctx.globalAlpha = velocityAlpha;

	// The note block fills the whole grid cell (a 1px margin keeps neighbours from overlapping)
	const pad = 1;
	const bx = x + pad;
	const by = y + pad;
	const bw = w - pad * 2;
	const bh = h - pad * 2;

	// Fill (instrument colour)
	ctx.fillStyle = color;
	ctx.fillRect(bx, by, bw, bh);

	// Lay the note block sprite texture over it (a single pass, since multiply blending is too expensive on low-end devices)
	if (spriteReady(art.block)) {
		ctx.save();
		ctx.globalAlpha = 0.4;
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(art.block, 0, 0, art.block.naturalWidth, art.block.naturalHeight, bx, by, bw, bh);
		ctx.restore();
	}

	// Instrument icon: nearest-neighbour scaling (no interpolation), with shadows explicitly cleared so nothing leaks in
	if (bw > 14) {
		const iconSize = noteIconSize(display.iconSize, bw);
		const iconFlags = noteCornerFlags(display.iconPos);
		const ix = iconFlags[0] ? (bx + bw - iconSize - 2) : (bx + 2);
		const iy = iconFlags[1] ? (by + bh - iconSize - 2) : (by + 2);
		const icon = art.icons[note.instrument];
		ctx.save();
		ctx.shadowColor = 'rgba(0,0,0,0)';
		ctx.shadowBlur = 0;
		ctx.shadowOffsetX = 0;
		ctx.shadowOffsetY = 0;
		ctx.imageSmoothingEnabled = false;
		ctx.imageSmoothingQuality = 'low';
		if ((typeof note.instrument === 'number' && note.instrument >= 20) || !spriteReady(icon)) {
			// Custom instrument / missing icon: a flat colour square
			ctx.fillStyle = instrumentColor(note.instrument, { customColors: state.customInstrumentColors });
			ctx.fillRect(ix, iy, iconSize, iconSize);
		} else {
			ctx.drawImage(icon, 0, 0, icon.naturalWidth, icon.naturalHeight, ix, iy, iconSize, iconSize);
		}
		ctx.restore();
	}

	// Pitch label (position/size/colour configurable)
	const pitchKeyNum = typeof note.key === 'number' ? note.key : KEY_CENTER;
	if (bw > 12) {
		const labelSize = noteTextSize(display.pitchSize, bw);
		const pitchFlags = noteCornerFlags(display.pitchPos);
		const pitchX = pitchFlags[0] ? (bx + bw - 2) : (bx + 2);
		const pitchY = pitchFlags[1] ? (by + bh - 2) : (by + 2);
		// Marked red outside the Minecraft pitch range (33-57), measured on the row the note sounds on
		const outOfRange = !registerFrom(roll.registers, note.instrument).playable(keyOf(pitchKeyNum));
		const markRange = outOfRange && display.markOutOfRange !== false;
		ctx.font = 'bold ' + labelSize + 'px "Segoe UI", sans-serif';
		ctx.textAlign = pitchFlags[0] ? 'right' : 'left';
		ctx.textBaseline = pitchFlags[1] ? 'bottom' : 'top';
		if (markRange) {
			ctx.strokeStyle = 'rgba(0,0,0,0.8)';
			ctx.lineWidth = 2;
			ctx.strokeText(pitchLabel, pitchX, pitchY);
		}
		ctx.fillStyle = markRange ? '#e60000' : (display.pitchColor || '#ffffff');
		ctx.fillText(pitchLabel, pitchX, pitchY);
	}

	// Block name — its own switch, size/colour/position configurable
	if (state.noteBlockNames && bw > 18) {
		const blockName = NOTE_BLOCK_NAMES[note.instrument] || '';
		if (blockName) {
			const blockSize = noteTextSize(display.blockSize, bw);
			const blockFlags = noteCornerFlags(display.blockPos);
			const blockX = blockFlags[0] ? (bx + bw - 2) : (bx + 2);
			const blockY = blockFlags[1] ? (by + bh - 2) : (by + 2);
			ctx.font = blockSize + 'px "Segoe UI", sans-serif';
			ctx.textAlign = blockFlags[0] ? 'right' : 'left';
			ctx.textBaseline = blockFlags[1] ? 'bottom' : 'top';
			ctx.fillStyle = display.blockColor || 'rgba(255,255,255,0.92)';
			ctx.fillText(blockName, blockX, blockY);
		}
	}

	// Note index (formerly "click count") — its own switch, size/colour/position configurable
	if (state.noteClicks && bw > 16) {
		const clickText = '' + noteBlockClicks(pitchKeyNum);
		const clickSize = noteTextSize(display.indexSize, bw);
		const indexFlags = noteCornerFlags(display.indexPos);
		const indexX = indexFlags[0] ? (bx + bw - 2) : (bx + 2);
		const indexY = indexFlags[1] ? (by + bh - 2) : (by + 2);
		ctx.font = clickSize + 'px "Segoe UI", sans-serif';
		ctx.textAlign = indexFlags[0] ? 'right' : 'left';
		ctx.textBaseline = indexFlags[1] ? 'bottom' : 'top';
		ctx.fillStyle = display.indexColor || 'rgba(255,255,255,0.92)';
		ctx.fillText(clickText, indexX, indexY);
	}

	// Playback highlight: a white overlay fading fast (the note itself stays white, unrelated to the track panel's light band)
	if (highlightAlpha > 0) {
		ctx.save();
		ctx.globalAlpha = highlightAlpha;
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(bx, by, bw, bh);
		ctx.restore();
	}

	// Black border
	ctx.strokeStyle = 'rgba(0,0,0,0.5)';
	ctx.lineWidth = 1;
	ctx.strokeRect(bx, by, bw, bh);

	// Selection highlight
	if (isSelected) {
		ctx.strokeStyle = roll._cfg.selectionBorder;
		ctx.lineWidth = 2;
		ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
	}

	ctx.restore();
}

// ============ Place/delete animations ============
/** Paints the animating notes (legacy `_drawAnimatedNotes`): place bounce, delete grow-and-fade, delete flash. */
function paintAnimatedNotes(
	roll: Roll,
	state: RollPaintState,
	art: NoteSprites,
	ctx: CanvasRenderingContext2D,
): void {
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	const cellW = cfg.cellW * roll._zoomX();
	const cellH = cfg.cellH * roll._zoomY();
	// With a translucent info panel the animating notes also reach the left edge of the screen
	const leftClip = roll.trackPanelAlpha < 0.999 ? 0 : pw;
	// Vertical clip: the notes stop at the timeline bar.
	const topClip = cfg.timelineHeight;
	const now = performance.now();

	for (const anim of roll._noteAnims as AnimQueueItem[]) {
		const progress = Math.min(1, Math.max(0, (now - anim.startTime) / anim.duration));
		const nx = roll._tickToScreen(anim.tick);
		const ny = roll._layerToScreen(anim.layer);
		if (nx + cellW < leftClip || ny + cellH < topClip) continue;

		if (anim.type === 'delete-flash') {
			const eased = easeOutCubic(progress);
			ctx.save();
			ctx.globalAlpha = (1.0 - eased) * 0.6;
			ctx.fillStyle = '#4772b3';
			ctx.fillRect(nx, ny, cellW, cellH);
			ctx.restore();
			continue;
		}

		const color = instrumentColor(anim.instrument ?? 0, { customColors: state.customInstrumentColors });
		const animKey = typeof anim.key === 'number' && anim.key >= 0 ? anim.key : KEY_CENTER;
		const register = registerFrom(roll.registers, anim.instrument ?? 0);
		const animRow = register.row(keyOf(animKey));
		const pitchLabel = pitchClassLabel(animRow, pitchOptions(state));
		const animOutOfRange = !register.playable(keyOf(animKey));

		if (anim.type === 'place') {
			// Place: 0.3 → 1.08 (ease-out-back, a slight bounce at the end) → 1.0
			let placeScale = 0.3 + 0.78 * easeOutBack(progress);
			if (progress > 0.75) {
				placeScale = 1.0 - 0.05 * (1 - easeOutCubic((progress - 0.75) / 0.25));
			}
			drawAnimatedNoteBlock(ctx, art, nx, ny, cellW, cellH, color, pitchLabel, placeScale,
				easeOutCubic(progress), false, animOutOfRange);
		} else if (anim.type === 'delete') {
			// Delete: 1.0 → 1.25 (ease-out) + alpha 1.0 → 0 (ease-in)
			const eased = easeOutCubic(progress);
			drawAnimatedNoteBlock(ctx, art, nx, ny, cellW, cellH, color, pitchLabel, 1.0 + 0.25 * eased,
				1.0 - eased, true, animOutOfRange);
		}
	}
}

/** Easing: cubic ease-out. */
function easeOutCubic(t: number): number {
	return 1 - Math.pow(1 - t, 3);
}

/** Easing: ease-out-back (a slight soft bounce at the end of the place animation). */
function easeOutBack(t: number): number {
	const c1 = 1.70158;
	const c3 = c1 + 1;
	return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/** Paints an animating note block (legacy `_drawNoteBlockAnim`): a fixed small pitch label, unaffected by the note display settings. */
function drawAnimatedNoteBlock(
	ctx: CanvasRenderingContext2D,
	art: NoteSprites,
	x: number,
	y: number,
	w: number,
	h: number,
	color: string,
	pitchLabel: string,
	scale: number,
	alpha: number,
	isDelete: boolean,
	outOfRange: boolean,
): void {
	ctx.save();
	ctx.shadowColor = 'rgba(0,0,0,0)';
	ctx.shadowBlur = 0;
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = 0;
	ctx.globalAlpha = alpha;
	const cx = x + w / 2;
	const cy = y + h / 2;
	ctx.translate(cx, cy);
	ctx.scale(scale, scale);
	ctx.translate(-cx, -cy);

	const pad = 1;
	const bx = x + pad;
	const by = y + pad;
	const bw = w - pad * 2;
	const bh = h - pad * 2;

	// Fill
	ctx.fillStyle = color;
	ctx.fillRect(bx, by, bw, bh);

	// Texture (a single pass, since multiply blending is too expensive on low-end devices)
	if (spriteReady(art.block)) {
		ctx.globalAlpha = alpha * 0.4;
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(art.block, 0, 0, art.block.naturalWidth, art.block.naturalHeight, bx, by, bw, bh);
	}

	// Pitch label in the top-left; outside the standard range it gets a dark outline + red text (cheaper than shadowBlur)
	ctx.globalAlpha = alpha;
	if (bw > 12) {
		const labelSize = Math.max(7, Math.min(bw * 0.35, 11));
		ctx.font = 'bold ' + labelSize + 'px "Segoe UI", sans-serif';
		ctx.textAlign = 'left';
		ctx.textBaseline = 'top';
		if (outOfRange) {
			ctx.strokeStyle = 'rgba(0,0,0,0.8)';
			ctx.lineWidth = 2;
			ctx.strokeText(pitchLabel, bx + 2, by + 2);
			ctx.fillStyle = '#e60000';
		} else {
			ctx.fillStyle = '#ffffff';
		}
		ctx.fillText(pitchLabel, bx + 2, by + 2);
	}

	// Border
	if (isDelete) {
		ctx.strokeStyle = 'rgba(71,114,179,' + alpha + ')';
		ctx.lineWidth = 2;
	} else {
		ctx.strokeStyle = 'rgba(0,0,0,' + (alpha * 0.5) + ')';
		ctx.lineWidth = 1;
	}
	ctx.strokeRect(bx, by, bw, bh);

	ctx.restore();
}

// ============ Sustain preview / find highlight ============
/** Paints the sustain placement preview (legacy `_drawSustainPreview`): translucent blocks, multiplied by the volume opacity. */
function paintSustainPreview(roll: Roll, state: RollPaintState, ctx: CanvasRenderingContext2D): void {
	const cells = roll._hoverSustainCells;
	if (!cells || cells.length === 0) return;
	if (roll.currentTool !== 'brush' && roll.currentTool !== 'default') return;
	if (!state.brushConfig || state.brushConfig.mode !== 'sustain') return;
	const cfg = roll._cfg;
	const w = roll.displayWidth;
	const h = roll.displayHeight;
	const cellW = cfg.cellW * roll._zoomX();
	const cellH = cfg.cellH * roll._zoomY();
	const pw = roll._currentPanelWidth;
	for (const cell of cells) {
		const sx = roll._tickToScreen(cell.tick);
		const sy = roll._layerToScreen(cell.layer);
		if (sx + cellW < pw || sx > w || sy + cellH < cfg.timelineHeight || sy > h) continue;
		const alpha = 0.35 * velocityToOpacity(roll, cell.velocity);
		ctx.fillStyle = 'rgba(153,198,255,' + alpha.toFixed(3) + ')';
		ctx.fillRect(sx + 1, sy + 1, Math.max(1, cellW - 2), Math.max(1, cellH - 2));
	}
}

/** Paints the find overlay: a highlight on the currently matched note (legacy `_drawFindHighlight`). */
function paintFindHighlight(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const id = roll._findHighlightId;
	if (id === null || id === undefined) return;
	const note = roll.notes.find((candidate) => candidate.id === id);
	if (!note) return;
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	const w = roll.displayWidth;
	const h = roll.displayHeight;
	const cellW = cfg.cellW * roll._zoomX();
	const cellH = cfg.cellH * roll._zoomY();
	const x = roll._tickToScreen(note.tick);
	const y = roll._layerToScreen(note.layer);
	if (x + cellW < pw || x > w || y + cellH < cfg.timelineHeight || y > h) return;
	ctx.save();
	ctx.fillStyle = 'rgba(255,190,51, 0.25)';
	ctx.fillRect(x + 1, y + 1, cellW - 2, cellH - 2);
	ctx.strokeStyle = 'rgba(255,190,51, 0.95)';
	ctx.lineWidth = 2;
	ctx.strokeRect(x + 1, y + 1, cellW - 2, cellH - 2);
	ctx.restore();
}

// ============ Playhead ============
/** Screen x of the playhead: pinned at the left third while centred follow is locked, the real position otherwise (legacy `_playheadDrawX`). */
function playheadDrawX(roll: Roll, tick: number): number {
	const w = roll.displayWidth;
	const pw = roll._editOriginX();
	const cellW = roll._cfg.cellW * roll._zoomX();
	const real = tick * cellW - roll.scrollX + pw;
	if (!(cellW > 0) || !roll.isPlaying) return real;
	if (roll._playbackViewHold || roll._playbackReturnRAF) return real;
	const follow = roll._followState();
	if (!follow.centered) return real;
	// Same quantisation and clamping rules as _followScrollTarget
	const target = (follow.mode === 'tick' ? Math.floor(tick) : tick) * cellW - (w - pw) / 3;
	if (target < roll._getMinScrollX() || target > roll._getMaxScrollX()) return real;
	return pw + (w - pw) / 3;
}

/** Playhead line + triangle (shared by the main canvas and the overlay, mirrored for the top/bottom layouts). */
function paintPlayheadLine(roll: Roll, ctx: CanvasRenderingContext2D, x: number): void {
	if (!Number.isFinite(x)) return;
	const top = roll.timelineAtBottom ? roll._editAreaTop() : roll._baseTimelineHeight;
	const bottom = roll.timelineAtBottom ? roll._editAreaBottom() : roll.displayHeight;
	ctx.save();
	ctx.strokeStyle = '#4772b3';
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(x, top);
	ctx.lineTo(x, bottom);
	ctx.stroke();
	// Bright companion line (fakes a glow without the shadow cost)
	ctx.strokeStyle = 'rgba(240,64,64, 0.4)';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(x - 1, top);
	ctx.lineTo(x - 1, bottom);
	ctx.stroke();
	// Triangle: it points down in the bottom layout and up in the top layout (mirrored)
	ctx.fillStyle = '#4772b3';
	ctx.beginPath();
	ctx.moveTo(x, top);
	if (roll.timelineAtBottom) {
		ctx.lineTo(x - 6, top + 8);
		ctx.lineTo(x + 6, top + 8);
	} else {
		ctx.lineTo(x - 6, top - 8);
		ctx.lineTo(x + 6, top - 8);
	}
	ctx.closePath();
	ctx.fill();
	ctx.restore();
}
