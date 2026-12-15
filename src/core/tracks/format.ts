/**
 * Track formatting: expand a track's direct items into the minimum number of non-overlapping layers.
 *
 * Notes are `[tick, tick + 1)` intervals and clips are their mapped source extents. Interval graphs
 * are perfect, so starting-time greedy uses the exact minimum count; free-layer choice only affects
 * readability through deterministic instrument and register affinity.
 */

import type { Clip, Note, Song, Track } from '../song/types';
import { extentsOf, type TrackExtent } from './extent';

export type FormattedItem =
	| { kind: 'note'; note: Note; start: number; end: number }
	| { kind: 'clip'; clip: Clip; start: number; end: number };

export interface FormattedLayer {
	index: number;
	items: FormattedItem[];
}

export interface FormattedTrack {
	track: Track;
	layers: FormattedLayer[];
}

interface WorkItem {
	start: number;
	end: number;
	id: number;
	kind: 'note' | 'clip';
	note?: Note;
	clip?: Clip;
	key?: number;
	instrument?: number;
	source?: number;
}

interface LayerState {
	index: number;
	end: number;
	last: WorkItem | null;
	items: FormattedItem[];
}

const KIND_MISMATCH = 1000;
const SOURCE_MISMATCH = 1000;
const INSTRUMENT_MISMATCH = 1000;
const KEY_WEIGHT = 4;
const ORDER_INVERSION = 500;

/** Formats one track's direct notes and clips into its minimum readable layer expansion. */
export function formatTrack(
	song: Song,
	trackId: number,
	extents: ReadonlyMap<number, TrackExtent | null> = extentsOf(song),
): FormattedLayer[] {
	const track = song.tracks.find((item) => item.id === trackId);
	if (!track) return [];
	const items = workItems(track, extents);
	if (items.length === 0) return [];
	items.sort(compareItems);
	const layers: LayerState[] = [];
	const placedAtStart = new Map<number, { kind: 'note' | 'clip'; key?: number; layer: number }[]>();
	for (const item of items) {
		const free = layers.filter((layer) => layer.end <= item.start);
		const target = free.length > 0 ? bestLayer(free, item, placedAtStart.get(item.start) ?? []) : newLayer(layers, item.start);
		target.items.push(toFormatted(item));
		target.end = item.end;
		target.last = item;
		const placed = placedAtStart.get(item.start) ?? [];
		placed.push({ kind: item.kind, key: item.key, layer: target.index });
		placedAtStart.set(item.start, placed);
	}
	return layers.map((layer) => ({ index: layer.index, items: layer.items }));
}

/** Formats every requested track, preserving track order. */
export function formatTracks(song: Song, tracks: readonly Track[] = song.tracks): FormattedTrack[] {
	const extents = extentsOf(song);
	return tracks.map((track) => ({ track, layers: formatTrack(song, track.id, extents) }));
}

function workItems(track: Track, extents: ReadonlyMap<number, TrackExtent | null>): WorkItem[] {
	const items: WorkItem[] = [];
	for (const note of track.notes) {
		items.push({
			start: note.tick,
			end: note.tick + 1,
			id: note.id,
			kind: 'note',
			note,
			key: note.key,
			instrument: note.instrument,
		});
	}
	for (const clip of track.clips) {
		if (clip.source === track.id) continue;
		const source = extents.get(clip.source);
		if (!source) continue;
		items.push({
			start: clip.tick + source.start,
			end: clip.tick + source.end,
			id: clip.id,
			kind: 'clip',
			clip,
			source: clip.source,
		});
	}
	return items;
}

function compareItems(left: WorkItem, right: WorkItem): number {
	if (left.start !== right.start) return left.start - right.start;
	if (left.kind !== right.kind) return left.kind === 'note' ? -1 : 1;
	if (left.kind === 'note' && right.kind === 'note' && left.key !== right.key) return (right.key ?? 0) - (left.key ?? 0);
	if (left.kind === 'clip' && right.kind === 'clip' && left.source !== right.source) return (left.source ?? 0) - (right.source ?? 0);
	return left.id - right.id;
}

function bestLayer(
	free: LayerState[],
	item: WorkItem,
	placed: readonly { kind: 'note' | 'clip'; key?: number; layer: number }[],
): LayerState {
	let best = free[0];
	let bestCost = Number.POSITIVE_INFINITY;
	for (const layer of free) {
		const cost = affinity(layer, item, placed);
		if (cost < bestCost || (cost === bestCost && layer.index < best.index)) {
			best = layer;
			bestCost = cost;
		}
	}
	return best;
}

function newLayer(layers: LayerState[], start: number): LayerState {
	const layer: LayerState = { index: layers.length, end: start, last: null, items: [] };
	layers.push(layer);
	return layer;
}

function affinity(
	layer: LayerState,
	item: WorkItem,
	placed: readonly { kind: 'note' | 'clip'; key?: number; layer: number }[],
): number {
	let cost = 0;
	const last = layer.last;
	if (last) {
		if (last.kind !== item.kind) cost += KIND_MISMATCH;
		else if (item.kind === 'note') {
			if (last.instrument !== item.instrument) cost += INSTRUMENT_MISMATCH;
			cost += KEY_WEIGHT * Math.min(Math.abs((last.key ?? 0) - (item.key ?? 0)), 24);
		} else if (last.source !== item.source) cost += SOURCE_MISMATCH;
	}
	if (item.kind === 'note') {
		for (const previous of placed) {
			if (previous.kind !== 'note') continue;
			const previousKey = previous.key ?? 0;
			const key = item.key ?? 0;
			if (previousKey > key && layer.index < previous.layer) cost += ORDER_INVERSION;
			if (previousKey < key && layer.index > previous.layer) cost += ORDER_INVERSION;
		}
	}
	return cost;
}

function toFormatted(item: WorkItem): FormattedItem {
	if (item.kind === 'note') {
		return { kind: 'note', note: item.note as Note, start: item.start, end: item.end };
	}
	return { kind: 'clip', clip: item.clip as Clip, start: item.start, end: item.end };
}
