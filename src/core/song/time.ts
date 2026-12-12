/**
 * Bar and beat positions derived from a tick.
 *
 * The document counts ticks, while the status bar and the inspector report where the playhead is;
 * that division happens here once, so every readout of one position agrees.
 *
 * A bar holds `timeSignature` beats, and bars and beats are one-based. Rounding is a floor, so a
 * tick inside a beat reports the beat it started in, and a negative tick clamps to the song start.
 */

/** Ticks a beat; NBS counts four ticks to the beat regardless of the time signature. */
export const TICKS_PER_BEAT = 4;

/** Where a tick sits in the bar grid. */
export interface BarBeat {
	/** One-based bar. */
	bar: number;
	/** One-based beat inside that bar. */
	beat: number;
}

export function barBeat(tick: number, timeSignature: number): BarBeat {
	const beatsPerBar = Math.max(1, Math.floor(timeSignature) || 1);
	const ticksPerBar = beatsPerBar * TICKS_PER_BEAT;
	const position = Math.max(0, tick);
	return {
		bar: Math.floor(position / ticksPerBar) + 1,
		beat: Math.floor((position % ticksPerBar) / TICKS_PER_BEAT) + 1,
	};
}
