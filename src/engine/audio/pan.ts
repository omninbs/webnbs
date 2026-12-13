/**
 * Stereo placement of one note, in the units a `StereoPannerNode` takes.
 *
 * NBS pan runs `0`–`200` around a centre of `100`, while the node takes `-1`–`1`. The node spreads a
 * mono voice with the same equal-power law the game's mixer uses, so the level needs no correction: a
 * centred note carries the sample's amplitude on both sides, exactly as the game's mono source does.
 */

/** Node position for a document pan value. */
export function panPosition(pan: number): number {
	return Math.max(-1, Math.min(1, (pan - 100) / 100));
}
