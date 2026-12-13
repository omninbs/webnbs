/**
 * Document history: one owner of the current revision and its undo stack.
 *
 * Edits, persistence and rendering all read the document from here, so a saved file and a repainted
 * canvas can never disagree about which revision they saw. A revision is the song plus the project
 * extras, so undoing a lyric edit restores the same list a save would have written a step earlier.
 *
 * Every commit swaps the document reference and notifies listeners once; undo and redo are the same
 * path in reverse, and the stack length is bounded rather than unbounded by accident.
 */

import type { Song } from '../song/types';
import {
	applyDocumentOp,
	applyDocumentOps,
	type DocumentOp,
	type EditDocument,
	type EditExtras,
} from './document';

export interface History {
	readonly document: EditDocument;
	readonly song: Song;
	readonly extras: EditExtras;
	readonly canUndo: boolean;
	readonly canRedo: boolean;
	commit(ops: DocumentOp | readonly DocumentOp[]): void;
	undo(): void;
	redo(): void;
	subscribe(listener: (document: EditDocument) => void): () => void;
	/** Replaces the document wholesale, e.g. after opening a file; history restarts. */
	reset(document: EditDocument): void;
}

export interface HistoryOptions {
	/** Undo steps kept; older steps are dropped, never the current state. */
	limit?: number;
}

export function createHistory(initial: EditDocument, options: HistoryOptions = {}): History {
	const limit = options.limit ?? 200;
	let current = initial;
	let undo: DocumentOp[] = [];
	let redo: DocumentOp[] = [];
	const listeners = new Set<(document: EditDocument) => void>();

	function notify(): void {
		for (const listener of listeners) listener(current);
	}

	return {
		get document() {
			return current;
		},
		get song() {
			return current.song;
		},
		get extras() {
			return current.extras;
		},
		get canUndo() {
			return undo.length > 0;
		},
		get canRedo() {
			return redo.length > 0;
		},
		commit(ops) {
			const applied = Array.isArray(ops)
				? applyDocumentOps(current, ops)
				: applyDocumentOp(current, ops as DocumentOp);
			if (applied.document === current) return;
			current = applied.document;
			undo.push(applied.inverse);
			if (undo.length > limit) undo.shift();
			redo = [];
			notify();
		},
		undo() {
			const op = undo.pop();
			if (!op) return;
			const applied = applyDocumentOp(current, op);
			current = applied.document;
			redo.push(applied.inverse);
			notify();
		},
		redo() {
			const op = redo.pop();
			if (!op) return;
			const applied = applyDocumentOp(current, op);
			current = applied.document;
			undo.push(applied.inverse);
			notify();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		reset(next) {
			current = next;
			undo = [];
			redo = [];
			notify();
		},
	};
}
