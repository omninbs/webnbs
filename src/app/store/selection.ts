/**
 * What the user is pointing at, shared by every panel and the roll surface.
 *
 * Selection is a set of note ids rather than positions, so an edit that moves or transposes notes
 * never silently selects different ones; the cursor and active track are separate because they
 * outlive a selection.
 *
 * Reads are reactive signals; the mutators below are the only writers, so the invariant "the cursor
 * is part of the selection" holds on every path instead of only the ones that remembered it.
 */

import { computed, effect, signal } from '@preact/signals';
import { survivingIds } from '@/app/editing/selection';
import { KEY_CENTER, KEY_MAX, KEY_MIN } from '@/core/song/types';
import { song } from './document';

export const selectedNotes = signal<ReadonlySet<number>>(new Set());
export const activeNote = signal<number | null>(null);
/** The current track id; 0 means no track is selected. */
export const activeTrack = signal(song.value.tracks[0]?.id ?? 0);
export const currentInstrument = signal(0);
/** Pitch key armed for the next placed note; 45 is the note block's centre key. */
export const currentKey = signal(KEY_CENTER);

// A loaded document may not contain the previous ids; pull the cursor back into the document.
effect(() => {
	const current = song.value;
	const surviving = survivingIds(current, selectedNotes.value);
	if (surviving.size !== selectedNotes.value.size) selectedNotes.value = surviving;
	if (activeNote.value !== null && !surviving.has(activeNote.value)) activeNote.value = null;
	if (!current.tracks.some((track) => track.id === activeTrack.value)) {
		activeTrack.value = current.tracks[0]?.id ?? 0;
	}
});

export const selectionCount = computed(() => selectedNotes.value.size);

/** Makes `ids` the whole selection; the cursor lands on the last one, or nowhere when empty. */
export function selectRange(ids: readonly number[]): void {
	selectedNotes.value = new Set(ids);
	activeNote.value = ids.at(-1) ?? null;
}

/**
 * Makes `ids` the whole selection, keeping the cursor on the note it already names.
 *
 * The cursor is dropped when it is not part of the new set, so a bulk replace — select all, a
 * paste — leaves the inspector describing a selected note or none at all.
 */
export function setSelection(ids: Iterable<number>): void {
	const next = new Set(ids);
	selectedNotes.value = next;
	if (activeNote.value !== null && !next.has(activeNote.value)) activeNote.value = null;
}

/** Selects one note, or clears the selection, and moves the cursor with it. */
export function selectOnly(id: number | null): void {
	selectRange(id === null ? [] : [id]);
}

export function toggleSelected(id: number): void {
	const next = new Set(selectedNotes.value);
	if (next.has(id)) next.delete(id);
	else next.add(id);
	selectedNotes.value = next;
	activeNote.value = next.has(id) ? id : null;
}

export function addToSelection(ids: Iterable<number>): void {
	const next = new Set(selectedNotes.value);
	for (const id of ids) next.add(id);
	selectedNotes.value = next;
}

/**
 * Points the cursor at one note the user picked, adding it to the selection when `additive`.
 *
 * The cursor and the selection are written together so the inspector always shows a note that is
 * part of the selection it describes.
 */
export function pickNote(id: number, additive: boolean): void {
	if (additive) addToSelection([id]);
	else selectedNotes.value = new Set([id]);
	activeNote.value = id;
}

export function clearSelection(): void {
	selectedNotes.value = new Set();
	activeNote.value = null;
}

/** Points editing at one track id; the store accepts any id and reconcile keeps it valid. */
export function setActiveTrack(id: number): void {
	activeTrack.value = Number.isFinite(id) ? Math.round(id) : 0;
}

/** Arms an instrument for the next note; the wire id is a whole number and never negative. */
export function setCurrentInstrument(instrument: number): void {
	currentInstrument.value = Math.max(0, Math.round(instrument));
}

/** Arms a pitch key for the next placed note, clamped to the grid's key range. */
export function setCurrentKey(key: number): void {
	currentKey.value = Math.max(KEY_MIN, Math.min(KEY_MAX, Math.round(key)));
}

/**
 * Drops what an edit removed from the selection and pulls the cursor back into the document.
 *
 * It is what the paths that rewrite notes call once they commit — compression, a load — so no
 * panel can describe an id that no longer exists.
 */
export function reconcileSelection(): void {
	const current = song.value;
	const surviving = survivingIds(current, selectedNotes.value);
	if (surviving.size !== selectedNotes.value.size) selectedNotes.value = surviving;
	if (activeNote.value !== null && !surviving.has(activeNote.value)) activeNote.value = null;
	if (!current.tracks.some((track) => track.id === activeTrack.value)) {
		setActiveTrack(current.tracks[0]?.id ?? 0);
	}
}
