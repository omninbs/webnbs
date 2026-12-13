/**
 * Layer commands: add, rename, reorder, silence and delete a track row.
 *
 * Each one commits one undo step through the document store, so the panel, the canvas and the
 * inspector all see the same revision and a mixer mistake is undone like any other edit.
 *
 * Track ids are positions here because a row is addressed by the index the canvas painted; the ops
 * carry whole layer lists, which is what makes a reorder invertible.
 */

import { commit, song } from '../store/document';
import { createLayer } from '@/core/song/song';
import type { Layer } from '@/core/song/types';
import { defineCommands } from './index';
import { t } from '../i18n';

function withLayer(index: number, patch: Partial<Layer>): Layer[] {
	return song.value.layers.map((layer, at) => (at === index ? { ...layer, ...patch } : layer));
}

export function registerLayerCommands(): void {
	defineCommands([
		{
			id: 'layer.add',
			labelKey: 'cmd.addTrack',
			run: () => {
				const layers = [...song.value.layers, createLayer(`Layer ${song.value.layers.length + 1}`)];
				commit({ kind: 'set-layers', layers });
			},
		},
		{
			id: 'layer.duplicate',
			labelKey: 'cmd.layerDuplicate',
			run: () => {
				const last = song.value.layers.at(-1);
				if (!last) return;
				commit({ kind: 'set-layers', layers: [...song.value.layers, createLayer(t('roll.layerCopy', { name: last.name }))] });
			},
		},
		{
			id: 'layer.toggleMute',
			labelKey: 'cmd.mute',
			run: () => {
				const index = song.value.layers.findIndex((layer) => layer.locked);
				const at = index === -1 ? 0 : index;
				commit({ kind: 'set-layers', layers: withLayer(at, { locked: !song.value.layers[at]?.locked }) });
			},
		},
		{
			id: 'layer.removeEmpty',
			labelKey: 'cmd.removeEmptyTracks',
			run: () => {
				const used = new Set(song.value.notes.map((note) => note.layer));
				const layers = song.value.layers.filter((_, index) => used.has(index));
				if (layers.length === 0 || layers.length === song.value.layers.length) return;
				commit({ kind: 'set-layers', layers });
			},
		},
	]);
}

/** Renames, moves or deletes the layer at `index`; called by the canvas menu. */
export function renameLayer(index: number, name: string): void {
	commit({ kind: 'set-layers', layers: withLayer(index, { name }) });
}

export function moveLayer(index: number, delta: number): void {
	const layers = [...song.value.layers];
	const target = index + delta;
	if (target < 0 || target >= layers.length) return;
	const [moved] = layers.splice(index, 1);
	layers.splice(target, 0, moved);
	commit({ kind: 'set-layers', layers });
}

export function deleteLayer(index: number): void {
	const layers = song.value.layers.filter((_, at) => at !== index);
	if (layers.length === 0) return;
	const notes = song.value.notes.filter((note) => note.layer !== index).map((note) => (note.layer > index ? { ...note, layer: note.layer - 1 } : note));
	commit([{ kind: 'set-layers', layers }, { kind: 'replace-notes', notes }]);
}
