/**
 * The track document model every layer above the codec shares.
 *
 * Tracks own multisets of notes and clip references; layers never enter the document and are
 * derived by the track formatter on demand. Pan is a psychological angle in radians (-pi..pi) and
 * amplitude is a linear gain in 0..1, owned by `core/music/pan` and `core/music/gain`.
 */

import type { Gain } from '../music/gain';
import type { PanAngle } from '../music/pan';

/** Pitch key of a vanilla instrument window, `0`-`87` (F#0 is `0`, A0 is `33` in NBS terms). */
export type Key = number;

/** One note inside a track's multiset. Identity is `id`, never its position. */
export interface Note {
	id: number;
	/** Track-local position in ticks; negative and fractional values are legal. */
	tick: number;
	/** Instrument id: a vanilla index below `20`, otherwise `20 + slot`. */
	instrument: number;
	/** Pitch key, `0`-`87`. */
	key: Key;
	/** Linear amplitude gain, `0` silence to `1` unity. */
	gain: Gain;
	/** Psychological pan angle in radians: 0 front, -pi/2 hard left, pi/2 hard right, +/-pi behind. */
	pan: PanAngle;
	/** Detune in cents, `-1200`-`1200`. */
	detune: number;
}

/** One placed reference to another track; its span is derived from the source extent. */
export interface Clip {
	id: number;
	/** Track-local tick where the source track's tick 0 lands. */
	tick: number;
	/** Id of the referenced source track. */
	source: number;
}

/** One logical voice with a multiset of notes and clips. */
export interface Track {
	id: number;
	name: string;
	/** Linear amplitude gain, `0` silence to `1` unity. */
	gain: Gain;
	/** Psychological pan angle in radians: 0 front, -pi/2 hard left, pi/2 hard right, +/-pi behind. */
	pan: PanAngle;
	/** Whether the track and everything nested under it is silent. */
	muted: boolean;
	/** Whether the track is part of the global arrangement; hidden tracks are templates. */
	exposed: boolean;
	notes: Note[];
	clips: Clip[];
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
	 * Key the sample is tuned to, `0`-`87`.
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
	tracks: Track[];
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
/** Wire range of the song tempo, which `.nbs` stores in hundredths. */
export const TEMPO_MIN = 0.01;
export const TEMPO_MAX = 655.35;
