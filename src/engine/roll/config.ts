/**
 * Roll configuration: the geometry, labels and colour helpers the canvas draws from.
 *
 * Geometry is counted in cells: one tick is one cell wide and one track row is one cell high, so
 * every pixel figure here scales with the desktop/mobile cell size and with zoom. The numbers are
 * the legacy editor's, unchanged, because the canvas has to line up with the CSS chrome around it.
 *
 * Display settings are plain functions of their input: the caller resolves a stored preference and
 * passes it in, so nothing here reads a store, a global object or localStorage.
 */

import { KEY_WINDOW } from '@/core/music/register';
import type { Row } from '@/core/music/register';

// ============ Timeline bar height levels ============
// "Timeline bar view height" setting: small (current size, default) / medium / large
export const TIMELINE_BAR_HEIGHTS = { small: 28, medium: 48, large: 72 } as const;
export type TimelineBarLevel = keyof typeof TIMELINE_BAR_HEIGHTS;

/** Height of the ruler that shows tick numbers; fixed. */
export const RULER_BAR_HEIGHT = 28;

/** Everything left of tick 0 lies outside the song; grid, ruler and velocity lane dim it alike. */
export const ORIGIN_SHADE = 'rgba(0, 0, 0, 0.35)';

/** Device pixel budget of the main canvas: above it the render scale drops by √(budget / display area). */
export const RENDER_PIXEL_BUDGET = 3200000;

/** Current timeline bar level (process-wide, like the legacy `gTimelineBarLevel`, shared by every roll). */
let timelineBarLevel: TimelineBarLevel = 'small';
/** Current timeline bar height (px), derived from the level. */
let timelineBarHeight: number = TIMELINE_BAR_HEIGHTS.small;

/** The current "timeline bar view height" level. */
export function getTimelineBarLevel(): TimelineBarLevel {
	return timelineBarLevel;
}

/** Current timeline bar height (px): the height of the progress/navigation strip. */
export function getTimelineBarHeight(): number {
	return timelineBarHeight;
}

/**
 * Sets the "timeline bar view height": 'small' (default) / 'medium' / 'large'.
 *
 * An invalid level falls back to 'small', as in the legacy editor; the normalised level is returned
 * so the caller can update its own configuration.
 */
export function setTimelineBarLevel(level: TimelineBarLevel): TimelineBarLevel {
	const next: TimelineBarLevel = TIMELINE_BAR_HEIGHTS[level] ? level : 'small';
	timelineBarLevel = next;
	timelineBarHeight = TIMELINE_BAR_HEIGHTS[next];
	return next;
}

/** Input capability check: a narrow viewport or a touch screen gets the mobile cell size. */
export function isMobileViewport(): boolean {
	return window.innerWidth < 768 || 'ontouchstart' in window;
}

/** Canvas geometry; `timelineHeight` and `progressBarHeight` follow the timeline level and position. */
export interface RollConfig {
	/** Width of one grid cell (tick direction): 32px on desktop, 24px on mobile. */
	cellW: number;
	/** Height of one grid cell (layer direction): 32px on desktop, 24px on mobile. */
	cellH: number;
	/** Width of the left track panel (Layer / M / S / ☒); widens with the longest name. */
	sidePanelWidth: number;
	/** Total top height (navigation bar + ruler); 0 while the timeline sits at the bottom. */
	timelineHeight: number;
	/** Navigation bar height (holds the note minimap; adjustable in settings). */
	progressBarHeight: number;
	/** Long-press delay: 0.6s. */
	longPressDelay: number;
	doubleTapDelay: number;
	defaultZoom: number;
	gridLineColor: string;
	gridBeatColor: string;
	selectionColor: string;
	selectionBorder: string;
}

/** Builds a fresh config for the current viewport and timeline level; the caller owns it, nothing is cached here. */
export function getConfig(): RollConfig {
	const isMobile = isMobileViewport();
	return {
		cellW: isMobile ? 24 : 32,
		cellH: isMobile ? 24 : 32,
		sidePanelWidth: isMobile ? 168 : 260,
		timelineHeight: timelineBarHeight + RULER_BAR_HEIGHT,
		progressBarHeight: timelineBarHeight,
		longPressDelay: 600,
		doubleTapDelay: 300,
		defaultZoom: isMobile ? 1.2 : 1.0,
		gridLineColor: 'rgba(255,255,255,0.06)',
		gridBeatColor: 'rgba(255,255,255,0.12)',
		selectionColor: 'rgba(71,114,179,0.25)',
		selectionBorder: '#4772b3',
	};
}

// ============ Pitch labels ============
// NBS key 0 is MIDI A0; labels must use the MIDI pitch class, not key % 12.
/** Sharp note names. */
export const PITCH_LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
/** Flat note names. */
export const PITCH_LABELS_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** Display options of the pitch label; defaults to sharps plus the octave number, matching the editor defaults. */
export interface PitchLabelOptions {
	/** Use flat spellings (Db/Eb/...). */
	readonly flat?: boolean;
	/** Append the octave number (e.g. A4/C5). */
	readonly octave?: boolean;
}

/** Row → note name (+ octave number): the row is the sounding pitch, so key 0 is MIDI A0. */
export function pitchClassLabel(row: Row, options: PitchLabelOptions = {}): string {
	const index = (((row + 9) % 12) + 12) % 12;
	const names = options.flat ? PITCH_LABELS_FLAT : PITCH_LABELS;
	const octave = options.octave === undefined ? true : options.octave;
	return names[index] + (octave ? String(Math.floor((row + 21) / 12) - 1) : '');
}

// ============ Note display config (settings → display → note display) ============
/** Level semantics: "small" is the legacy "medium" size; medium/large both shift one level up. */
export type NoteSizeLevel = 'small' | 'medium' | 'large';
/** Corner anchors of the text/icons drawn on a note. */
export type NoteCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** Size, corner and colour of a note's icon/text; `v` is the migration version. */
export interface NoteDisplayConfig {
	v: number;
	iconSize: NoteSizeLevel;
	iconPos: NoteCorner;
	pitchSize: NoteSizeLevel;
	pitchColor: string;
	pitchPos: NoteCorner;
	blockSize: NoteSizeLevel;
	blockColor: string;
	blockPos: NoteCorner;
	indexSize: NoteSizeLevel;
	indexColor: string;
	indexPos: NoteCorner;
	markOutOfRange: boolean;
}

/** Version of the current note display config; older files are migrated once on load by shifting the levels. */
export const NOTE_DISPLAY_VERSION = 3;

/** Factory values of the note display config. */
export const DEFAULT_NOTE_DISPLAY_CFG: Readonly<NoteDisplayConfig> = {
	v: NOTE_DISPLAY_VERSION,
	iconSize: 'small', iconPos: 'bottom-right',
	pitchSize: 'small', pitchColor: '#ffffff', pitchPos: 'top-left',
	blockSize: 'small', blockColor: '#ffffff', blockPos: 'bottom-left',
	indexSize: 'small', indexColor: '#ffffff', indexPos: 'top-right',
	markOutOfRange: true,
};

/** A writable copy of the factory note display config. */
export function createNoteDisplayConfig(): NoteDisplayConfig {
	return { ...DEFAULT_NOTE_DISPLAY_CFG };
}

/**
 * Merges a stored note display config.
 *
 * Only known fields are read; when the stored version is not the current one, the levels are
 * migrated (v1/v2 → v3: the old "medium" counts as "small", every *Size level shifts down one) so
 * an old file keeps its visual sizes. The result carries the current version.
 */
export function mergeNoteDisplayConfig(stored: unknown): NoteDisplayConfig {
	const next = createNoteDisplayConfig();
	if (!stored || typeof stored !== 'object') return next;
	const patch = stored as Partial<NoteDisplayConfig> & Record<string, unknown>;
	const writable = next as unknown as Record<string, unknown>;
	for (const key of Object.keys(next) as (keyof NoteDisplayConfig)[]) {
		const value = patch[key];
		if (value !== undefined && value !== null) writable[key] = value;
	}
	if (patch.v !== NOTE_DISPLAY_VERSION) {
		const shift: Record<string, NoteSizeLevel> = { large: 'medium', medium: 'small', small: 'small' };
		next.iconSize = shift[next.iconSize] ?? next.iconSize;
		next.pitchSize = shift[next.pitchSize] ?? next.pitchSize;
		next.blockSize = shift[next.blockSize] ?? next.blockSize;
		next.indexSize = shift[next.indexSize] ?? next.indexSize;
		next.v = NOTE_DISPLAY_VERSION;
	}
	return next;
}

/** Corner anchor → [right-aligned?, bottom-aligned?]; the painter switches textAlign / textBaseline on it. */
export function noteCornerFlags(corner: NoteCorner): [boolean, boolean] {
	return [
		corner === 'top-right' || corner === 'bottom-right',
		corner === 'bottom-left' || corner === 'bottom-right',
	];
}

/** Text size for a level: scaled with the note block width, small = 0.30×/12px cap, medium = 0.40×/16px, large = 0.52×/22px. */
export function noteTextSize(mode: NoteSizeLevel, blockWidth: number): number {
	const factor = mode === 'large' ? 0.52 : (mode === 'small' ? 0.30 : 0.40);
	const max = mode === 'large' ? 22 : (mode === 'small' ? 12 : 16);
	return Math.max(6, Math.min(blockWidth * factor, max));
}

/** Instrument icon edge length for a level: same level semantics as the text, floored at 5px. */
export function noteIconSize(mode: NoteSizeLevel, blockWidth: number): number {
	const factor = mode === 'large' ? 0.50 : (mode === 'small' ? 0.28 : 0.38);
	const max = mode === 'large' ? 24 : (mode === 'small' ? 12 : 18);
	return Math.max(5, Math.min(blockWidth * factor, max));
}

// ============ Minecraft blocks and keyboard mapping ============
/** Standard Minecraft note block names (NBS instrument 0~19) as block ids, translated where they are drawn; the order must match the instrument index exactly. */
export const NOTE_BLOCK_NAMES = [
	'block.dirt', 'block.oakPlanks', 'block.stone', 'block.sand', 'block.glass', 'block.wool', 'block.clay', 'block.gold', 'block.packedIce', 'block.boneBlock',
	'block.iron', 'block.soulSand', 'block.pumpkin', 'block.emerald', 'block.hayBale', 'block.glowstone',
	'block.copper', 'block.exposedCopper', 'block.weatheredCopper', 'block.oxidizedCopper',
] as const;

/** Note block right-click count (0~23): one level per semitone from the base key, wrapping. */
export function noteBlockClicks(pitchKey: number): number {
	if (typeof pitchKey !== 'number' || !Number.isFinite(pitchKey)) return 0;
	return ((pitchKey - KEY_WINDOW.low) % 24 + 24) % 24;
}

/** Keyboard piano mapping: NBS key → keyboard key name. */
export const KEY_LABELS: Readonly<Record<number, string>> = {
	36: 'Z', 37: 'S', 38: 'X', 39: 'D', 40: 'C', 41: 'V', 42: 'G', 43: 'B', 44: 'H', 45: 'N', 46: 'J', 47: 'M',
	48: 'Q', 49: '2', 50: 'W', 51: '3', 52: 'E', 53: 'R', 54: '5', 55: 'T', 56: '6', 57: 'Y', 58: '7', 59: 'U',
	60: 'I', 61: '9', 62: 'O', 63: '0', 64: 'P', 65: '[', 66: '=', 67: ']',
};

// ============ Colour utilities ============
/** 8-bit colour components. */
export interface Rgb {
	r: number;
	g: number;
	b: number;
}

/** '#rgb' / '#rrggbb' → components; a length other than 6/3 is left to parseInt, as the legacy editor did. */
export function hexToRgb(hex: string): Rgb {
	let h = hex.replace('#', '');
	if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
	const num = parseInt(h, 16);
	return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

/** Components → 'rgb(r,g,b)', clamped to 0~255 first. */
export function rgbToStr(r: number, g: number, b: number): string {
	return 'rgb(' + Math.round(Math.max(0, Math.min(255, r))) + ','
		+ Math.round(Math.max(0, Math.min(255, g))) + ','
		+ Math.round(Math.max(0, Math.min(255, b))) + ')';
}

/** Multiplies a colour by a brightness factor, for hover/press/mute derived colours. */
export function multiplyColor(hex: string, factor: number): string {
	const c = hexToRgb(hex);
	return rgbToStr(c.r * factor, c.g * factor, c.b * factor);
}

/** Clamps a number (min <= v <= max, out of range or not a number falls back to `fallback`) and rounds it. */
export function clampInt(v: number, min: number, max: number, fallback: number): number {
	let value = v;
	if (typeof value !== 'number' || Number.isNaN(value)) value = fallback;
	return Math.max(min, Math.min(max, Math.round(value)));
}
