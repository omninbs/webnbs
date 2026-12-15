/**
 * The NBS view state: Global view, or one track addressed by id.
 *
 * View state is session state: it never enters undo or a project file, and opening a document
 * resets it to Global. The dropdown and the piano surface both read this one source.
 */

import { computed, effect, signal } from '@preact/signals';
import { documentEpoch, song } from './document';
import { activeTrack, selectedNotes, setActiveTrack, setSelection } from './selection';

export type NbsView = { mode: 'global' } | { mode: 'track'; trackId: number };

export const nbsView = signal<NbsView>({ mode: 'global' });

/** The track addressed by a track view, or `null` while Global view is open. */
export const viewedTrackId = computed<number | null>(() =>
	nbsView.value.mode === 'track' ? nbsView.value.trackId : null,
);

/** Track id being edited in Track view, or `null` while Global view is open. */
export function scopedTrackId(): number | null {
	const state = nbsView.value;
	if (state.mode !== 'track') return null;
	return song.value.tracks.some((track) => track.id === state.trackId) ? state.trackId : null;
}

/** Whether a track belongs to the visible edit scope: viewed track, or exposed tracks in Global view. */
export function trackInScope(trackId: number): boolean {
	const state = nbsView.value;
	if (state.mode === 'track') return state.trackId === trackId;
	return song.value.tracks.some((track) => track.id === trackId && track.exposed);
}

/** Dropdown order: exposed tracks in track order, then hidden templates in track order. */
export const nbsViewTracks = computed(() => {
	const tracks = song.value.tracks;
	return [...tracks.filter((track) => track.exposed), ...tracks.filter((track) => !track.exposed)];
});

effect(() => {
	documentEpoch.value;
	nbsView.value = { mode: 'global' };
});

effect(() => {
	const current = song.value;
	const state = nbsView.value;
	if (state.mode === 'track' && !current.tracks.some((track) => track.id === state.trackId)) {
		nbsView.value = { mode: 'global' };
	}
});

export function setGlobalView(): void {
	nbsView.value = { mode: 'global' };
	pruneSelection((trackId) => song.value.tracks.some((track) => track.id === trackId && track.exposed));
	if (!song.value.tracks.some((track) => track.id === activeTrack.value && track.exposed)) {
		const first = song.value.tracks.find((track) => track.exposed);
		if (first) setActiveTrack(first.id);
	}
}

export function setTrackView(trackId: number): void {
	if (!song.value.tracks.some((track) => track.id === trackId)) return;
	nbsView.value = { mode: 'track', trackId };
	setActiveTrack(trackId);
	pruneSelection((owner) => owner === trackId);
}

function pruneSelection(keep: (trackId: number) => boolean): void {
	if (selectedNotes.value.size === 0) return;
	const owners = new Map<number, number>();
	for (const track of song.value.tracks) {
		for (const note of track.notes) owners.set(note.id, track.id);
	}
	const next = [...selectedNotes.value].filter((id) => {
		const owner = owners.get(id);
		return owner !== undefined && keep(owner);
	});
	if (next.length !== selectedNotes.value.size) setSelection(next);
}
