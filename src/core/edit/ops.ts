/**
 * The closed set of song mutations, each carrying its own inverse.
 *
 * Undo is not a feature bolted onto the editor: an operation that cannot describe how to undo
 * itself is not expressible here, which keeps every edit path reversible by construction.
 *
 * Applying an operation returns a new song and leaves the input untouched; the inverse is derived
 * from the state the operation actually saw, so it stays exact even when callers batch edits. These
 * operations touch the song only; `document.ts` adds the extras half on top of them.
 */

import type { Layer, Note, Song } from '../song/types';

export type NotePatch = Partial<Omit<Note, 'id'>>;

/** One change to the song, the layer this module owns. */
export type SongOp =
	| { kind: 'add-notes'; notes: Note[] }
	| { kind: 'remove-notes'; ids: number[] }
	| { kind: 'update-notes'; ids: number[]; patch: NotePatch }
	| { kind: 'replace-notes'; notes: Note[] }
	| { kind: 'set-layers'; layers: Layer[] }
	| { kind: 'set-metadata'; patch: Partial<Omit<Song, 'layers' | 'notes' | 'instruments'>> };

/** Operations applied in order as one undo step, whatever kind they are. */
export interface BatchOp<Op> {
	kind: 'batch';
	ops: readonly Op[];
}

export type EditOp = SongOp | BatchOp<EditOp>;

export interface AppliedOp {
	song: Song;
	inverse: EditOp;
}

function replaceNotes(notes: Note[], incoming: Note[]): Note[] {
	const byId = new Map(incoming.map((note) => [note.id, note]));
	return notes.map((note) => byId.get(note.id) ?? note);
}

/**
 * Applies several operations as one atomic step.
 *
 * Batch edits exist because a single user gesture can need more than one kind of change — deleting
 * a layer also deletes its notes — and the history must undo them together.
 *
 * The inverse is the reversed list of per-operation inverses, so applying it restores the exact
 * state the batch started from.
 */
export function applyOps(song: Song, ops: readonly EditOp[]): AppliedOp {
	let current = song;
	const inverses: EditOp[] = [];
	for (const op of ops) {
		const applied = applyOp(current, op);
		current = applied.song;
		inverses.unshift(applied.inverse);
	}
	return { song: current, inverse: { kind: 'batch', ops: inverses } };
}

export function applyOp(song: Song, op: EditOp): AppliedOp {
	if (op.kind === 'batch') return applyOps(song, op.ops);
	switch (op.kind) {
		case 'add-notes': {
			if (op.notes.length === 0) return { song, inverse: op };
			return {
				song: { ...song, notes: [...song.notes, ...op.notes] },
				inverse: { kind: 'remove-notes', ids: op.notes.map((note) => note.id) },
			};
		}
		case 'remove-notes': {
			if (op.ids.length === 0) return { song, inverse: op };
			const doomed = new Set(op.ids);
			const removed = song.notes.filter((note) => doomed.has(note.id));
			return {
				song: { ...song, notes: song.notes.filter((note) => !doomed.has(note.id)) },
				inverse: { kind: 'add-notes', notes: removed },
			};
		}
		case 'update-notes': {
			if (op.ids.length === 0) return { song, inverse: op };
			const targets = new Set(op.ids);
			const before: Note[] = [];
			const notes = song.notes.map((note) => {
				if (!targets.has(note.id)) return note;
				before.push(note);
				return { ...note, ...op.patch };
			});
			return { song: { ...song, notes }, inverse: { kind: 'replace-notes', notes: before } };
		}
		case 'replace-notes': {
			const before = new Map(song.notes.map((note) => [note.id, note]));
			const lost = op.notes
				.filter((note) => before.has(note.id))
				.map((note) => before.get(note.id) as Note);
			const missing = op.notes.filter((note) => !before.has(note.id));
			const next = { ...song, notes: [...replaceNotes(song.notes, op.notes), ...missing] };
			return { song: next, inverse: { kind: 'replace-notes', notes: lost } };
		}
		case 'set-layers':
			return {
				song: { ...song, layers: op.layers },
				inverse: { kind: 'set-layers', layers: song.layers },
			};
		case 'set-metadata': {
			const previous: Partial<Omit<Song, 'layers' | 'notes' | 'instruments'>> = {};
			for (const key of Object.keys(op.patch) as (keyof typeof previous)[]) {
				Object.assign(previous, { [key]: song[key] });
			}
			return {
				song: { ...song, ...op.patch },
				inverse: { kind: 'set-metadata', patch: previous },
			};
		}
	}
}
