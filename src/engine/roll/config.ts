/**
 * Roll configuration: the geometry, labels and colour helpers the canvas draws from.
 *
 * Geometry is counted in cells: one tick is one cell wide and one track row is one cell high, so
 * every pixel figure here scales with the desktop/mobile cell size and with zoom. The numbers line
 * up with the CSS chrome around the canvas.
 *
 * All geometry and visual rules are fixed design constants; nothing here reads a store, a global
 * object or localStorage.
 */

import type { Row } from '@/core/music/register';

// ============ Timeline bar geometry ============

/** Height of the progress strip that carries the note minimap. */
export const TIMELINE_BAR_HEIGHT = 28;

/** Height of the ruler that shows tick numbers. */
export const RULER_BAR_HEIGHT = 28;

/** Total top height of the timeline bar (progress strip plus ruler). */
export const TIMELINE_TOTAL_HEIGHT = TIMELINE_BAR_HEIGHT + RULER_BAR_HEIGHT;

/** Everything left of tick 0 lies outside the song; grid, ruler and note-volume lane dim it alike. */
export const ORIGIN_SHADE = 'rgba(0, 0, 0, 0.35)';

/** Device pixel budget of the main canvas: above it the render scale drops by sqrt(budget / display area). */
export const RENDER_PIXEL_BUDGET = 3200000;

/** Input capability check: a narrow viewport or a touch screen gets the mobile cell size. */
export function isMobileViewport(): boolean {
	return window.innerWidth < 768 || 'ontouchstart' in window;
}

/** Canvas geometry at the current viewport and the fixed timeline geometry. */
export interface RollConfig {
	/** Width of one grid cell (tick direction): 32px on desktop, 24px on mobile. */
	cellW: number;
	/** Height of one grid cell (layer direction): 32px on desktop, 24px on mobile. */
	cellH: number;
	/** Width of the left track panel; widens with the longest name. */
	sidePanelWidth: number;
	/** Fixed height of the timeline bar (progress strip plus ruler). */
	timelineHeight: number;
	/** Height of the progress strip that holds the note minimap. */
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

/** Builds a fresh config for the current viewport; the caller owns it, nothing is cached here. */
export function getConfig(): RollConfig {
	const isMobile = isMobileViewport();
	return {
		cellW: isMobile ? 24 : 32,
		cellH: isMobile ? 24 : 32,
		sidePanelWidth: isMobile ? 168 : 260,
		timelineHeight: TIMELINE_TOTAL_HEIGHT,
		progressBarHeight: TIMELINE_BAR_HEIGHT,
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

/** Row to note name with octave number: the row is the sounding pitch, so key 0 is MIDI A0. */
export function pitchClassLabel(row: Row): string {
	const index = (((row + 9) % 12) + 12) % 12;
	return PITCH_LABELS[index] + String(Math.floor((row + 21) / 12) - 1);
}

// ============ Keyboard mapping ============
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

/** '#rgb' / '#rrggbb' → components; a length other than 6/3 is left to parseInt. */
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
