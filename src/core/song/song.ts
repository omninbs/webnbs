/**
 * Construction and read-only queries over the track document model.
 *
 * Every edit path builds songs through these helpers so ids are unique and derived extents never
 * hide content; callers mutate notes only through the edit layer, which owns undo.
 */

import { GAIN_UNITY } from '../music/gain';
import { PAN_FRONT } from '../music/pan';
import { resolveSong } from '../tracks/resolve';
import { DEFAULT_TEMPO, type Clip, type Note, type Song, type Instrument, type Track } from './types';

let nextId = 1;

/** Allocates a process-wide unique id for tracks, notes and clips. */
export function takeId(): number {
	return nextId++;
}

/** Ids come from the document, so a freshly decoded song must reseed the allocator past its own. */
export function reseedIds(song: Song): void {
	for (const track of song.tracks) {
		nextId = Math.max(nextId, track.id + 1);
		for (const note of track.notes) nextId = Math.max(nextId, note.id + 1);
		for (const clip of track.clips) nextId = Math.max(nextId, clip.id + 1);
	}
}

export function createTrack(name = ''): Track {
	return { id: takeId(), name, gain: GAIN_UNITY, pan: PAN_FRONT, muted: false, exposed: true, notes: [], clips: [] };
}

export function createClip(source: number, tick = 0): Clip {
	return { id: takeId(), tick, source };
}

export function createNote(init: Partial<Note> & Pick<Note, 'tick'>): Note {
	return {
		id: takeId(),
		instrument: 0,
		key: 45,
		gain: GAIN_UNITY,
		pan: PAN_FRONT,
		detune: 0,
		...init,
	};
}

export function createInstrument(init: Partial<Instrument> & Pick<Instrument, 'id'>): Instrument {
	return { name: '', sound: '', pressKey: false, key: 45, ...init };
}

/** A blank document with no tracks, the state a new file starts in; Global view offers the first slot. */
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
		tracks: [],
		instruments: [],
	};
}

/** Length is derived, never trusted: a song is at least one tick past its last audible note. */
export function contentLength(song: Pick<Song, 'length' | 'tracks'>): number {
	let end = 0;
	for (const note of resolveSong(song)) end = Math.max(end, note.tick);
	return Math.max(song.length, end + 1);
}

/** The first tick the arrangement occupies: zero, or the earliest negative note or loop tick. */
export function contentStart(song: Pick<Song, 'loop' | 'tracks'>): number {
	let start = 0;
	for (const note of resolveSong(song)) start = Math.min(start, note.tick);
	if (song.loop.enabled) start = Math.min(start, Math.floor(song.loop.start) || 0);
	return start;
}

/** The tick window playback repeats, or `null` when the document does not loop. */
export function loopWindow(song: Pick<Song, 'loop' | 'length' | 'tracks'>): { from: number; to: number } | null {
	if (!song.loop.enabled) return null;
	const to = contentLength(song);
	const from = Math.min(Math.floor(song.loop.start) || 0, Math.max(0, to - 1));
	return { from, to };
}

/** Every note in document order, paired with the track that owns it. */
export function trackNotes(song: Song): { track: Track; note: Note }[] {
	const entries: { track: Track; note: Note }[] = [];
	for (const track of song.tracks) {
		for (const note of track.notes) entries.push({ track, note });
	}
	return entries;
}

/** Every note in document order, flattened for read-only queries. */
export function flatNotes(song: Song): Note[] {
	const notes: Note[] = [];
	for (const track of song.tracks) notes.push(...track.notes);
	return notes;
}

/** Every clip in document order, paired with the track that owns it. */
export function trackClips(song: Song): { track: Track; clip: Clip }[] {
	const entries: { track: Track; clip: Clip }[] = [];
	for (const track of song.tracks) {
		for (const clip of track.clips) entries.push({ track, clip });
	}
	return entries;
}

/** The track owning one note id, if any. */
export function trackOfNote(song: Song, noteId: number): Track | undefined {
	return song.tracks.find((track) => track.notes.some((note) => note.id === noteId));
}

/** The track owning one clip id, if any. */
export function trackOfClip(song: Song, clipId: number): Track | undefined {
	return song.tracks.find((track) => track.clips.some((clip) => clip.id === clipId));
}

/** One note by id, with its track. */
export function findNote(song: Song, noteId: number): { track: Track; note: Note } | null {
	for (const track of song.tracks) {
		const note = track.notes.find((item) => item.id === noteId);
		if (note) return { track, note };
	}
	return null;
}

/** One clip by id, with its track. */
export function findClip(song: Song, clipId: number): { track: Track; clip: Clip } | null {
	for (const track of song.tracks) {
		const clip = track.clips.find((item) => item.id === clipId);
		if (clip) return { track, clip };
	}
	return null;
}

/** The last tick any note occupies, visible or hidden. */
export function lastTick(song: Song): number {
	let end = 0;
	for (const track of song.tracks) for (const note of track.notes) if (note.tick > end) end = note.tick;
	return end;
}

/** Note counts per track, in track order. */
export function notesPerTrack(song: Song): number[] {
	return song.tracks.map((track) => track.notes.length);
}
