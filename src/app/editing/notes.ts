/**
 * Note-level edits: the actions the roll, the piano view, the inspector and commands share.
 *
 * Tracks are multisets, so placement adds notes without replacing an existing note, and every edit
 * commits one undo step. Scoped edits accept a track id and never touch notes in other tracks.
 * Audition stays with the gesture or command that owns the anchor note, never with the mutation.
 */

import type { EditOp, NotePatch } from '@/core/edit/ops';
import { createNote, findNote } from '@/core/song/song';
import { KEY_CENTER, KEY_MAX, KEY_MIN, type Note, type Song } from '@/core/song/types';
import { audition, auditionPicked } from '../playback';
import { commit, song } from '../store/document';
import { activeNote, activeTrack, clearSelection, currentInstrument, selectOnly, selectedNotes } from '../store/selection';
import { trackInScope } from '../store/nbsView';

/** Fields a placement supplies; ids and defaults come from the document model. */
export type NoteDraft = Partial<Omit<Note, 'id'>> & Pick<Note, 'tick'>;

/** One draft addressed to a track, used for gestures that span track groups. */
export interface TrackNoteDraft {
	trackId: number;
	draft: NoteDraft;
}

/** Every note in the current view's edit scope. */
export function notesInScope(source: Song): Note[] {
	return source.tracks.filter((track) => trackInScope(track.id)).flatMap((track) => track.notes);
}

/** Selected notes that belong to the current view's edit scope. */
export function selectedNotesInScope(source: Song): Note[] {
	const ids = selectedNotes.value;
	return notesInScope(source).filter((note) => ids.has(note.id));
}

/** Adds drafts to tracks in one undo step; placement never replaces existing notes. */
export function addNotesToTracks(entries: readonly TrackNoteDraft[]): Note[] {
	const known = new Set(song.value.tracks.map((track) => track.id));
	const byTrack = new Map<number, Note[]>();
	const created: Note[] = [];
	for (const entry of entries) {
		if (!known.has(entry.trackId)) continue;
		const note = createNote(entry.draft);
		const list = byTrack.get(entry.trackId) ?? [];
		list.push(note);
		byTrack.set(entry.trackId, list);
		created.push(note);
	}
	const ops: EditOp[] = [...byTrack].map(([track, notes]) => ({ kind: 'add-notes', track, notes }));
	if (ops.length > 0) commit(ops);
	return created;
}

/** Adds drafts to one track in one undo step. */
export function addNotesToTrack(trackId: number, drafts: readonly NoteDraft[]): Note[] {
	return addNotesToTracks(drafts.map((draft) => ({ trackId, draft })));
}

/** Adds one note to the active track at a tick and key, selects it and sounds it. */
export function addNoteAt(tick: number, key = KEY_CENTER): void {
	const [note] = addNotesToTrack(activeTrack.value, [
		{ tick, key, instrument: currentInstrument.value },
	]);
	if (!note) return;
	selectOnly(note.id);
	audition(note);
}

/** Shifts notes by a tick and key delta, clamped to the key range, optionally scoped to one track. */
export function moveNotes(
	ids: readonly number[],
	deltaTick: number,
	deltaKey: number,
	trackId: number | null = null,
): void {
	if (ids.length === 0 || (deltaTick === 0 && deltaKey === 0)) return;
	const targets = new Set(ids);
	const moves: { id: number; track: number; tick: number; key: number }[] = [];
	for (const track of song.value.tracks) {
		if (trackId !== null && track.id !== trackId) continue;
		for (const note of track.notes) {
			if (!targets.has(note.id)) continue;
			const tick = note.tick + deltaTick;
			const key = Math.min(KEY_MAX, Math.max(KEY_MIN, note.key + deltaKey));
			if (tick === note.tick && key === note.key) continue;
			moves.push({ id: note.id, track: track.id, tick, key });
		}
	}
	if (moves.length === 0) return;
	commit({ kind: 'move-notes', moves });
}

/** Removes notes, optionally scoped to one track, and leaves nothing selected. */
export function deleteNotes(ids: readonly number[], trackId: number | null = null): void {
	const targets = scopedIds(ids, trackId);
	if (targets.length === 0) return;
	commit({ kind: 'remove-notes', ids: targets });
	clearSelection();
}

/** Writes the same fields on several notes as one undo step, optionally scoped to one track. */
export function setNoteFields(ids: readonly number[], patch: NotePatch, trackId: number | null = null): void {
	const targets = scopedIds(ids, trackId);
	if (targets.length === 0) return;
	commit({ kind: 'update-notes', ids: targets, patch });
}

/** Sounds the cursor note when it is selected, else the first selected note. */
export function auditionSelectionAnchor(): void {
	const first = selectedNotes.value.values().next().value as number | undefined;
	const anchor = activeNote.value !== null && selectedNotes.value.has(activeNote.value)
		? activeNote.value
		: first;
	if (anchor === undefined) return;
	const found = findNote(song.value, anchor);
	if (found) auditionPicked(found.note);
}

function scopedIds(ids: readonly number[], trackId: number | null): number[] {
	if (trackId === null) return [...ids];
	const track = song.value.tracks.find((item) => item.id === trackId);
	if (!track) return [];
	const wanted = new Set(ids);
	return track.notes.filter((note) => wanted.has(note.id)).map((note) => note.id);
}
