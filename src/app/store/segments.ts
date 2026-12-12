/**
 * The segment list of the open project, and which row the interface is renaming.
 *
 * Segments live in the document extras rather than in the song, so the document store owns the list
 * and every mutator here commits one `set-segments` operation: creating, renaming, retiming and
 * dropping a window are undoable steps of the same history as a note. `renamingSegmentId` is the
 * session's row focus and deliberately never enters the document.
 *
 * Reads are signals, writes are the mutators below; a component never assembles a segment itself.
 */

import { computed, signal } from '@preact/signals';
import {
	createSegment,
	removeSegment,
	renameSegment,
	retimeSegment,
	segmentAt,
	sortSegments,
	type Segment,
	type SegmentDraft,
	type SegmentRange,
} from '@/core/segments';
import { commit, segments } from './document';
import { position } from './transport';

export { segments };

/** The window under the playhead, or `null` when the playhead sits between windows. */
export const activeSegment = computed(() => segmentAt(segments.value, position.value));

/** Row the interface should open for renaming; set by a command, cleared when the entry settles. */
export const renamingSegmentId = signal<number | null>(null);

/** The windows a project load brought, in start order; a load is not an edit of the open document. */
export function adoptProjectSegments(list: readonly Segment[]): readonly Segment[] {
	renamingSegmentId.value = null;
	return sortSegments(list);
}

/** Adds a clamped window with a fresh id and returns that id. */
export function appendSegment(draft: SegmentDraft): number {
	const created = createSegment(segments.value, draft);
	commit({ kind: 'set-segments', segments: created.segments });
	return created.segment.id;
}

export function updateSegmentName(id: number, name: string): void {
	commit({ kind: 'set-segments', segments: renameSegment(segments.value, id, name) });
}

/** Moves one window's bounds, clamped; the range before the move is the step's inverse. */
export function retimeSegmentTo(id: number, range: SegmentRange): void {
	commit({ kind: 'set-segments', segments: retimeSegment(segments.value, id, range) });
}

export function dropSegment(id: number): void {
	commit({ kind: 'set-segments', segments: removeSegment(segments.value, id) });
	if (renamingSegmentId.value === id) renamingSegmentId.value = null;
}

/** Asks the interface to open one row for renaming; `null` withdraws the request. */
export function requestSegmentRename(id: number | null): void {
	renamingSegmentId.value = id;
}
