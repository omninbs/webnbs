/**
 * Note-level edits: the actions the roll, the inspector and the commands share.
 *
 * A press in the roll, a field in the inspector and a menu entry add, move, retune and delete the
 * same way, so the edit op for each action is built here once instead of in every surface.
 *
 * Each function commits exactly one undo step and reads the document and the selection when it
 * runs; none of them keeps a song, an id list or a copy of a note. One slot holds one note, so an
 * edit that lands on an occupied slot replaces the note standing there, in the same undo step.
 */

import type { EditOp, NotePatch } from '@/core/edit/ops';
import { createNote, noteAt, slotKey } from '@/core/song/song';
import { KEY_CENTER, KEY_MAX, KEY_MIN, type Note } from '@/core/song/types';
import { audition, auditionPicked } from '../playback';
import { commit, song } from '../store/document';
import { activeLayer, clearSelection, currentInstrument, selectOnly } from '../store/selection';

/**
 * Adds one note at a tick and key, selects it and sounds it so the choice is audible at once.
 *
 * A note already on that slot is replaced rather than sharing it, so placing with another
 * instrument on an occupied cell rewrites the cell in one undo step.
 */
export function addNoteAt(tick: number, key = KEY_CENTER): void {
	const layer = activeLayer.value;
	const note = createNote({
		tick,
		layer,
		instrument: currentInstrument.value,
		key,
	});
	const added: EditOp = { kind: 'add-notes', notes: [note] };
	const occupant = noteAt(song.value, tick, layer);
	commit(occupant ? [{ kind: 'remove-notes', ids: [occupant.id] }, added] : added);
	selectOnly(note.id);
	audition(note);
}

/**
 * Shifts notes by a tick and key delta, clamped to the key range, and sounds the first one moved.
 *
 * Ticks are free to cross the origin: the delta lands where it lands, left of zero included. A note
 * already standing on a destination slot is replaced, and two moved notes landing on one slot keep
 * the first in document order there and drop the later one, because one slot holds one note; both
 * are one undo step with the move itself.
 */
export function moveNotes(ids: readonly number[], deltaTick: number, deltaKey: number): void {
	if (deltaTick === 0 && deltaKey === 0) return;
	const targets = new Set(ids);
	const destinations = new Set<string>();
	const moved: Note[] = [];
	const cleared = new Set<number>();
	for (const note of song.value.notes) {
		if (!targets.has(note.id)) continue;
		const target = {
			...note,
			tick: note.tick + deltaTick,
			key: Math.min(KEY_MAX, Math.max(KEY_MIN, note.key + deltaKey)),
		};
		const slot = slotKey(target.tick, target.layer);
		if (destinations.has(slot)) {
			cleared.add(note.id);
			continue;
		}
		destinations.add(slot);
		moved.push(target);
	}
	if (moved.length === 0) return;
	for (const note of song.value.notes) {
		if (!targets.has(note.id) && destinations.has(slotKey(note.tick, note.layer))) cleared.add(note.id);
	}
	const shifted: EditOp = { kind: 'replace-notes', notes: moved };
	commit(cleared.size > 0 ? [{ kind: 'remove-notes', ids: [...cleared] }, shifted] : shifted);
	auditionPicked(moved[0]);
}

/**
 * Shifts notes by whole ticks and layers, keeping one note per slot, as one undo step.
 *
 * A row shift rewrites the layer of every moved note, which no single patch can describe, so the
 * moved copies and the notes they displace are committed together; a note that lands on an occupied
 * slot replaces the one standing there. The tick shifts both ways and the layer stays inside the
 * document.
 */
export function moveNotesInGrid(ids: readonly number[], deltaTick: number, deltaRow: number): void {
	if (ids.length === 0 || (deltaTick === 0 && deltaRow === 0)) return;
	const rowCount = song.value.layers.length;
	if (rowCount === 0) return;
	const targets = new Set(ids);
	const destinations = new Set<string>();
	const moved: Note[] = [];
	const cleared = new Set<number>();
	for (const note of song.value.notes) {
		if (!targets.has(note.id)) continue;
		const target = {
			...note,
			tick: note.tick + deltaTick,
			layer: Math.min(rowCount - 1, Math.max(0, note.layer + deltaRow)),
		};
		const slot = slotKey(target.tick, target.layer);
		if (destinations.has(slot)) {
			cleared.add(note.id);
			continue;
		}
		destinations.add(slot);
		moved.push(target);
	}
	if (moved.length === 0) return;
	for (const note of song.value.notes) {
		if (!targets.has(note.id) && destinations.has(slotKey(note.tick, note.layer))) cleared.add(note.id);
	}
	const shifted: EditOp = { kind: 'replace-notes', notes: moved };
	commit(cleared.size > 0 ? [{ kind: 'remove-notes', ids: [...cleared] }, shifted] : shifted);
	auditionPicked(moved[0]);
}

/** Removes notes and leaves nothing selected, since the selection named ids that just vanished. */
export function deleteNotes(ids: readonly number[]): void {
	if (ids.length === 0) return;
	commit({ kind: 'remove-notes', ids: [...ids] });
	clearSelection();
}

/** Writes the same fields on several notes as one undo step. */
export function setNoteFields(ids: readonly number[], patch: NotePatch): void {
	if (ids.length === 0) return;
	commit({ kind: 'update-notes', ids: [...ids], patch });
}