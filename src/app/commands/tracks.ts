/**
 * Track commands: add, duplicate, rename, reorder, mute, hide and delete tracks.
 *
 * Each command commits one undo step through the document store. Track ids are stable identities;
 * deletion is refused while another track references the track as a clip source.
 */

import { commit, song } from '../store/document';
import { createClip, createNote, createTrack } from '@/core/song/song';
import type { Track } from '@/core/song/types';
import { referrersOf } from '@/core/tracks/dependency';
import { activeTrack, setActiveTrack } from '../store/selection';
import { nbsView, setGlobalView, setTrackView } from '../store/nbsView';
import { page } from '../store/page';
import { defaultTrackName } from '../track-label';
import { defineCommands, switchHint } from './index';

function withTrack(id: number, patch: Partial<Track>): Track[] {
	return song.value.tracks.map((track) => (track.id === id ? { ...track, ...patch } : track));
}

function cloneTrack(source: Track): Track {
	const copy = createTrack(source.name || defaultTrackName(song.value.tracks.length + 1));
	copy.gain = source.gain;
	copy.pan = source.pan;
	copy.muted = source.muted;
	copy.exposed = source.exposed;
	for (const note of source.notes) {
		const created = createNote({
			tick: note.tick,
			instrument: note.instrument,
			key: note.key,
			gain: note.gain,
			pan: note.pan,
			detune: note.detune,
		});
		copy.notes.push(created);
	}
	for (const clip of source.clips) {
		if (clip.source === source.id) continue;
		copy.clips.push(createClip(clip.source, clip.tick));
	}
	return copy;
}

/** Whether another track places a clip of this track. */
export function trackReferrers(id: number): Track[] {
	return referrersOf(song.value, id);
}

function targetTrack(id?: number): Track | undefined {
	if (id !== undefined) return song.value.tracks.find((track) => track.id === id);
	return song.value.tracks.find((track) => track.id === activeTrack.value) ?? song.value.tracks.at(-1);
}

export function addTrack(name?: string): Track {
	const track = createTrack(name ?? defaultTrackName(song.value.tracks.length + 1));
	commit({ kind: 'set-tracks', tracks: [...song.value.tracks, track] });
	setActiveTrack(track.id);
	if (nbsView.value.mode === 'track') setTrackView(track.id);
	return track;
}

/** Duplicates one track, or the active/last track when no id is given. */
export function duplicateTrack(id?: number): Track | null {
	const source = targetTrack(id);
	if (!source) return null;
	const copy = cloneTrack(source);
	commit({ kind: 'set-tracks', tracks: [...song.value.tracks, copy] });
	setActiveTrack(copy.id);
	return copy;
}

export function toggleTrackMute(id?: number): boolean | null {
	const track = targetTrack(id);
	if (!track) return null;
	commit({ kind: 'set-tracks', tracks: withTrack(track.id, { muted: !track.muted }) });
	return !track.muted;
}

export function toggleTrackExposed(id?: number): boolean | null {
	const track = targetTrack(id);
	if (!track) return null;
	const exposed = !track.exposed;
	commit({ kind: 'set-tracks', tracks: withTrack(track.id, { exposed }) });
	if (!exposed && nbsView.value.mode === 'global') setGlobalView();
	return exposed;
}

export function registerTrackCommands(): void {
	let lastMuted = false;
	defineCommands([
		{
			id: 'layer.add',
			labelKey: 'cmd.addTrack',
			run: () => {
				addTrack();
			},
			enabled: () => page.value === 'nbs',
			hint: { icon: 'Plus' },
		},
		{
			id: 'layer.duplicate',
			labelKey: 'cmd.layerDuplicate',
			run: () => {
				duplicateTrack();
			},
			enabled: () => song.value.tracks.length > 0,
			blockedKey: 'hint.empty',
			hint: { icon: 'Copy' },
		},
		{
			id: 'layer.toggleMute',
			labelKey: 'cmd.mute',
			run: () => {
				const muted = toggleTrackMute();
				if (muted !== null) lastMuted = muted;
			},
			hint: { icon: 'VolumeX', value: () => switchHint(lastMuted, 'decrease') },
		},
		{
			id: 'layer.toggleExposed',
			labelKey: 'cmd.toggleExposed',
			run: () => {
				toggleTrackExposed();
			},
			hint: { icon: 'Layers' },
		},
		{
			id: 'layer.removeEmpty',
			labelKey: 'cmd.removeEmptyTracks',
			run: () => {
				const kept = song.value.tracks.filter((track) => track.notes.length > 0 || track.clips.length > 0);
				if (kept.length === song.value.tracks.length) return;
				commit({ kind: 'set-tracks', tracks: kept });
			},
			enabled: () => {
				const kept = song.value.tracks.filter((track) => track.notes.length > 0 || track.clips.length > 0);
				return kept.length < song.value.tracks.length;
			},
			blockedKey: 'hint.noChange',
			hint: { icon: 'Trash2' },
		},
	]);
}

/** Renames the track with this id. */
export function renameTrack(id: number, name: string): void {
	commit({ kind: 'set-tracks', tracks: withTrack(id, { name }) });
}

/** Moves a track by visible index delta, keeping ids and content attached. */
export function moveTrack(index: number, delta: number): void {
	const tracks = [...song.value.tracks];
	const target = index + delta;
	if (index < 0 || target < 0 || target >= tracks.length) return;
	const [moved] = tracks.splice(index, 1);
	tracks.splice(target, 0, moved);
	commit({ kind: 'set-tracks', tracks });
}

/** Deletes a track when it is not referenced as a clip source; a song may hold zero tracks. */
export function deleteTrack(id: number): boolean {
	if (trackReferrers(id).length > 0) return false;
	const tracks = song.value.tracks.filter((track) => track.id !== id);
	if (tracks.length === song.value.tracks.length) return false;
	commit({ kind: 'set-tracks', tracks });
	if (activeTrack.value === id) setActiveTrack(tracks[0]?.id ?? 0);
	if (nbsView.value.mode === 'track' && nbsView.value.trackId === id) setGlobalView();
	return true;
}
