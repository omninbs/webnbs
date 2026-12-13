/**
 * Construction and read-only queries over the document model.
 *
 * Every edit path builds songs through these helpers so an id is never reused and a length never
 * hides a note; everything here is pure and returns either a new value or a cheap derived view.
 *
 * Callers may mutate a note in place only through the edit layer, which owns undo; these helpers
 * accept a song and never keep a reference to it.
 */

import { DEFAULT_TEMPO, PAN_CENTER, type Layer, type Note, type Song, type Instrument } from './types';

let nextId = 1;

/** Allocates a process-wide unique id for notes and layers. */
export function takeId(): number {
	return nextId++;
}

/** Ids come from the document, so a freshly decoded song must reseed the allocator past its own. */
export function reseedIds(song: Song): void {
	for (const note of song.notes) nextId = Math.max(nextId, note.id + 1);
	for (const layer of song.layers) nextId = Math.max(nextId, layer.id + 1);
}

export function createLayer(name = ''): Layer {
	return { id: takeId(), name, volume: 100, pan: PAN_CENTER, locked: false };
}

export function createNote(init: Partial<Note> & Pick<Note, 'tick' | 'layer'>): Note {
	return {
		id: takeId(),
		instrument: 0,
		key: 45,
		velocity: 100,
		pan: PAN_CENTER,
		detune: 0,
		...init,
	};
}

export function createInstrument(init: Partial<Instrument> & Pick<Instrument, 'id'>): Instrument {
	return { name: '', sound: '', pressKey: false, key: 45, ...init };
}

/** A blank document with one layer, the state a new file starts in. */
export function emptySong(): Song {
	return {
		version: 6,
		name: 'Untitled',
		author: '',
		originalAuthor: '',
		description: '',
		tempo: DEFAULT_TEMPO,
		timeSignature: 4,
		length: 128,
		loop: { enabled: false, count: 0, start: 0 },
		layers: [createLayer('Layer 1')],
		notes: [],
		instruments: [],
	};
}

/** Length is derived, never trusted: a song is at least one tick past its last note. */
export function contentLength(song: Song): number {
	let end = 0;
	for (const note of song.notes) end = Math.max(end, note.tick);
	return Math.max(song.length, end + 1);
}

/**
 * The first tick the document occupies: zero, or the earliest negative tick a note or a loop uses.
 *
 * Time runs both ways, so the extent of a song is this floor and `contentLength` above it; a surface
 * frames the two together instead of assuming that tick 0 is the left edge of everything.
 */
export function contentStart(song: Song): number {
	let start = 0;
	for (const note of song.notes) start = Math.min(start, note.tick);
	if (song.loop.enabled) start = Math.min(start, Math.floor(song.loop.start) || 0);
	return start;
}

/**
 * The tick window playback repeats, or `null` when the document does not loop.
 *
 * NBS stores where a loop starts and how many times it may repeat; the window itself always runs from
 * that tick to the end of the song. Deriving it in one place keeps the clock, the shading and the
 * inspector from disagreeing about which tick is the start.
 */
export function loopWindow(song: Song): { from: number; to: number } | null {
	if (!song.loop.enabled) return null;
	const to = contentLength(song);
	const from = Math.min(Math.floor(song.loop.start) || 0, Math.max(0, to - 1));
	return { from, to };
}

/** The one slot a note occupies: the format and the roll hold a single note per tick and layer. */
export function slotKey(tick: number, layer: number): string {
	return `${tick}:${layer}`;
}

/** The note standing on one slot, if any, so a writer or an editor never places a second one. */
export function noteAt(song: Song, tick: number, layer: number): Note | undefined {
	return song.notes.find((note) => note.tick === tick && note.layer === layer);
}

/** `tick:layer` keys of every note, for hit-testing and duplicate rejection. */
export function noteSlots(song: Song): Map<string, Note> {
	const slots = new Map<string, Note>();
	for (const note of song.notes) slots.set(slotKey(note.tick, note.layer), note);
	return slots;
}

export function lastTick(song: Song): number {
	let end = 0;
	for (const note of song.notes) if (note.tick > end) end = note.tick;
	return end;
}

/** Note counts per layer, in `Song.layers` order. */
export function notesPerLayer(song: Song): number[] {
	const counts = song.layers.map(() => 0);
	for (const note of song.notes) counts[note.layer] = (counts[note.layer] ?? 0) + 1;
	return counts;
}
