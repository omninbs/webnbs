/**
 * Track resolution: expand exposed tracks and their nested clips into effective notes.
 *
 * Track volume multiplies along the nesting chain, pan offsets add, and any muted ancestor removes
 * the event. The result is derived data for playback, rendering and export; the document keeps
 * only the source notes and clip references.
 */

import { PAN_CENTER, VELOCITY_MAX, type Note, type Song } from '../song/types';

export interface ResolvedNote extends Note {
	/** Top-level exposed track the event belongs to. */
	topTrack: number;
	/** Track that owns the source note. */
	sourceTrack: number;
	/** Combined linear gain of every track volume on the chain, `0`-`1`. */
	gain: number;
}

/** Effective notes of the global arrangement, in track order and then event order. */
export function resolveSong(song: Pick<Song, 'tracks'>): ResolvedNote[] {
	const notes: ResolvedNote[] = [];
	for (const track of song.tracks) {
		if (!track.exposed) continue;
		resolveTrackInto(song, track.id, notes, track.id, 0, 1, 0, new Set());
	}
	return notes;
}

/** Effective notes of several top-level tracks; hidden templates resolve when explicitly named. */
export function resolveTracks(song: Pick<Song, 'tracks'>, trackIds: readonly number[]): ResolvedNote[] {
	const notes: ResolvedNote[] = [];
	const seen = new Set<number>();
	for (const trackId of trackIds) {
		if (seen.has(trackId) || !song.tracks.some((track) => track.id === trackId)) continue;
		seen.add(trackId);
		resolveTrackInto(song, trackId, notes, trackId, 0, 1, 0, new Set());
	}
	return notes;
}

/** Effective notes of one track as a top-level source. */
export function resolveTrack(song: Pick<Song, 'tracks'>, trackId: number): ResolvedNote[] {
	const notes: ResolvedNote[] = [];
	resolveTrackInto(song, trackId, notes, trackId, 0, 1, 0, new Set());
	return notes;
}

function resolveTrackInto(
	song: Pick<Song, 'tracks'>,
	trackId: number,
	out: ResolvedNote[],
	topTrack: number,
	offset: number,
	gain: number,
	panOffset: number,
	visiting: Set<number>,
): void {
	if (visiting.has(trackId)) return;
	const track = song.tracks.find((item) => item.id === trackId);
	if (!track) return;
	visiting.add(trackId);
	const nextGain = gain * clamp(track.volume, 0, 100) / 100;
	const nextPan = panOffset + (clamp(track.pan, 0, 200) - PAN_CENTER);
	if (track.muted) {
		visiting.delete(trackId);
		return;
	}
	for (const note of track.notes) {
		out.push({
			...note,
			id: note.id,
			tick: note.tick + offset,
			velocity: clamp(note.velocity, 0, VELOCITY_MAX),
			pan: clamp(note.pan + nextPan, 0, 200),
			topTrack,
			sourceTrack: trackId,
			gain: nextGain,
		});
	}
	for (const clip of track.clips) {
		if (clip.source === trackId) continue;
		const before = new Set(visiting);
		resolveTrackInto(song, clip.source, out, topTrack, offset + clip.tick, nextGain, nextPan, before);
	}
	visiting.delete(trackId);
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}
