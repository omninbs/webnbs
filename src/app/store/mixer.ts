/**
 * The listening state of the mixer: which tracks may sound right now.
 *
 * Mute and gain live on the track document while volume controls edit its sensory level; solo is session state that never reaches undo or a
 * project file. Playback reads resolved arrangement notes filtered by the same sets the panel mirrors,
 * and the piano view's instrument and track filters narrow that list once more.
 */

import { computed, effect, signal } from '@preact/signals';
import { resolveSong, resolveTracks } from '@/core/tracks/resolve';
import { viewSong } from '@/core/tracks/view';
import { song } from './document';

/** An empty solo set as one stable value, so a canvas push without solo is not a new array. */
const NO_SOLO: readonly number[] = [];

/** Track ids soloed in the session; solo overrides mute at the top-level arrangement. */
export const soloedTracks = signal<ReadonlySet<number>>(new Set());

/** Drops solo ids whose track no longer exists in the arrangement, so playback cannot stay silent. */
effect(() => {
	const ids = new Set(song.value.tracks.filter((track) => track.exposed).map((track) => track.id));
	if ([...soloedTracks.value].some((id) => !ids.has(id))) {
		soloedTracks.value = new Set([...soloedTracks.value].filter((id) => ids.has(id)));
	}
});

/** The same set in derived display rows, every row of a soloed track group included. */
export const soloedRows = computed<readonly number[]>(() => {
	const soloed = soloedTracks.value;
	if (soloed.size === 0) return NO_SOLO;
	const rows: number[] = [];
	for (const group of viewSong(song.value).groups) {
		if (!soloed.has(group.track)) continue;
		for (let offset = 0; offset < group.rowCount; offset++) rows.push(group.firstRow + offset);
	}
	return rows.length > 0 ? rows : NO_SOLO;
});

/** The slice of the song the piano view listens to; `null` listens to the whole document. */
export interface ListenFilter {
	/** The only instrument that sounds, or every instrument when `null`. */
	readonly instrument: number | null;
	/** Track ids that sound, or every exposed track when `null`. */
	readonly tracks: readonly number[] | null;
}

/** What the piano view currently listens to; the shell writes it as the view's filters change. */
export const listenFilter = signal<ListenFilter | null>(null);

/** Narrows playback to a slice, or restores the whole document with `null`; equal slices are a no-op. */
export function setListenFilter(next: ListenFilter | null): void {
	const current = listenFilter.value;
	if (current === next) return;
	if (
		current && next
		&& current.instrument === next.instrument
		&& (current.tracks ?? []).join() === (next.tracks ?? []).join()
	) return;
	listenFilter.value = next;
}

/** Effective notes the transport plays; the identity changes with the document, solo or filter. */
export const audibleNotes = computed(() => {
	const soloed = soloedTracks.value;
	const filter = listenFilter.value;
	const base = filter && filter.tracks !== null
		? resolveTracks(song.value, filter.tracks)
		: resolveSong(song.value);
	return base.filter((note) => {
		if (soloed.size > 0 && !soloed.has(note.topTrack)) return false;
		if (!filter) return true;
		if (filter.instrument !== null && note.instrument !== filter.instrument) return false;
		return filter.tracks === null || filter.tracks.includes(note.topTrack);
	});
});

/** Flips one top-level track between soloed and not; soloing several hears all of them. */
export function toggleSolo(id: number): void {
	const next = new Set(soloedTracks.value);
	if (next.has(id)) next.delete(id);
	else next.add(id);
	soloedTracks.value = next;
}
