/**
 * Copy, cut and paste of the current selection.
 *
 * The clipboard keeps notes as offsets from the corner of what was copied, so a paste lands on the
 * target tick and layer with the phrase's own timing and pitch intact and never invents a layer.
 *
 * Copy and cut of an empty selection change nothing at all — the previous clipboard survives — and
 * a paste always allocates fresh note ids, so the notes it adds share no identity with the originals.
 * One slot holds one note, so a paste replaces the note standing on each slot it lands on.
 */

import type { EditOp } from '@/core/edit/ops';
import { createNote, noteSlots, slotKey } from '@/core/song/song';
import type { Note, Song } from '@/core/song/types';

/** One copied note, placed relative to the clipboard origin. */
export interface ClipNote {
	/** Ticks after the earliest copied tick. */
	tickOffset: number;
	/** Layers above the topmost copied layer, remapped onto the layers the paste lands in. */
	layerOffset: number;
	/** Semitones above the clipboard's origin key. */
	keyOffset: number;
	instrument: number;
	velocity: number;
	pan: number;
	detune: number;
}

/** What the last copy held, measured from the earliest tick and the lowest key it saw. */
export interface Clipboard {
	originTick: number;
	originKey: number;
	notes: ClipNote[];
}

/** Where a paste lands: the tick and layer the clipboard origin maps onto. */
export interface PasteTarget {
	tick: number;
	layer: number;
}

/** The notes a paste created and the op that adds them. */
export interface PasteResult {
	ops: EditOp[];
	notes: Note[];
}

let clipboard: Clipboard | null = null;

/** Replaces the clipboard with the selected notes; an empty selection keeps what was there. */
export function copySelection(song: Song, ids: ReadonlySet<number>): void {
	const notes = selectedIn(song, ids);
	if (notes.length > 0) clipboard = clipboardFrom(notes);
}

/** Copies the selected notes onto the clipboard and returns the op that removes them from the song. */
export function cutSelection(song: Song, ids: ReadonlySet<number>): EditOp[] {
	const notes = selectedIn(song, ids);
	if (notes.length === 0) return [];
	clipboard = clipboardFrom(notes);
	return [{ kind: 'remove-notes', ids: notes.map((note) => note.id) }];
}

/**
 * Adds the clipboard at a tick and layer, keeping relative timing and pitch.
 *
 * The target tick is the anchor, so a paste below the origin lands there and the phrase keeps its
 * offsets around it. A note whose layer offset runs past the last existing layer is folded back
 * onto it, and a paste onto an occupied slot replaces the note standing there: the removal and the
 * addition are one undo step, so a paste is still undone at once.
 */
export function pasteSelection(song: Song, target: PasteTarget): PasteResult {
	const current = clipboard;
	if (!current) return { ops: [], notes: [] };
	const tick = Math.round(target.tick);
	const lastLayer = Math.max(0, song.layers.length - 1);
	const occupied = noteSlots(song);
	const replaced = new Map<string, Note>();
	const pasted = new Map<string, Note>();
	for (const entry of current.notes) {
		const layer = Math.min(lastLayer, Math.max(0, target.layer + entry.layerOffset));
		const noteTick = tick + entry.tickOffset;
		const slot = slotKey(noteTick, layer);
		const occupant = occupied.get(slot);
		if (occupant) replaced.set(slot, occupant);
		pasted.set(
			slot,
			createNote({
				tick: noteTick,
				layer,
				instrument: entry.instrument,
				key: current.originKey + entry.keyOffset,
				velocity: entry.velocity,
				pan: entry.pan,
				detune: entry.detune,
			}),
		);
	}
	const notes = [...pasted.values()];
	const added: EditOp = { kind: 'add-notes', notes };
	const ids = [...replaced.values()].map((note) => note.id);
	return { ops: ids.length > 0 ? [{ kind: 'remove-notes', ids }, added] : [added], notes };
}

/** Whether a paste would add anything. */
export function hasClipboard(): boolean {
	return clipboard !== null;
}

function selectedIn(song: Song, ids: ReadonlySet<number>): Note[] {
	return song.notes.filter((note) => ids.has(note.id));
}

function clipboardFrom(notes: readonly Note[]): Clipboard {
	let originTick = notes[0].tick;
	let originKey = notes[0].key;
	let originLayer = notes[0].layer;
	for (const note of notes) {
		originTick = Math.min(originTick, note.tick);
		originKey = Math.min(originKey, note.key);
		originLayer = Math.min(originLayer, note.layer);
	}
	return {
		originTick,
		originKey,
		notes: notes.map((note) => ({
			tickOffset: note.tick - originTick,
			layerOffset: note.layer - originLayer,
			keyOffset: note.key - originKey,
			instrument: note.instrument,
			velocity: note.velocity,
			pan: note.pan,
			detune: note.detune,
		})),
	};
}
