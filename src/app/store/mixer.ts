/**
 * The listening state of the mixer: which layers the transport may sound right now.
 *
 * Mute is document state — `Layer.locked` is the only per-track switch the NBS wire carries — while
 * solo is session state that never reaches undo. Both the mixer panel and playback read the same
 * derived sets, so a row the panel shows as silent is exactly a row the transport skips.
 *
 * The piano view narrows what is heard beyond the mixer: its instrument filter and its scoped tick
 * window are session state too, and land in the same derived note list, so turning the filter on
 * silences the other instruments instead of only dimming them.
 *
 * Solo is a set of layer ids, not indices, so reordering or deleting layers cannot silence a row
 * that merely moved; an id no longer naming a layer contributes nothing.
 */

import { computed, signal } from '@preact/signals';
import type { Note } from '@/core/song/types';
import { song } from './document';

export const soloedLayers = signal<ReadonlySet<number>>(new Set());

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

/** Layer indices that sound: solo overrides mute, and an empty solo set means every unlocked layer. */
export const audibleLayers = computed<ReadonlySet<number>>(() => {
	const layers = song.value.layers;
	const present = new Set(layers.map((layer) => layer.id));
	const soloed = new Set([...soloedLayers.value].filter((id) => present.has(id)));
	const audible = new Set<number>();
	layers.forEach((layer, index) => {
		if (soloed.size > 0 ? soloed.has(layer.id) : !layer.locked) audible.add(index);
	});
	return audible;
});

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
