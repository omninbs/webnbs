/**
 * The closed set of song mutations over tracks, notes, clips and metadata.
 *
 * Applying an operation returns a new song and leaves the input untouched; each operation derives
 * its own inverse from the state it actually saw, so undo stays exact through batches and moves.
 */

import type { Clip, Note, Song, Track } from '../song/types';
import { assertValidClipGraph } from '../tracks/dependency';

export type NotePatch = Partial<Omit<Note, 'id'>>;
export type ClipPatch = Partial<Pick<Clip, 'tick' | 'source'>>;
export interface NoteMoveOp {
	id: number;
	/** Destination track id. */
	track: number;
	tick: number;
	key?: number;
}
export interface ClipMoveOp {
	id: number;
	track: number;
	tick: number;
}

/** One change to the song, the layer this module owns. */
export type SongOp =
	| { kind: 'add-notes'; track: number; notes: Note[] }
	| { kind: 'remove-notes'; ids: number[] }
	| { kind: 'update-notes'; ids: number[]; patch: NotePatch }
	| { kind: 'replace-notes'; track: number; notes: Note[] }
	| { kind: 'move-notes'; moves: readonly NoteMoveOp[] }
	| { kind: 'add-clips'; track: number; clips: Clip[] }
	| { kind: 'remove-clips'; ids: number[] }
	| { kind: 'update-clips'; ids: number[]; patch: ClipPatch }
	| { kind: 'replace-clips'; track: number; clips: Clip[] }
	| { kind: 'move-clips'; moves: readonly ClipMoveOp[] }
	| { kind: 'set-tracks'; tracks: Track[] }
	| { kind: 'set-metadata'; patch: Partial<Omit<Song, 'tracks' | 'instruments'>> };

/** Operations applied in order as one undo step, whatever kind they are. */
export interface BatchOp<Op> {
	kind: 'batch';
	ops: readonly Op[];
}

export type EditOp = SongOp | BatchOp<EditOp>;

export interface AppliedOp {
	song: Song;
	inverse: EditOp;
}

export function applyOps(song: Song, ops: readonly EditOp[]): AppliedOp {
	let current = song;
	const inverses: EditOp[] = [];
	for (const op of ops) {
		const applied = applyOp(current, op);
		current = applied.song;
		inverses.unshift(applied.inverse);
	}
	return { song: current, inverse: { kind: 'batch', ops: inverses } };
}

export function applyOp(song: Song, op: EditOp): AppliedOp {
	if (op.kind === 'batch') return applyOps(song, op.ops);
	switch (op.kind) {
		case 'add-notes':
			return addNotes(song, op.track, op.notes);
		case 'remove-notes':
			return removeNotes(song, op);
		case 'update-notes':
			return updateNotes(song, op);
		case 'replace-notes':
			return replaceNotes(song, op.track, op.notes);
		case 'move-notes':
			return moveNotes(song, op.moves);
		case 'add-clips':
			return addClips(song, op.track, op.clips);
		case 'remove-clips':
			return removeClips(song, op);
		case 'update-clips':
			return updateClips(song, op);
		case 'replace-clips':
			return replaceClips(song, op.track, op.clips);
		case 'move-clips':
			return moveClips(song, op.moves);
		case 'set-tracks': {
			const next = { ...song, tracks: op.tracks };
			assertValidClipGraph(next);
			return { song: next, inverse: { kind: 'set-tracks', tracks: song.tracks } };
		}
		case 'set-metadata': {
			const previous: Partial<Omit<Song, 'tracks' | 'instruments'>> = {};
			for (const key of Object.keys(op.patch) as (keyof typeof previous)[]) {
				Object.assign(previous, { [key]: song[key] });
			}
			return { song: { ...song, ...op.patch }, inverse: { kind: 'set-metadata', patch: previous } };
		}
	}
}

function addNotes(song: Song, trackId: number, notes: Note[]): AppliedOp {
	if (notes.length === 0 || !song.tracks.some((track) => track.id === trackId)) return { song, inverse: { kind: 'remove-notes', ids: [] } };
	return {
		song: withTrack(song, trackId, (track) => ({ ...track, notes: [...track.notes, ...notes] })),
		inverse: { kind: 'remove-notes', ids: notes.map((note) => note.id) },
	};
}

function removeNotes(song: Song, op: { kind: 'remove-notes'; ids: number[] }): AppliedOp {
	if (op.ids.length === 0) return { song, inverse: op };
	const doomed = new Set(op.ids);
	const restored: { track: number; notes: Note[] }[] = [];
	let changed = false;
	const tracks = song.tracks.map((track) => {
		const kept: Note[] = [];
		for (const note of track.notes) {
			if (doomed.has(note.id)) {
				changed = true;
				const entry = restored.find((item) => item.track === track.id);
				if (entry) entry.notes.push(note);
				else restored.push({ track: track.id, notes: [note] });
			} else kept.push(note);
		}
		return kept.length === track.notes.length ? track : { ...track, notes: kept };
	});
	if (!changed) return { song, inverse: op };
	const inverseOps = restored.map((entry) => ({ kind: 'add-notes' as const, track: entry.track, notes: entry.notes }));
	return { song: { ...song, tracks }, inverse: inverseOps.length === 1 ? inverseOps[0] : { kind: 'batch', ops: inverseOps } };
}

function updateNotes(song: Song, op: { kind: 'update-notes'; ids: number[]; patch: NotePatch }): AppliedOp {
	if (op.ids.length === 0) return { song, inverse: op };
	const targets = new Set(op.ids);
	const previous: { id: number; patch: NotePatch }[] = [];
	let changed = false;
	const tracks = song.tracks.map((track) => {
		let touched = false;
		const notes = track.notes.map((note) => {
			if (!targets.has(note.id)) return note;
			const before: NotePatch = {};
			for (const key of Object.keys(op.patch) as (keyof NotePatch)[]) {
				Object.assign(before, { [key]: note[key] });
			}
			const next = { ...note, ...op.patch };
			if (sameNote(note, next)) return note;
			previous.push({ id: note.id, patch: before });
			touched = true;
			changed = true;
			return next;
		});
		return touched ? { ...track, notes } : track;
	});
	if (!changed) return { song, inverse: op };
	const inverse: EditOp = {
		kind: 'batch',
		ops: previous.map((entry) => ({ kind: 'update-notes', ids: [entry.id], patch: entry.patch })),
	};
	return { song: { ...song, tracks }, inverse };
}

function replaceNotes(song: Song, trackId: number, incoming: Note[]): AppliedOp {
	const track = song.tracks.find((item) => item.id === trackId);
	if (!track) return { song, inverse: { kind: 'batch', ops: [] } };
	if (incoming.length === 0) return { song, inverse: { kind: 'batch', ops: [] } };
	const byId = new Map(incoming.map((note) => [note.id, note]));
	const previous: Note[] = [];
	const added: number[] = [];
	const notes = track.notes.map((note) => {
		const next = byId.get(note.id);
		if (!next) return note;
		previous.push(note);
		return next;
	});
	const existing = new Set(track.notes.map((note) => note.id));
	for (const note of incoming) {
		if (existing.has(note.id)) continue;
		added.push(note.id);
		notes.push(note);
	}
	if (previous.length === 0 && added.length === 0) return { song, inverse: { kind: 'batch', ops: [] } };
	const inverseOps: EditOp[] = [];
	if (added.length > 0) inverseOps.push({ kind: 'remove-notes', ids: added });
	if (previous.length > 0) inverseOps.push({ kind: 'replace-notes', track: trackId, notes: previous });
	const nextSong = withTrack(song, trackId, (item) => ({ ...item, notes }));
	const inverse: EditOp = inverseOps.length === 1 ? inverseOps[0] : { kind: 'batch', ops: inverseOps };
	return { song: nextSong, inverse };
}

function moveNotes(song: Song, moves: readonly NoteMoveOp[]): AppliedOp {
	if (moves.length === 0) return { song, inverse: { kind: 'batch', ops: [] } };
	let current = song;
	const undo: NoteMoveOp[] = [];
	for (const move of moves) {
		const found = findNoteEntry(current, move.id);
		if (!found) continue;
		const target = current.tracks.find((track) => track.id === move.track);
		if (!target) continue;
		const before = found.note;
		const nextTick = move.tick;
		const nextKey = move.key ?? before.key;
		if (found.trackId === move.track && before.tick === nextTick && before.key === nextKey) continue;
		undo.unshift({ id: move.id, track: found.trackId, tick: before.tick, key: before.key });
		const updated: Note = { ...before, tick: nextTick, key: nextKey };
		current = {
			...current,
			tracks: current.tracks.map((track) => {
				if (track.id === found.trackId && track.id === move.track) {
					return { ...track, notes: track.notes.map((note) => (note.id === move.id ? updated : note)) };
				}
				if (track.id === found.trackId) return { ...track, notes: track.notes.filter((note) => note.id !== move.id) };
				if (track.id === move.track) return { ...track, notes: [...track.notes, updated] };
				return track;
			}),
		};
	}
	if (undo.length === 0) return { song, inverse: { kind: 'batch', ops: [] } };
	return { song: current, inverse: { kind: 'move-notes', moves: undo } };
}

function addClips(song: Song, trackId: number, clips: Clip[]): AppliedOp {
	if (clips.length === 0 || !song.tracks.some((track) => track.id === trackId)) return { song, inverse: { kind: 'remove-clips', ids: [] } };
	const next = withTrack(song, trackId, (track) => ({ ...track, clips: [...track.clips, ...clips] }));
	assertValidClipGraph(next);
	return {
		song: next,
		inverse: { kind: 'remove-clips', ids: clips.map((clip) => clip.id) },
	};
}

function removeClips(song: Song, op: { kind: 'remove-clips'; ids: number[] }): AppliedOp {
	if (op.ids.length === 0) return { song, inverse: op };
	const doomed = new Set(op.ids);
	const restored: { track: number; clips: Clip[] }[] = [];
	let changed = false;
	const tracks = song.tracks.map((track) => {
		const kept: Clip[] = [];
		for (const clip of track.clips) {
			if (doomed.has(clip.id)) {
				changed = true;
				const entry = restored.find((item) => item.track === track.id);
				if (entry) entry.clips.push(clip);
				else restored.push({ track: track.id, clips: [clip] });
			} else kept.push(clip);
		}
		return kept.length === track.clips.length ? track : { ...track, clips: kept };
	});
	if (!changed) return { song, inverse: op };
	const inverseOps = restored.map((entry) => ({ kind: 'add-clips' as const, track: entry.track, clips: entry.clips }));
	return { song: { ...song, tracks }, inverse: inverseOps.length === 1 ? inverseOps[0] : { kind: 'batch', ops: inverseOps } };
}

function updateClips(song: Song, op: { kind: 'update-clips'; ids: number[]; patch: ClipPatch }): AppliedOp {
	if (op.ids.length === 0) return { song, inverse: op };
	const targets = new Set(op.ids);
	const previous: { id: number; patch: ClipPatch }[] = [];
	let changed = false;
	const tracks = song.tracks.map((track) => {
		let touched = false;
		const clips = track.clips.map((clip) => {
			if (!targets.has(clip.id)) return clip;
			const next = { ...clip, ...op.patch };
			if (next.tick === clip.tick && next.source === clip.source) return clip;
			const before: ClipPatch = { tick: clip.tick, source: clip.source };
			previous.push({ id: clip.id, patch: before });
			touched = true;
			changed = true;
			return next;
		});
		return touched ? { ...track, clips } : track;
	});
	if (!changed) return { song, inverse: op };
	const next = { ...song, tracks };
	assertValidClipGraph(next);
	const inverse: EditOp = {
		kind: 'batch',
		ops: previous.map((entry) => ({ kind: 'update-clips', ids: [entry.id], patch: entry.patch })),
	};
	return { song: next, inverse };
}

function replaceClips(song: Song, trackId: number, incoming: Clip[]): AppliedOp {
	const track = song.tracks.find((item) => item.id === trackId);
	if (!track) return { song, inverse: { kind: 'batch', ops: [] } };
	if (incoming.length === 0) return { song, inverse: { kind: 'batch', ops: [] } };
	const byId = new Map(incoming.map((clip) => [clip.id, clip]));
	const previous: Clip[] = [];
	const added: number[] = [];
	const clips = track.clips.map((clip) => {
		const next = byId.get(clip.id);
		if (!next) return clip;
		previous.push(clip);
		return next;
	});
	const existing = new Set(track.clips.map((clip) => clip.id));
	for (const clip of incoming) {
		if (existing.has(clip.id)) continue;
		added.push(clip.id);
		clips.push(clip);
	}
	if (previous.length === 0 && added.length === 0) return { song, inverse: { kind: 'batch', ops: [] } };
	const inverseOps: EditOp[] = [];
	if (added.length > 0) inverseOps.push({ kind: 'remove-clips', ids: added });
	if (previous.length > 0) inverseOps.push({ kind: 'replace-clips', track: trackId, clips: previous });
	const nextSong = withTrack(song, trackId, (item) => ({ ...item, clips }));
	assertValidClipGraph(nextSong);
	const inverse: EditOp = inverseOps.length === 1 ? inverseOps[0] : { kind: 'batch', ops: inverseOps };
	return { song: nextSong, inverse };
}

function moveClips(song: Song, moves: readonly ClipMoveOp[]): AppliedOp {
	if (moves.length === 0) return { song, inverse: { kind: 'batch', ops: [] } };
	let current = song;
	const undo: ClipMoveOp[] = [];
	for (const move of moves) {
		const found = findClipEntry(current, move.id);
		if (!found) continue;
		const target = current.tracks.find((track) => track.id === move.track);
		if (!target) continue;
		const updated: Clip = { ...found.clip, tick: move.tick };
		if (found.trackId === move.track && found.clip.tick === move.tick) continue;
		undo.unshift({ id: move.id, track: found.trackId, tick: found.clip.tick });
		current = {
			...current,
			tracks: current.tracks.map((track) => {
				if (track.id === found.trackId && track.id === move.track) {
					return { ...track, clips: track.clips.map((clip) => (clip.id === move.id ? updated : clip)) };
				}
				if (track.id === found.trackId) return { ...track, clips: track.clips.filter((clip) => clip.id !== move.id) };
				if (track.id === move.track) return { ...track, clips: [...track.clips, updated] };
				return track;
			}),
		};
	}
	if (undo.length === 0) return { song, inverse: { kind: 'batch', ops: [] } };
	assertValidClipGraph(current);
	return { song: current, inverse: { kind: 'move-clips', moves: undo } };
}

function withTrack(song: Song, trackId: number, patch: (track: Track) => Track): Song {
	return { ...song, tracks: song.tracks.map((track) => (track.id === trackId ? patch(track) : track)) };
}

function findNoteEntry(song: Song, id: number): { trackId: number; note: Note } | null {
	for (const track of song.tracks) {
		const note = track.notes.find((item) => item.id === id);
		if (note) return { trackId: track.id, note };
	}
	return null;
}

function findClipEntry(song: Song, id: number): { trackId: number; clip: Clip } | null {
	for (const track of song.tracks) {
		const clip = track.clips.find((item) => item.id === id);
		if (clip) return { trackId: track.id, clip };
	}
	return null;
}

function sameNote(left: Note, right: Note): boolean {
	return (
		left.tick === right.tick
		&& left.instrument === right.instrument
		&& left.key === right.key
		&& left.velocity === right.velocity
		&& left.pan === right.pan
		&& left.detune === right.detune
	);
}
