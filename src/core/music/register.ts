/**
 * The register model: one instrument's shift, band, rows and pitch law.
 *
 * A key is the format's own pitch number; a row is where that key lands after the instrument's
 * register shift. The two spaces never mix: rows are asked of an instrument, keys are compared with
 * the vanilla window, and a note is judged by the instrument that plays it, never by the view.
 */

import type { Instrument, Note } from '../song/types';
import { VANILLA_INSTRUMENT_COUNT } from '../song/types';

/** The format's own pitch number for one instrument: 0–87. */
export type PitchKey = number & { readonly __space: 'pitchKey' };

/** A sounding row: a key shifted by its instrument's register, what the grid draws. */
export type Row = number & { readonly __space: 'row' };

/** Read a stored number as a key; the only door into key space. */
export function keyOf(value: number): PitchKey {
	return Math.round(value) as PitchKey;
}

/** Read a grid position as a row; the only door into row space. */
export function rowOf(value: number): Row {
	return Math.round(value) as Row;
}

/** The keys a vanilla note block can sound, F#3 to F#5; the game clamps every other key here. */
export const KEY_WINDOW = { low: 33, high: 57 } as const;

/** Rate of a key at the window's floor; every key doubles or halves per twelve rows. */
const BASE_RATE = 0.5;

/** The game clamps the rate it hands the mixer to `[0.5, 2]`, so a key outside the window sounds like the edge. */
export const RATE_WINDOW = { low: 0.5, high: 2 } as const;

/**
 * Register shift of the built-in instruments, in semitones from the harp.
 *
 * These are the shifts the reference implementation ships, the ones MIDI import substitutes by and
 * the ones a band moves by; a missing entry reads as zero.
 */
const BASE_OFFSETS: Readonly<Record<number, number>> = {
	0: 0, 1: -24, 5: -12, 6: 12, 7: 24, 8: 24, 9: 24, 10: 0,
	11: 12, 12: -24, 13: 0, 14: 0, 15: 0, 16: 0, 17: 0, 18: 0, 19: -12,
};

/** Rows one instrument can play plus its rate law. */
export interface Band {
	readonly low: Row;
	readonly high: Row;
}

/**
 * One instrument's register: everything that depends on which instrument plays a key.
 *
 * A custom instrument declares the key its sample is tuned to, and its shift follows from that, so
 * the model holds for the whole instrument set rather than only the twenty built-ins.
 */
export class Register {
	constructor(
		readonly id: number,
		/** Key a custom sample is tuned to; the built-ins ignore it and use their own table. */
		readonly baseKey: PitchKey = keyOf(KEY_WINDOW.low),
	) {}

	/** Semitones this instrument sits from the harp. */
	get offset(): number {
		if (this.id >= VANILLA_INSTRUMENT_COUNT) return Math.round(this.baseKey) - KEY_WINDOW.low;
		return BASE_OFFSETS[this.id] || 0;
	}

	/** The 25 rows this instrument addresses, in row space. */
	get band(): Band {
		const shift = this.offset;
		return { low: rowOf(KEY_WINDOW.low + shift), high: rowOf(KEY_WINDOW.high + shift) };
	}

	/** The row a key lands on for this instrument. */
	row(key: PitchKey): Row {
		return rowOf(key + this.offset);
	}

	/** The key that lands on a row for this instrument, the inverse of `row`. */
	key(row: Row): PitchKey {
		return keyOf(row - this.offset);
	}

	/** The row one note lands on for this instrument. */
	rowOf(note: Note): Row {
		return this.row(keyOf(note.key));
	}

	/** Whether a key sits inside the window the game plays: the same window for every instrument. */
	playable(key: PitchKey): boolean {
		return key >= KEY_WINDOW.low && key <= KEY_WINDOW.high;
	}

	/** Whether one note sits inside its own instrument's window. */
	playableNote(note: Note): boolean {
		return this.playable(keyOf(note.key));
	}

	/** Whether a row sits inside this instrument's band; the note's instrument decides, never the view. */
	holds(row: Row): boolean {
		const band = this.band;
		return row >= band.low && row <= band.high;
	}

	/** Rate the game gives a key before its own clamp. */
	rate(key: PitchKey): number {
		return pitchRate(key);
	}
}

/** Rate the game gives a key before its own clamp; the law is the key's alone, the instrument adds none. */
export function pitchRate(key: PitchKey): number {
	return BASE_RATE * 2 ** ((key - KEY_WINDOW.low) / 12);
}

/** Clamp a rate into the window the game actually plays. */
export function clampRate(rate: number): number {
	return Math.min(RATE_WINDOW.high, Math.max(RATE_WINDOW.low, rate));
}

/** The register of one instrument id in a pushed table; an unknown id reads as the harp. */
export function registerFrom(table: ReadonlyMap<number, Register>, id: number): Register {
	return table.get(id) ?? table.get(0) ?? new Register(0);
}

type SongLike = { instruments: readonly Instrument[] };
const REGISTERS = new WeakMap<object, Map<number, Register>>();

/** One register per vanilla instrument, the default table before a song supplies its own. */
export function vanillaRegisters(): Map<number, Register> {
	const table = new Map<number, Register>();
	for (let id = 0; id < VANILLA_INSTRUMENT_COUNT; id += 1) table.set(id, new Register(id));
	return table;
}

/** One register per instrument id, built from the song's custom instrument table and cached per song. */
export function registersOf(song: SongLike): Map<number, Register> {
	const cached = REGISTERS.get(song);
	if (cached) return cached;
	const table = new Map<number, Register>();
	for (let id = 0; id < VANILLA_INSTRUMENT_COUNT; id += 1) table.set(id, new Register(id));
	for (const custom of song.instruments) table.set(custom.id, new Register(custom.id, keyOf(custom.key)));
	REGISTERS.set(song, table);
	return table;
}

/** The register of one instrument id; an unknown id reads as the harp. */
export function registerOf(song: SongLike, id: number): Register {
	return registersOf(song).get(id) ?? registersOf(song).get(0)!;
}
