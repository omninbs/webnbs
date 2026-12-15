/**
 * Selection queries that stay valid across edits.
 *
 * A selection is a set of note ids, so an edit can leave it pointing at notes that no longer exist;
 * these helpers reconcile a selection with a song and answer the two questions the roll asks — what
 * a rectangle covers, and what it leaves out.
 *
 * Everything here is pure and returns a new set; the caller decides when the store is written.
 */

import type { Song } from '@/core/song/types';
import { flatNotes } from '@/core/song/song';

/** A rectangle over the grid, inclusive on both axes; corners may be given in either order. */
export interface SelectionFrame {
	firstTick: number;
	lastTick: number;
	firstKey: number;
	lastKey: number;
}

/** The selected ids that still exist, in document order. */
export function survivingIds(song: Song, ids: ReadonlySet<number>): Set<number> {
	return new Set(flatNotes(song).filter((note) => ids.has(note.id)).map((note) => note.id));
}

/** The ids inside a tick and key rectangle, regardless of track. */
export function idsInFrame(song: Song, frame: SelectionFrame): Set<number> {
	const firstTick = Math.min(frame.firstTick, frame.lastTick);
	const lastTick = Math.max(frame.firstTick, frame.lastTick);
	const firstKey = Math.min(frame.firstKey, frame.lastKey);
	const lastKey = Math.max(frame.firstKey, frame.lastKey);
	const ids = new Set<number>();
	for (const note of flatNotes(song)) {
		if (note.tick < firstTick || note.tick > lastTick) continue;
		if (note.key >= firstKey && note.key <= lastKey) ids.add(note.id);
	}
	return ids;
}
