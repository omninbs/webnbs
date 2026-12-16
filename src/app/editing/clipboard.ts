/**
 * Copy, cut and paste of the current selection across tracks.
 *
 * The clipboard keeps notes as offsets from the earliest copied tick, lowest key and first track, so a
 * paste preserves timing, pitch and relative track placement. Paste allocates fresh ids and appends
 * to the target tracks; tracks are multisets, so no existing note is overwritten.
 */

import type { EditOp } from '@/core/edit/ops';
import type { Gain } from '@/core/music/gain';
import type { PanAngle } from '@/core/music/pan';
import { createNote } from '@/core/song/song';
import type { Note, Song } from '@/core/song/types';

/** One copied note, placed relative to the clipboard origin. */
export interface ClipNote {
	tickOffset: number;
	/** Track index above the topmost copied track. */
	trackOffset: number;
	keyOffset: number;
	instrument: number;
	gain: Gain;
	pan: PanAngle;
	detune: number;
}

export interface Clipboard {
	originTick: number;
	originKey: number;
	notes: ClipNote[];
}

/** Where a paste lands: the tick and track id the clipboard origin maps onto. */
export interface PasteTarget {
	tick: number;
	track: number;
}

export interface PasteResult {
	ops: EditOp[];
	notes: Note[];
	tracks: number[];
}

let clipboard: Clipboard | null = null;

export function copySelection(song: Song, ids: ReadonlySet<number>): void {
	const entries = selectedIn(song, ids);
	if (entries.length > 0) clipboard = clipboardFrom(entries);
}

export function cutSelection(song: Song, ids: ReadonlySet<number>): EditOp[] {
	const entries = selectedIn(song, ids);
	if (entries.length === 0) return [];
	clipboard = clipboardFrom(entries);
	return [{ kind: 'remove-notes', ids: entries.map((entry) => entry.note.id) }];
}

/** Adds the clipboard at a tick and track id, preserving relative track offsets. */
export function pasteSelection(song: Song, target: PasteTarget): PasteResult {
	const current = clipboard;
	if (!current) return { ops: [], notes: [], tracks: [] };
	const tick = Math.round(target.tick);
	const baseIndex = Math.max(0, song.tracks.findIndex((track) => track.id === target.track));
	const baseTrack = song.tracks[baseIndex] ?? song.tracks[0];
	if (!baseTrack) return { ops: [], notes: [], tracks: [] };
	const byTrack = new Map<number, Note[]>();
	const notes: Note[] = [];
	for (const entry of current.notes) {
		const index = Math.min(song.tracks.length - 1, Math.max(0, baseIndex + entry.trackOffset));
		const track = song.tracks[index] ?? baseTrack;
		const note = createNote({
			tick: tick + entry.tickOffset,
			instrument: entry.instrument,
			key: current.originKey + entry.keyOffset,
			gain: entry.gain,
			pan: entry.pan,
			detune: entry.detune,
		});
		const bucket = byTrack.get(track.id) ?? [];
		bucket.push(note);
		byTrack.set(track.id, bucket);
		notes.push(note);
	}
	const ops: EditOp[] = [...byTrack].map(([track, list]) => ({ kind: 'add-notes', track, notes: list }));
	return { ops, notes, tracks: [...byTrack.keys()] };
}

export function hasClipboard(): boolean {
	return clipboard !== null;
}

function selectedIn(song: Song, ids: ReadonlySet<number>): { trackIndex: number; note: Note }[] {
	const entries: { trackIndex: number; note: Note }[] = [];
	song.tracks.forEach((track, trackIndex) => {
		for (const note of track.notes) if (ids.has(note.id)) entries.push({ trackIndex, note });
	});
	return entries;
}

function clipboardFrom(entries: readonly { trackIndex: number; note: Note }[]): Clipboard {
	const first = entries[0];
	let originTick = first.note.tick;
	let originKey = first.note.key;
	let originTrack = first.trackIndex;
	for (const { trackIndex, note } of entries) {
		originTick = Math.min(originTick, note.tick);
		originKey = Math.min(originKey, note.key);
		originTrack = Math.min(originTrack, trackIndex);
	}
	return {
		originTick,
		originKey,
		notes: entries.map(({ trackIndex, note }) => ({
			tickOffset: note.tick - originTick,
			trackOffset: trackIndex - originTrack,
			keyOffset: note.key - originKey,
			instrument: note.instrument,
			gain: note.gain,
			pan: note.pan,
			detune: note.detune,
		})),
	};
}
