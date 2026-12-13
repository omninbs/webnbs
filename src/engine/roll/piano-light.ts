/**
 * The light a keyboard row shows after a note strikes it: how bright it is at any moment, and when
 * it is spent.
 *
 * The shape follows the sound rather than the transport: a strike rises at once, dims while the
 * sample rings, and falls dark when it ends. A repeat grows from the level the row already showed,
 * so a fast passage pulses instead of flickering to black between hits.
 */

/** A row that is sounding: when it was struck, how long the sample rings, and how bright it began. */
export interface PianoLight {
	/** Moment of the strike, in milliseconds on the frame clock. */
	start: number;
	/** Milliseconds the sample rings from `start`. */
	hold: number;
	/** Level the row already showed at the strike, so a repeat grows from where it was. */
	from: number;
}

/** How fast a struck key reaches full brightness: quick, but seen as a rise and not a jump. */
const ATTACK_MS = 32;
/** Brightness a key has settled to when its sample ends, so the final fall is never a cliff. */
const SUSTAIN_FLOOR = 0.26;
/** How long a key takes to fall dark once its sample has ended. */
export const RELEASE_MS = 240;

/** The brightness of a struck key at `now`, from the strike through the ring to the final fall. */
export function envelope(light: PianoLight, now: number): number {
	const elapsed = now - light.start;
	if (elapsed <= 0) return light.from;
	if (elapsed < ATTACK_MS) {
		return light.from + (1 - light.from) * (1 - (1 - elapsed / ATTACK_MS) ** 3);
	}
	if (elapsed <= light.hold) {
		const ring = (elapsed - ATTACK_MS) / Math.max(1, light.hold - ATTACK_MS);
		return SUSTAIN_FLOOR + (1 - SUSTAIN_FLOOR) * Math.exp(-3 * ring);
	}
	const fall = (elapsed - light.hold) / RELEASE_MS;
	return fall >= 1 ? 0 : SUSTAIN_FLOOR * (1 - fall) ** 1.6;
}

/** Whether a light has run its course, so the surface can drop it. */
export function spent(light: PianoLight, now: number): boolean {
	return now - light.start > light.hold + RELEASE_MS;
}
