/**
 * Playback position and intent, independent of the audio engine that fulfils it.
 *
 * The transport is the single timeline every surface reads: the roll, the ruler and the status bar
 * all draw from `position`, so no view keeps a second clock that could drift.
 *
 * The mutators below are the only writers of the two signals, and `app/playback.ts` is their only
 * caller because it is the module holding the engine that has to agree with them: starting the
 * clock, silencing the sampler and resetting the position are one gesture there, never two writes
 * here. Times are ticks; seconds only appear inside the engine, where the audio clock is
 * authoritative.
 */

import { computed, signal } from '@preact/signals';
import { song } from './document';

export const playing = signal(false);
export const position = signal(0);
/** The document owns the loop switch; every surface reads it through this view. */
export const loopEnabled = computed(() => song.value.loop.enabled);
export const followPlayhead = signal(true);

/** Marks the transport as running; the caller has already started the clock. */
export function play(): void {
	playing.value = true;
}

/** Marks the transport as halted where it stands, the state a finished pass leaves it in. */
export function pause(): void {
	playing.value = false;
}

/** Halts the transport and returns it to the song start. */
export function stop(): void {
	playing.value = false;
	position.value = 0;
}

/** The one writer of `position`: an explicit seek and the clock's own derived tick both land here. */
export function seek(tick: number): void {
	position.value = Math.max(0, Math.round(tick));
}
