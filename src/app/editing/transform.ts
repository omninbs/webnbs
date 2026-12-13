/**
 * Pitch, timing and dynamic transforms over a set of notes.
 *
 * Every transform is pure: it reads notes and returns the ops a caller commits, so a gesture can be
 * previewed, combined or dropped without touching the document or the undo stack.
 *
 * Results stay inside the model's ranges — keys within `0`–`87`, ticks at or after zero, velocity
 * within `0`–`100` — and a transform that would change nothing returns no op at all, so a click at
 * the limit of a range never becomes an undo step.
 */

import type { EditOp } from '@/core/edit/ops';
import { KEY_MAX, KEY_MIN, VELOCITY_MAX, type Note, type Song } from '@/core/song/types';

/** Shifts pitch by semitones, clamping every note to the key range rather than dropping it. */
export function transpose(notes: readonly Note[], semitones: number): EditOp[] {
	if (notes.length === 0 || semitones === 0) return [];
	return replaceOps(
		notes,
		notes.map((note) => {
			const key = clamp(note.key + semitones, KEY_MIN, KEY_MAX);
			return key === note.key ? note : { ...note, key };
		}),
	);
}

/**
 * Moves notes by ticks and semitones, keeping the group intact at the start of the song.
 *
 * A negative tick delta is reduced to whatever keeps the earliest note at tick zero, so a nudge
 * never compresses a phrase against the start of the timeline.
 */
export function nudge(notes: readonly Note[], deltaTick: number, deltaKey: number): EditOp[] {
	if (notes.length === 0 || (deltaTick === 0 && deltaKey === 0)) return [];
	const shift = Math.max(deltaTick, -earliestTick(notes));
	return replaceOps(
		notes,
		notes.map((note) => {
			const tick = note.tick + shift;
			const key = clamp(note.key + deltaKey, KEY_MIN, KEY_MAX);
			return tick === note.tick && key === note.key ? note : { ...note, tick, key };
		}),
	);
}

/** Snaps ticks to the nearest multiple of `step`, which is a tick count and must be positive. */
export function quantise(notes: readonly Note[], step: number): EditOp[] {
	if (notes.length === 0 || step <= 0) return [];
	return replaceOps(
		notes,
		notes.map((note) => {
			const tick = Math.max(0, Math.round(note.tick / step) * step);
			return tick === note.tick ? note : { ...note, tick };
		}),
	);
}

/** Scales velocity by `factor` around zero, rounding and clamping to the velocity range. */
export function scaleVelocity(notes: readonly Note[], factor: number): EditOp[] {
	if (notes.length === 0 || factor <= 0 || factor === 1) return [];
	return replaceOps(
		notes,
		notes.map((note) => {
			const velocity = clamp(Math.round(note.velocity * factor), 0, VELOCITY_MAX);
			return velocity === note.velocity ? note : { ...note, velocity };
		}),
	);
}

/**
 * Removes notes that share a tick and layer, keeping the loudest of each slot.
 *
 * The NBS grid holds one note per tick per layer, so a second note in a slot is inaudible and
 * invisible; where velocities tie, the note the document lists first survives.
 */
export function dropDuplicates(song: Song): EditOp[] {
	const winners = new Map<string, Note>();
	for (const note of song.notes) {
		const slot = `${note.tick}:${note.layer}`;
		const winner = winners.get(slot);
		if (!winner || note.velocity > winner.velocity) winners.set(slot, note);
	}
	const losers = song.notes.filter((note) => winners.get(`${note.tick}:${note.layer}`) !== note);
	return losers.length === 0 ? [] : [{ kind: 'remove-notes', ids: losers.map((note) => note.id) }];
}

/** One op replacing only the notes that actually changed, or nothing when the list matches. */
function replaceOps(before: readonly Note[], after: readonly Note[]): EditOp[] {
	const changed = after.filter((note, index) => note !== before[index]);
	return changed.length === 0 ? [] : [{ kind: 'replace-notes', notes: changed }];
}

function earliestTick(notes: readonly Note[]): number {
	let earliest = notes[0].tick;
	for (const note of notes) if (note.tick < earliest) earliest = note.tick;
	return earliest;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}
