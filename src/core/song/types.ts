/**
 * The document model every layer above the codec shares.
 *
 * The model mirrors the NBS song file closely enough that a round trip never needs a lookup
 * table, while staying flat enough to be edited and indexed without object graphs.
 *
 * Ranges are the NBS wire ranges; anything outside them is a bug in a producer, not a value the
 * editor normalises behind the user's back.
 */

/** Pitch key of a vanilla instrument window, `0`–`87` (F#0 is `0`, A0 is `33` in NBS terms). */
export type Key = number;

/** One note block. Identity is `id`, never the tuple `(tick, layer)`. */
export interface Note {
	id: number;
	/** Absolute position in ticks. */
	tick: number;
	/** Index into `Song.layers`. */
	layer: number;
	/** Instrument id: a vanilla index below `20`, otherwise `20 + slot`. */
	instrument: number;
	/** Pitch key, `0`–`87`. */
	key: Key;
	/** `0`–`100`. */
	velocity: number;
	/** `0`–`200`, `100` is centre. */
	pan: number;
	/** Detune in cents, `-1200`–`1200`. */
	detune: number;
}

/** One track row. The index in `Song.layers` is what notes reference. */
export interface Layer {
	id: number;
	name: string;
	/** `0`–`100`. */
	volume: number;
	/** `0`–`200`, `100` is centre. */
	pan: number;
	locked: boolean;
}

/** A custom instrument slot; vanilla instruments live in the fixed table instead. */
export interface Instrument {
	/** Slot id, `20 + slot`, matching the `instrument` of every note that uses it. */
	id: number;
	name: string;
	/** Sound file name the original NBS referenced. */
	sound: string;
	/** Whether pressing the key plays the sample instead of one block higher. */
	pressKey: boolean;
	/**
	 * Key the sample is tuned to, `0`–`87`.
	 *
	 * This is the format's pitch byte and the only pitch field written back; a semitone offset is
	 * `key - 45`, derived by whoever needs it.
	 */
	key: Key;
}

/** Loop region in NBS terms: the wire stores a start tick and a repeat cap, never an end. */
export interface Loop {
	enabled: boolean;
	/** `0` means unlimited repeats. */
	count: number;
	/** Tick the loop jumps back to; the window always runs to the end of the song. */
	start: number;
}

export interface Song {
	/** NBS file format version this document was read from or will be written as. */
	version: number;
	name: string;
	author: string;
	originalAuthor: string;
	description: string;
	/** Ticks per second. NBS default is `10`. */
	tempo: number;
	/** Beats per bar in the editor's ruler. */
	timeSignature: number;
	/** Song length in ticks, always at least the last note's tick + 1. */
	length: number;
	loop: Loop;
	layers: Layer[];
	notes: Note[];
	instruments: Instrument[];
}

/** Instruments every NBS file can use without declaring them. */
export const VANILLA_INSTRUMENTS = [
	'Harp',
	'Double Bass',
	'Bass Drum',
	'Snare Drum',
	'Click',
	'Guitar',
	'Flute',
	'Bell',
	'Chime',
	'Xylophone',
	'Iron Xylophone',
	'Cow Bell',
	'Didgeridoo',
	'Bit',
	'Banjo',
	'Pling',
	'Copper Horn',
	'Exposed Copper Horn',
	'Weathered Copper Horn',
	'Oxidized Copper Horn',
] as const;

export const VANILLA_INSTRUMENT_COUNT = VANILLA_INSTRUMENTS.length;

/** Lowest and highest key the NBS grid can address. */
export const KEY_MIN = 0;
export const KEY_MAX = 87;

/** Key whose note block plays its sample untouched; every other key is a transposition of it. */
export const KEY_CENTER = 45;

/** Ticks per second a new document starts at, the previous editor's default. */
export const DEFAULT_TEMPO = 20;
export const PAN_CENTER = 100;
export const PAN_MAX = 200;
export const VELOCITY_MAX = 100;
