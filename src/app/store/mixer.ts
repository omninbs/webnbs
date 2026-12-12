/**
 * The listening state of the mixer: which layers the transport may sound right now.
 *
 * Mute is document state — `Layer.locked` is the only per-track switch the NBS wire carries — while
 * solo is session state that never reaches undo. Both the mixer panel and playback read the same
 * derived sets, so a row the panel shows as silent is exactly a row the transport skips.
 *
 * Solo is a set of layer ids, not indices, so reordering or deleting layers cannot silence a row
 * that merely moved; an id no longer naming a layer contributes nothing.
 */

import { computed, signal } from '@preact/signals';
import type { Note } from '@/core/song/types';
import { song } from './document';

export const soloedLayers = signal<ReadonlySet<number>>(new Set());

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

/** Notes the transport plays; the identity changes only when the document or the solo set does. */
export const audibleNotes = computed<readonly Note[]>(() => {
	const layers = audibleLayers.value;
	return song.value.notes.filter((note) => layers.has(note.layer));
});

/** Flips one layer between soloed and not; soloing several layers hears all of them. */
export function toggleSolo(id: number): void {
	const next = new Set(soloedLayers.value);
	if (next.has(id)) next.delete(id);
	else next.add(id);
	soloedLayers.value = next;
}
