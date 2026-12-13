/**
 * Hit-testing and the tick index the NBS grid answers every pointer question through.
 *
 * One slack song holds far more notes than a viewport shows, so the notes are bucketed by tick and
 * a query walks the visible ticks only; nothing here scans the whole document. A cell holds at most
 * one note, so a hit needs no tie-break between layers.
 *
 * The index is a read-only projection of one song object: it is built once per document identity and
 * never updated in place, so an edit publishes a new song for the index to follow. It also carries
 * the swatch colour of each layer, because that is a per-document answer the painter asks per row.
 */

import { instrumentColor } from '@/core/song/palette';
import type { Note, Song } from '@/core/song/types';
import {
	TRACK_LAYOUT,
	inRuler,
	rowAtY,
	rowToY,
	tickAtX,
	type RowRange,
	type TickRange,
	type TrackCamera,
} from './camera';

/** A rectangle in CSS pixels, screen space. */
export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** What the pointer is over: the ruler, the gutter, a cell, a note, or space outside the layers. */
export type TrackHit =
	| { type: 'ruler' }
	| { type: 'gutter'; row: number }
	| { type: 'grid'; tick: number; row: number }
	| { type: 'note'; tick: number; row: number; note: Note }
	| { type: 'outside' };

export interface TrackIndex {
	/** Notes at an exact tick, in document order. */
	atTick: ReadonlyMap<number, readonly Note[]>;
	/** Every tick that holds at least one note, ascending. */
	ticks: readonly number[];
	/** Swatch colour per layer index, from the first note it plays; empty layers are absent. */
	layerColors: ReadonlyMap<number, string>;
}

/** A visit function receives notes in tick order and may not modify them. */
export type NoteVisitor = (note: Note) => void;

export function createTrackIndex(song: Song): TrackIndex {
	const buckets = new Map<number, Note[]>();
	const layerColors = new Map<number, string>();
	for (const note of song.notes) {
		const bucket = buckets.get(note.tick);
		if (bucket) bucket.push(note);
		else buckets.set(note.tick, [note]);
		if (!layerColors.has(note.layer)) layerColors.set(note.layer, instrumentColor(note.instrument));
	}
	return {
		atTick: buckets,
		ticks: [...buckets.keys()].sort((a, b) => a - b),
		layerColors,
	};
}

/** The layer rows a song actually uses, or `null` for a song without notes. */
export function usedRowRange(song: Song): RowRange | null {
	let first = Number.POSITIVE_INFINITY;
	let last = -1;
	for (const note of song.notes) {
		if (note.layer < first) first = note.layer;
		if (note.layer > last) last = note.layer;
	}
	return last < 0 ? null : { first, last };
}

/** Visits the notes of `[firstTick, lastTick]` only, without materialising them. */
export function forEachNoteBetween(
	index: TrackIndex,
	firstTick: number,
	lastTick: number,
	visit: NoteVisitor,
): void {
	for (let i = firstTickIndex(index.ticks, firstTick); i < index.ticks.length; i += 1) {
		const tick = index.ticks[i];
		if (tick > lastTick) return;
		for (const note of index.atTick.get(tick) ?? []) visit(note);
	}
}

function firstTickIndex(ticks: readonly number[], tick: number): number {
	let low = 0;
	let high = ticks.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (ticks[middle] < tick) low = middle + 1;
		else high = middle;
	}
	return low;
}

/** The note standing on a slot, if any: one cell carries one note, so no layer preference is due. */
export function noteAtCell(index: TrackIndex, tick: number, row: number): Note | null {
	const bucket = index.atTick.get(tick);
	if (!bucket) return null;
	for (const note of bucket) if (note.layer === row) return note;
	return null;
}

/**
 * What a screen point addresses: the ruler above, the gutter left, or a cell; rows past the last
 * layer are reported as outside so no gesture invents a layer a song does not have.
 */
export function hitTest(
	index: TrackIndex,
	camera: TrackCamera,
	x: number,
	y: number,
	rowCount: number,
): TrackHit {
	if (inRuler(y)) return { type: 'ruler' };
	const row = rowAtY(camera, y);
	if (x < TRACK_LAYOUT.gutterWidth) return { type: 'gutter', row };
	if (row < 0 || row >= rowCount) return { type: 'outside' };
	const tick = tickAtX(camera, x);
	const note = noteAtCell(index, tick, row);
	return note ? { type: 'note', tick, row, note } : { type: 'grid', tick, row };
}

/** Ticks and rows covered by a marquee rectangle, inclusive on both axes and inside the layers. */
export function cellsInRect(
	camera: TrackCamera,
	rect: Rect,
	rowCount: number,
): { ticks: TickRange; rows: RowRange } {
	const left = Math.min(rect.x, rect.x + rect.width);
	const right = Math.max(rect.x, rect.x + rect.width);
	const top = Math.max(rowToY(camera, camera.topRow), Math.min(rect.y, rect.y + rect.height));
	const bottom = Math.max(rect.y, rect.y + rect.height);
	return {
		ticks: { first: tickAtX(camera, left), last: tickAtX(camera, right) },
		rows: {
			first: Math.max(0, rowAtY(camera, top)),
			last: Math.min(Math.max(0, rowCount - 1), rowAtY(camera, bottom)),
		},
	};
}

/** Note ids whose cells fall inside a marquee rectangle. */
export function noteIdsInRect(
	index: TrackIndex,
	camera: TrackCamera,
	rect: Rect,
	rowCount: number,
): number[] {
	const { ticks, rows } = cellsInRect(camera, rect, rowCount);
	if (rows.last < rows.first) return [];
	const ids: number[] = [];
	forEachNoteBetween(index, ticks.first, ticks.last, (note) => {
		if (note.layer >= rows.first && note.layer <= rows.last) ids.push(note.id);
	});
	return ids;
}
