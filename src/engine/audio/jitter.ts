/**
 * Deliberate onset drift, the size and shape of the game's redstone clock.
 *
 * The game fires a note block from redstone, so an onset never lands exactly on the tick it belongs
 * to: a measured take drifts by 1.5–5.5 ms at twenty ticks per second. Playback and export reproduce
 * that drift on purpose, so an exported file sounds like the blocks the song was written for.
 *
 * The offset is a fixed fraction of a tick, drawn from the note's own identity. A faster clock
 * therefore drifts less and a slower clock drifts more, the same document always sounds the same, and
 * two notes sharing a tick do not move together.
 */

/** Timing the offset is drawn from: everything that makes two notes different onsets. */
export interface NoteTiming {
	/** Absolute position in ticks; may be negative. */
	tick: number;
	/** Stable note identity; defaults to zero for callers without one. */
	id?: number;
	/** NBS instrument id. */
	instrument: number;
	/** NBS key. */
	key: number;
}

/**
 * Largest offset, in ticks.
 *
 * A tick is the clock, so this constant is what makes jitter shrink as the clock speeds up: at twenty
 * ticks per second it is 2 ms, a third of the 5.5 ms error a game take showed on the same phrase.
 */
const JITTER_TICKS = 0.04;

/** Offset in seconds by which the onset of `note` is deliberately moved while `ticksPerSecond` runs. */
export function onsetJitter(note: NoteTiming, ticksPerSecond: number): number {
	const tps = Number.isFinite(ticksPerSecond) && ticksPerSecond > 0 ? ticksPerSecond : 0;
	if (tps === 0) return 0;
	return (unit(hashNote(note)) * JITTER_TICKS) / tps;
}

/** Uniform draw in `[-1, 1]` from a 32-bit hash. */
function unit(hashed: number): number {
	return (hashed / 0xffffffff) * 2 - 1;
}

/** Stable 32-bit hash of the fields that identify one onset; FNV-1a over the little-endian fields. */
function hashNote(note: NoteTiming): number {
	let hash = 0x811c9dc5;
	for (const value of [note.tick, note.id ?? 0, note.instrument, note.key]) {
		const word = value | 0;
		for (let shift = 0; shift < 32; shift += 8) {
			hash ^= (word >>> shift) & 0xff;
			hash = Math.imul(hash, 0x01000193);
		}
	}
	return hash >>> 0;
}
