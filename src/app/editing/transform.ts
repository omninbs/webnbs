/**
 * Pitch, timing and dynamic transforms over a set of notes.
 *
 * Transforms are pure: they read notes and return edit ops whose inverses carry exact old values.
 * Keys stay inside `0`-`87`, gain inside `0`-`1`, and a no-op returns no operations.
 */

import type { EditOp } from '@/core/edit/ops';
import { gainFromVolumeLevel, volumeLevelFromGain } from '@/core/music/gain';
import { KEY_MAX, KEY_MIN, type Note, type Song } from '@/core/song/types';

/** Shifts pitch by semitones, clamping every note to the key range rather than dropping it. */
export function transpose(notes: readonly Note[], semitones: number): EditOp[] {
	if (notes.length === 0 || semitones === 0) return [];
	const ops: EditOp[] = [];
	for (const note of notes) {
		const key = clamp(note.key + semitones, KEY_MIN, KEY_MAX);
		if (key !== note.key) ops.push({ kind: 'update-notes', ids: [note.id], patch: { key } });
	}
	return ops;
}

/** Moves notes by ticks and semitones, keeping the group intact wherever it lands. */
export function nudge(notes: readonly Note[], deltaTick: number, deltaKey: number): EditOp[] {
	if (notes.length === 0 || (deltaTick === 0 && deltaKey === 0)) return [];
	const ops: EditOp[] = [];
	for (const note of notes) {
		const tick = note.tick + deltaTick;
		const key = clamp(note.key + deltaKey, KEY_MIN, KEY_MAX);
		if (tick !== note.tick || key !== note.key) ops.push({ kind: 'update-notes', ids: [note.id], patch: { tick, key } });
	}
	return ops;
}

/** Snaps ticks to the nearest multiple of `step`, rounding ties away from zero. */
export function quantise(notes: readonly Note[], step: number): EditOp[] {
	if (notes.length === 0 || step <= 0) return [];
	const ops: EditOp[] = [];
	for (const note of notes) {
		const tick = snapToStep(note.tick, step);
		if (tick !== note.tick) ops.push({ kind: 'update-notes', ids: [note.id], patch: { tick } });
	}
	return ops;
}

/** Scales sensory volume level by `factor`, converting back to linear gain and clamping to silence/unity. */
export function scaleGain(notes: readonly Note[], factor: number): EditOp[] {
	if (notes.length === 0 || factor <= 0 || factor === 1) return [];
	const ops: EditOp[] = [];
	for (const note of notes) {
		const gain = gainFromVolumeLevel(Math.min(1, Math.max(0, volumeLevelFromGain(note.gain) * factor)));
		if (gain !== note.gain) ops.push({ kind: 'update-notes', ids: [note.id], patch: { gain } });
	}
	return ops;
}

/** Removes identical notes inside one track, keeping the loudest of each tick/instrument/key cell. */
export function dropDuplicates(song: Song): EditOp[] {
	const winners = new Map<string, Note>();
	const all: { track: number; note: Note }[] = [];
	for (const track of song.tracks) {
		for (const note of track.notes) {
			const key = `${track.id}:${note.tick}:${note.instrument}:${note.key}`;
			all.push({ track: track.id, note });
			const winner = winners.get(key);
			if (!winner || note.gain > winner.gain) winners.set(key, note);
		}
	}
	const losers = all.filter(({ track, note }) => winners.get(`${track}:${note.tick}:${note.instrument}:${note.key}`) !== note);
	return losers.length === 0 ? [] : [{ kind: 'remove-notes', ids: losers.map((entry) => entry.note.id) }];
}

function snapToStep(tick: number, step: number): number {
	return Math.sign(tick) * Math.round(Math.abs(tick) / step) * step;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}
