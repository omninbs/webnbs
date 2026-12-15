/**
 * Track dependencies: which tracks may be placed as clips inside another track.
 *
 * An edge runs from host to source. The graph must stay acyclic, so a source is legal for a host
 * exactly when it is not the host and does not transitively depend on the host.
 */

import type { Song, Track } from '../song/types';
import { extentsOf } from './extent';

/** Tracks that depend on `id` through a placed clip, in song order. */
export function referrersOf(song: Pick<Song, 'tracks'>, id: number): Track[] {
	return song.tracks.filter((track) => track.id !== id && track.clips.some((clip) => clip.source === id));
}

/** Tracks that may be placed in `hostId`, in song order, with non-empty extents only. */
export function legalClipSources(song: Song, hostId: number): Track[] {
	const forbidden = forbiddenSources(song, hostId);
	const extents = extentsOf(song);
	return song.tracks.filter((track) => !forbidden.has(track.id) && extents.get(track.id) != null);
}

/** Whether `sourceId` may be placed in `hostId`. */
export function isLegalClipSource(song: Song, hostId: number, sourceId: number): boolean {
	if (sourceId === hostId) return false;
	if (extentMissing(song, sourceId)) return false;
	const paths = reverseAdjacency(song);
	const visited = new Set<number>([hostId]);
	const queue = [hostId];
	while (queue.length > 0) {
		const current = queue.shift() as number;
		for (const host of paths.get(current) ?? []) {
			if (visited.has(host)) continue;
			visited.add(host);
			queue.push(host);
		}
	}
	return !visited.has(sourceId);
}

/** Raised when a document edit would create a missing clip source or a cycle. */
export class ClipDependencyError extends Error {
	constructor(detail: string) {
		super(`track dependency: ${detail}`);
		this.name = 'ClipDependencyError';
	}
}

/** Rejects a clip graph that references a missing source or contains a cycle. */
export function assertValidClipGraph(song: Pick<Song, 'tracks'>): void {
	const ids = new Set(song.tracks.map((track) => track.id));
	for (const track of song.tracks) {
		for (const clip of track.clips) {
			if (!ids.has(clip.source)) throw new ClipDependencyError(`clip ${clip.id} references missing track ${clip.source}`);
		}
	}
	const cycle = dependencyCycle(song as Song);
	if (cycle) throw new ClipDependencyError(`cycle ${cycle.join(' -> ')}`);
}

/** First dependency cycle found, as track ids, or `null` when the graph is acyclic. */
export function dependencyCycle(song: Song): number[] | null {
	const tracks = new Map(song.tracks.map((track) => [track.id, track]));
	const state = new Map<number, 0 | 1 | 2>();
	const stack: number[] = [];
	const visit = (id: number): number[] | null => {
		const current = state.get(id) ?? 0;
		if (current === 1) return [...stack.slice(stack.indexOf(id)), id];
		if (current === 2) return null;
		state.set(id, 1);
		stack.push(id);
		for (const clip of tracks.get(id)?.clips ?? []) {
			if (!tracks.has(clip.source)) continue;
			const cycle = visit(clip.source);
			if (cycle) return cycle;
		}
		stack.pop();
		state.set(id, 2);
		return null;
	};
	for (const track of song.tracks) {
		const cycle = visit(track.id);
		if (cycle) return cycle;
	}
	return null;
}

function forbiddenSources(song: Song, hostId: number): Set<number> {
	const reverse = reverseAdjacency(song);
	const forbidden = new Set<number>([hostId]);
	const queue = [hostId];
	while (queue.length > 0) {
		const current = queue.shift() as number;
		for (const host of reverse.get(current) ?? []) {
			if (forbidden.has(host)) continue;
			forbidden.add(host);
			queue.push(host);
		}
	}
	return forbidden;
}

/** Map source id to the hosts that place it, the direction the filter walks. */
function reverseAdjacency(song: Song): Map<number, number[]> {
	const reverse = new Map<number, number[]>();
	for (const host of song.tracks) {
		for (const clip of host.clips) {
			const list = reverse.get(clip.source);
			if (list) list.push(host.id);
			else reverse.set(clip.source, [host.id]);
		}
	}
	return reverse;
}

function extentMissing(song: Song, trackId: number): boolean {
	return extentsOf(song).get(trackId) == null;
}
