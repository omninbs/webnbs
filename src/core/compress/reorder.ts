/**
 * Hole filling: pulls isolated notes into the slots a removal emptied.
 *
 * A removal leaves a gap in a column, and a gap in a packed column looks like a mistake; so the
 * layer above donates its lowest note and the gap moves one layer up, repeating while the donor is
 * a note that stands alone. A note with two or more neighbours within two ticks in its own layer is
 * part of a run of melody and never moves, which is what keeps a phrase together.
 *
 * A moved note keeps its pitch, instrument, pan, detune and velocity: only `layer` changes, and only
 * into a slot this walk has just emptied, so a move can never land on a surviving note.
 */

import type { Note, Song } from '../song/types';

/** A slot a removal emptied, `tick:layer`. */
interface Hole {
	tick: number;
	layer: number;
}

/**
 * The notes that changed layer, as they are after the move.
 *
 * The caller writes them back as one replacement; the input song is untouched, and `movable` decides
 * whether a layer may take part in a walk at all — an excluded layer neither lends nor receives.
 */
export function fillHoles(
	song: Song,
	removedIds: ReadonlySet<number>,
	movable: (layer: number) => boolean,
): Note[] {
	const alive = columnsOf(song.notes.filter((note) => !removedIds.has(note.id)));
	const moved: Note[] = [];
	for (const hole of holesOf(song.notes, removedIds)) {
		let floor = hole.layer;
		for (let next = floor + 1; movable(floor) && movable(next); next++) {
			const donor = alive.get(slot(hole.tick, next));
			if (!donor) break;
			if (alive.has(slot(hole.tick, floor))) break;
			const note = lowestOf(donor);
			if (!note || !isIsolated(alive, note)) break;
			donate(alive, note, floor);
			moved.push({ ...note, layer: floor });
			floor = next;
		}
	}
	return moved;
}

/** Survivors bucketed by slot, which is the occupancy a move has to respect. */
function columnsOf(notes: readonly Note[]): Map<string, Note[]> {
	const columns = new Map<string, Note[]>();
	for (const note of notes) {
		const column = columns.get(slot(note.tick, note.layer));
		if (column) column.push(note);
		else columns.set(slot(note.tick, note.layer), [note]);
	}
	return columns;
}

/** Every emptied slot once, in tick then layer order so a pass is deterministic. */
function holesOf(notes: readonly Note[], removedIds: ReadonlySet<number>): Hole[] {
	const holes = new Map<string, Hole>();
	for (const note of notes) {
		if (!removedIds.has(note.id)) continue;
		if (holes.has(slot(note.tick, note.layer))) continue;
		holes.set(slot(note.tick, note.layer), { tick: note.tick, layer: note.layer });
	}
	return [...holes.values()].sort((a, b) => a.tick - b.tick || a.layer - b.layer);
}

/** Moves a note down one layer inside the occupancy map, keeping the map the one source of truth. */
function donate(alive: Map<string, Note[]>, note: Note, layer: number): void {
	const source = alive.get(slot(note.tick, note.layer));
	if (source) {
		source.splice(source.indexOf(note), 1);
		if (source.length === 0) alive.delete(slot(note.tick, note.layer));
	}
	const destination = slot(note.tick, layer);
	const column = alive.get(destination);
	if (column) column.push(note);
	else alive.set(destination, [note]);
}

/** Whether a note stands alone: fewer than two neighbours within two ticks in its own layer. */
function isIsolated(alive: ReadonlyMap<string, Note[]>, note: Note): boolean {
	let neighbours = 0;
	for (let offset = -2; offset <= 2; offset++) {
		if (offset !== 0 && alive.has(slot(note.tick + offset, note.layer))) neighbours++;
	}
	return neighbours < 2;
}

function lowestOf(column: readonly Note[]): Note | undefined {
	let lowest = column[0];
	for (const note of column) if (note.key < lowest.key) lowest = note;
	return lowest;
}

function slot(tick: number, layer: number): string {
	return `${tick}:${layer}`;
}
