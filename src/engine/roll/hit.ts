/**
 * Hit-testing and the note index that keeps every query proportional to what is on screen.
 *
 * A song holds tens of thousands of notes while a viewport shows a few hundred, so notes are
 * bucketed by tick and every query walks the visible ticks only — no draw or hit path ever scans
 * the whole document.
 *
 * The index is a read-only projection of one song object: it is built once per document identity
 * and never updated in place, so an edit must publish a new song for the index to follow it.
 * Every coordinate here goes through the camera, so a hit names the cell the painter drew.
 */

import { KEY_MAX, KEY_MIN, type Note, type Song } from '@/core/song/types';
import {
	ROLL_LAYOUT,
	keyAtY,
	xToTick,
	type Camera,
	type KeyRange,
	type Rect,
	type TickRange,
} from './camera';

/**
 * What the pointer is over. `grid` carries the cell the pointer would edit; `outside` is a pitch row
 * past the end of the keyboard, which the camera may show but no edit may address.
 */
export type Hit =
	| { type: 'ruler'; tick: number }
	| { type: 'keys'; key: number }
	| { type: 'outside' }
	| { type: 'grid'; tick: number; key: number }
	| { type: 'note'; tick: number; key: number; note: Note };

export interface NoteIndex {
	/** Notes at an exact tick, in document order. */
	atTick: ReadonlyMap<number, readonly Note[]>;
	/** Every tick that holds at least one note, ascending. */
	ticks: readonly number[];
}

/** A visit function receives notes in tick order and may not modify them. */
export type NoteVisitor = (note: Note) => void;

export function createNoteIndex(song: Song): NoteIndex {
	const buckets = new Map<number, Note[]>();
	for (const note of song.notes) {
		const bucket = buckets.get(note.tick);
		if (bucket) bucket.push(note);
		else buckets.set(note.tick, [note]);
	}
	return { atTick: buckets, ticks: [...buckets.keys()].sort((a, b) => a - b) };
}

/** Visits the notes of `[firstTick, lastTick]` only, without materialising them. */
export function forEachNoteBetween(
	index: NoteIndex,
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

/** The note a click lands on at a cell, preferring the active layer when several share it. */
export function noteAtCell(
	index: NoteIndex,
	tick: number,
	key: number,
	activeLayer: number,
): Note | null {
	const bucket = index.atTick.get(tick);
	if (!bucket) return null;
	let fallback: Note | null = null;
	for (const note of bucket) {
		if (note.key !== key) continue;
		if (note.layer === activeLayer) return note;
		fallback ??= note;
	}
	return fallback;
}

export function hitTest(
	index: NoteIndex,
	camera: Camera,
	x: number,
	y: number,
	activeLayer: number,
): Hit {
	if (y < ROLL_LAYOUT.rulerHeight) return { type: 'ruler', tick: tickAtX(camera, x) };
	if (x < ROLL_LAYOUT.keyColumnWidth) return { type: 'keys', key: keyAtY(camera, y) };
	const key = keyAtY(camera, y);
	if (key < KEY_MIN || key > KEY_MAX) return { type: 'outside' };
	const tick = tickAtX(camera, x);
	const note = noteAtCell(index, tick, key, activeLayer);
	return note ? { type: 'note', tick, key, note } : { type: 'grid', tick, key };
}

/**
 * Whole ticks to the left of a screen x; the fractional cell under the pointer belongs to it.
 *
 * The key column is not grid, so a press inside it addresses the leftmost visible tick rather than
 * a tick that is painted nowhere.
 */
export function tickAtX(camera: Camera, x: number): number {
	return Math.max(0, Math.floor(xToTick(camera, Math.max(ROLL_LAYOUT.keyColumnWidth, x))));
}

/** Ticks and keys covered by a marquee rectangle, inclusive on both axes. */
export function cellsInRect(
	camera: Camera,
	rect: Rect,
): { ticks: TickRange; keys: KeyRange } {
	const left = Math.min(rect.x, rect.x + rect.width);
	const right = Math.max(rect.x, rect.x + rect.width);
	const top = Math.min(rect.y, rect.y + rect.height);
	const bottom = Math.max(rect.y, rect.y + rect.height);
	return {
		ticks: { first: tickAtX(camera, left), last: tickAtX(camera, right) },
		keys: { top: keyAtY(camera, top), bottom: keyAtY(camera, bottom) },
	};
}

/** Note ids whose cells fall inside a marquee rectangle. */
export function noteIdsInRect(
	index: NoteIndex,
	camera: Camera,
	rect: Rect,
): number[] {
	const { ticks, keys } = cellsInRect(camera, rect);
	const ids: number[] = [];
	forEachNoteBetween(index, ticks.first, ticks.last, (note) => {
		if (note.key >= keys.bottom && note.key <= keys.top) ids.push(note.id);
	});
	return ids;
}
