/**
 * Track extents: the minimal bounding box of a track's own notes and placed clips.
 *
 * Local tick 0 is the track's origin; a note occupies `[tick, tick + 1)` and a clip maps the source
 * track's extent by its placement tick. The extent is derived data and never stored.
 */

import type { Song, Track } from '../song/types';

export interface TrackExtent {
	start: number;
	end: number;
}

/** The extent of one track, or `null` when it holds no notes or resolved clips. */
export function extentOf(
	song: Song,
	trackId: number,
	memo = new Map<number, TrackExtent | null>(),
	visiting = new Set<number>(),
): TrackExtent | null {
	if (memo.has(trackId)) return memo.get(trackId) ?? null;
	const track = trackById(song, trackId);
	if (!track) return null;
	if (visiting.has(trackId)) return null;
	visiting.add(trackId);
	const extent = computeExtent(song, track, memo, visiting);
	visiting.delete(trackId);
	memo.set(trackId, extent);
	return extent;
}

/** Every track's extent, computed once per track. */
export function extentsOf(song: Song): Map<number, TrackExtent | null> {
	const memo = new Map<number, TrackExtent | null>();
	const visiting = new Set<number>();
	for (const track of song.tracks) extentOf(song, track.id, memo, visiting);
	return memo;
}

function computeExtent(
	song: Song,
	track: Track,
	memo: Map<number, TrackExtent | null>,
	visiting: Set<number>,
): TrackExtent | null {
	let start = Number.POSITIVE_INFINITY;
	let end = Number.NEGATIVE_INFINITY;
	for (const note of track.notes) {
		start = Math.min(start, note.tick);
		end = Math.max(end, note.tick + 1);
	}
	for (const clip of track.clips) {
		if (clip.source === track.id) continue;
		const source = extentOf(song, clip.source, memo, visiting);
		if (!source) continue;
		start = Math.min(start, clip.tick + source.start);
		end = Math.max(end, clip.tick + source.end);
	}
	return Number.isFinite(start) && Number.isFinite(end) ? { start, end } : null;
}

function trackById(song: Song, id: number): Track | undefined {
	return song.tracks.find((track) => track.id === id);
}
