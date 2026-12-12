/**
 * How a note is drawn: the labels on it, the icons on it, and the octave and accidental spelling of
 * the keyboard.
 *
 * These are display preferences, not document data: they never enter the song, the undo history or a
 * `.nbs` file, and two windows may disagree without corrupting anything. They persist under the same
 * keys the previous editor used, so a user moving between the two keeps the settings they chose.
 *
 * The store is the one writer; the canvas reads a snapshot per frame, so a toggle repaints once.
 */

import { signal } from '@preact/signals';

export type SizeStep = 'small' | 'medium' | 'large';
export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** What extra information a note block carries, and where each piece sits. */
export interface NoteDisplayConfig {
	version: number;
	iconSize: SizeStep;
	iconPos: Corner;
	pitchSize: SizeStep;
	pitchColor: string;
	pitchPos: Corner;
	blockSize: SizeStep;
	blockColor: string;
	blockPos: Corner;
	indexSize: SizeStep;
	indexColor: string;
	indexPos: Corner;
	markOutOfRange: boolean;
}

const DISPLAY_VERSION = 3;
const DEFAULT_NOTE_DISPLAY: NoteDisplayConfig = {
	version: DISPLAY_VERSION,
	iconSize: 'small',
	iconPos: 'bottom-right',
	pitchSize: 'small',
	pitchColor: '#ffffff',
	pitchPos: 'top-left',
	blockSize: 'small',
	blockColor: '#ffffff',
	blockPos: 'bottom-left',
	indexSize: 'small',
	indexColor: '#ffffff',
	indexPos: 'top-right',
	markOutOfRange: true,
};

export const noteDisplay = signal<NoteDisplayConfig>(loadNoteDisplay());
/** Whether pitch labels carry their octave, `A4` rather than `A`. */
export const octaveLabels = signal(readFlag('show_octave_labels', true));
/** Whether a note shows how many right-clicks its block needs. */
export const noteClicks = signal(readFlag('noteblock.show_note_clicks', false));
/** Whether a note shows the Minecraft block it stands for. */
export const noteBlockNames = signal(readFlag('noteblock.show_note_block', false));
/** Whether accidentals are spelled flat (`Db`) instead of sharp (`C#`). */
export const flatNotation = signal(readFlag('noteblock.use_flat_notation', false));
/** Grid line opacity, the legacy `grid_opacity` preference (0.25 by default). */
export const gridOpacity = signal(readNumber('grid_opacity', 0.25));

export function setNoteDisplay(patch: Partial<NoteDisplayConfig>): void {
	noteDisplay.value = { ...noteDisplay.value, ...patch, version: DISPLAY_VERSION };
	writeJson('noteblock.note_display', noteDisplay.value);
}

export function setOctaveLabels(on: boolean): void {
	octaveLabels.value = on;
	writeFlag('show_octave_labels', on);
}

export function setNoteClicks(on: boolean): void {
	noteClicks.value = on;
	writeFlag('noteblock.show_note_clicks', on);
}

export function setNoteBlockNames(on: boolean): void {
	noteBlockNames.value = on;
	writeFlag('noteblock.show_note_block', on);
}

export function setGridOpacity(value: number): void {
	gridOpacity.value = Math.min(0.95, Math.max(0, value));
	writeNumber('grid_opacity', gridOpacity.value);
}

export function setFlatNotation(on: boolean): void {
	flatNotation.value = on;
	writeFlag('noteblock.use_flat_notation', on);
}

/** Reads the stored display config, migrating the two earlier size scales onto the current one. */
function loadNoteDisplay(): NoteDisplayConfig {
	const stored = readJson('noteblock.note_display');
	if (!stored) return DEFAULT_NOTE_DISPLAY;
	const config: NoteDisplayConfig = { ...DEFAULT_NOTE_DISPLAY, ...stored };
	if (config.version === DISPLAY_VERSION) return config;
	const shift: Record<string, SizeStep> = { large: 'medium', medium: 'small', small: 'small' };
	for (const key of ['iconSize', 'pitchSize', 'blockSize', 'indexSize'] as const) {
		config[key] = shift[config[key]] ?? config[key];
	}
	config.version = DISPLAY_VERSION;
	writeJson('noteblock.note_display', config);
	return config;
}

function readJson(key: string): Record<string, unknown> | null {
	try {
		const raw = localStorage.getItem(key);
		const parsed: unknown = raw ? JSON.parse(raw) : null;
		return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

function readFlag(key: string, fallback: boolean): boolean {
	try {
		const raw = localStorage.getItem(key);
		return raw === null ? fallback : raw !== '0';
	} catch {
		return fallback;
	}
}

function readNumber(key: string, fallback: number): number {
	try {
		const raw = localStorage.getItem(key);
		const parsed = raw === null ? Number.NaN : Number.parseFloat(raw);
		return Number.isFinite(parsed) ? parsed : fallback;
	} catch {
		return fallback;
	}
}

function writeNumber(key: string, value: number): void {
	try {
		localStorage.setItem(key, String(value));
	} catch {
		// Same trade: the setting may not persist, the session keeps working.
	}
}

function writeJson(key: string, value: unknown): void {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// A full or blocked store costs the preference, never the edit.
	}
}

function writeFlag(key: string, value: boolean): void {
	try {
		localStorage.setItem(key, value ? '1' : '0');
	} catch {
		// Same trade: the setting may not persist, the session keeps working.
	}
}
