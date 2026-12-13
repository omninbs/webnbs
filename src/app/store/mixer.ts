/**
 * The listening state of the mixer: which layers the transport may sound right now.
 *
 * Mute is document state — `Layer.locked` is the only per-track switch the NBS wire carries — while
 * solo is session state that never reaches undo. Both the mixer panel and playback read the same
 * derived sets, so a row the panel shows as silent is exactly a row the transport skips.
 *
 * Solo has exactly one owner: the `soloedLayers` set below. The canvas keeps no solo of its own — the
 * mount pushes `soloedRows` into it as a display mirror — so a solo can never enter the document, the
 * undo stack or the engine's own state.
 *
 * The piano view narrows what is heard beyond the mixer: its instrument filter is session state too
 * and lands in the same derived note list, so turning the filter on silences the other instruments
 * instead of only dimming them.
 *
 * Solo is a set of layer ids, not indices, so reordering or deleting layers cannot silence a row
 * that merely moved; an id no longer naming a layer contributes nothing.
 */

import { computed, signal } from '@preact/signals';
import type { Note } from '@/core/song/types';
import { song } from './document';

/** An empty solo set as one stable value, so a canvas push without solo is not a new array. */
const NO_SOLO: readonly number[] = [];

export const soloedLayers = signal<ReadonlySet<number>>(new Set());

/** The same set in layer positions, the unit the canvas panel draws its rows in. */
export const soloedRows = computed<readonly number[]>(() => {
	const soloed = soloedLayers.value;
	if (soloed.size === 0) return NO_SOLO;
	const rows: number[] = [];
	song.value.layers.forEach((layer, index) => {
		if (soloed.has(layer.id)) rows.push(index);
	});
	return rows.length > 0 ? rows : NO_SOLO;
});

/** Layer indices that sound: solo overrides mute, and an empty solo set means every unlocked layer. */
export const audibleLayers = computed<ReadonlySet<number>>(() => {
	const soloed = new Set(soloedRows.value);
	const audible = new Set<number>();
	song.value.layers.forEach((layer, index) => {
		if (soloed.size > 0 ? soloed.has(index) : !layer.locked) audible.add(index);
	});
	return audible;
});

/** The slice of the song the piano view listens to; `null` listens to the whole document. */
export interface ListenFilter {
	/** The only instrument that sounds, or every instrument when `null`. */
	readonly instrument: number | null;
	/** Song layers that sound, or every layer when `null`. */
	readonly layers: readonly number[] | null;
}

/** What the piano view currently listens to; the shell writes it as the view's filters change. */
export const listenFilter = signal<ListenFilter | null>(null);

/** Narrows playback to a slice, or restores the whole document with `null`; equal slices are a no-op. */
export function setListenFilter(next: ListenFilter | null): void {
	const current = listenFilter.value;
	if (current === next) return;
	if (
		current && next
		&& current.instrument === next.instrument
		&& (current.layers ?? []).join() === (next.layers ?? []).join()
	) return;
	listenFilter.value = next;
}

/** Notes the transport plays; the identity changes only when the document, the solo set or the filter does. */
export const audibleNotes = computed<readonly Note[]>(() => {
	const layers = audibleLayers.value;
	const filter = listenFilter.value;
	return song.value.notes.filter((note) => {
		if (!layers.has(note.layer)) return false;
		if (!filter) return true;
		if (filter.instrument !== null && note.instrument !== filter.instrument) return false;
		return filter.layers === null || filter.layers.includes(note.layer);
	});
});

/** Flips one layer between soloed and not; soloing several layers hears all of them. */
export function toggleSolo(id: number): void {
	const next = new Set(soloedLayers.value);
	if (next.has(id)) next.delete(id);
	else next.add(id);
	soloedLayers.value = next;
}
