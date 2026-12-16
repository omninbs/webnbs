/**
 * The time and stereo maths a song is measured with.
 *
 * A beat is four ticks whatever the time signature, and a bar is a whole number of beats. The ruler,
 * the piano window, the count-in and the exporters read those divisions from here, so one tick lands
 * on the same bar and beat everywhere. Pan and amplitude live in the same layer: see `./pan` for the
 * psychological pan angle and its projection to a stereo panner position, and `./gain` for the
 * linear gain space and the sensory volume law.
 *
 * Values are plain functions of their arguments: nothing reads a song, a store or a clock, so a
 * caller resolves the time signature once and passes it in.
 */

/** Ticks a beat; NBS counts four ticks to the beat regardless of the time signature. */
export const TICKS_PER_BEAT = 4;

/** Beats per bar a song starts at: 4/4, the editor's default ruler. */
export const DEFAULT_TIME_SIGNATURE = 4;

/**
 * Beats a bar holds for a time signature.
 *
 * A fractional signature keeps its whole beats and a missing or non-positive one reads as a single
 * beat, so the bar grid is always at least one beat wide.
 */
export function beatsPerBar(timeSignature: number): number {
	return Math.max(1, Math.floor(timeSignature) || 1);
}

/**
 * Ticks a bar holds for a time signature, at the tick rate the caller measures a beat with.
 *
 * The rate defaults to the NBS four ticks; a caller with its own beat (the compression pass reads
 * one off the song) passes it in, so a bar is the same number of ticks that pass expects.
 */
export function barTicks(timeSignature: number, ticksPerBeat: number = TICKS_PER_BEAT): number {
	return beatsPerBar(timeSignature) * Math.max(1, Math.round(ticksPerBeat));
}

/** The bar grid one document is measured by: every bar, beat and label on a surface comes from it. */
export interface Timebase {
	/** Ticks one bar holds. */
	readonly ticksPerBar: number;
	/** Ticks one beat holds. */
	readonly ticksPerBeat: number;
}

/**
 * Derives the grid once from a song's time signature.
 *
 * A surface is handed this value with the song and reads bars from it, so no painter ever invents a
 * default division the document does not have.
 */
export function timebaseOf(timeSignature: number): Timebase {
	return { ticksPerBar: barTicks(timeSignature), ticksPerBeat: TICKS_PER_BEAT };
}

/** One-based bar a tick falls in; tick 0 opens bar 1. */
export function barAt(timebase: Timebase, tick: number): number {
	return Math.floor(tick / timebase.ticksPerBar) + 1;
}

/** Where a tick sits in the bar grid. */
export interface BarBeat {
	/** One-based bar. */
	bar: number;
	/** One-based beat inside that bar. */
	beat: number;
}

/**
 * Bar and beat of a tick, both one-based.
 *
 * Rounding is a floor, so a tick inside a beat reports the beat it started in. Time runs both ways:
 * a negative tick reports the bar and beat it falls in, with bar numbering continuing below one.
 */
export function barBeat(tick: number, timeSignature: number): BarBeat {
	const ticks = barTicks(timeSignature);
	const position = Math.floor(tick);
	return {
		bar: Math.floor(position / ticks) + 1,
		beat: Math.floor((((position % ticks) + ticks) % ticks) / TICKS_PER_BEAT) + 1,
	};
}

export * from './gain';
export * from './pan';

