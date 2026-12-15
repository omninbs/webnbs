/**
 * Derived presentation view: tracks flattened into temporary display rows.
 *
 * This is the one adapter layer-shaped surfaces read. It is never stored in a document and never
 * enters history; every call recomputes from tracks and the track formatter.
 */

import { contentStart, contentLength } from '../song/song';
import type { Instrument, Loop, Note, Song, Track } from '../song/types';
import { formatTrack, formatTracks, type FormattedItem, type FormattedLayer } from './format';

export interface ViewNote extends Note {
	/** Owning track id. */
	track: number;
	/** Temporary display row index. */
	layer: number;
}

export interface ViewLayer {
	id: number;
	track: number;
	name: string;
	volume: number;
	pan: number;
	locked: boolean;
	/** The track's first derived row carries its panel controls; later rows are read-only. */
	primary?: boolean;
	/** Empty separator row inserted between track groups in Global view. */
	separator?: boolean;
}

export interface ViewClip {
	id: number;
	track: number;
	layer: number;
	tick: number;
	length: number;
	source: number;
	name: string;
}

export interface ViewSong {
	tempo: number;
	timeSignature: number;
	length: number;
	loop: Loop;
	instruments: Instrument[];
	tracks: Track[];
	notes: ViewNote[];
	layers: ViewLayer[];
	clips: ViewClip[];
}

/** Builds the derived layer view; hidden tracks are optional and separators belong to Global view. */
export function viewSong(song: Song, includeHidden = false, withSeparators = false): ViewSong {
	const tracks = includeHidden ? song.tracks : song.tracks.filter((track) => track.exposed);
	const formatted = formatTracks(song, tracks);
	return assembleView(song, formatted, withSeparators);
}

/** Builds a single-track view, including a hidden template track; its timeline keeps the song extent. */
export function viewTrack(song: Song, trackId: number): ViewSong {
	const track = song.tracks.find((item) => item.id === trackId);
	if (!track) return viewSong(song);
	const layers = formatTrack(song, trackId);
	return assembleView(song, [{ track, layers }], false);
}

/** Effective timeline extent helpers re-exported so old surfaces read the track model. */
export { contentStart, contentLength };

/** First derived row belonging to a track, or 0 when the view does not show it. */
export function firstRowOf(view: ViewSong, trackId: number): number {
	return view.layers.find((layer) => !layer.separator && layer.track === trackId)?.id ?? 0;
}

/** Track owning a row; a separator redirects to the nearest real row in the drag direction. */
export function trackAtRow(view: ViewSong, row: number, fromRow?: number): number | null {
	const layer = view.layers[row];
	if (!layer) return null;
	if (!layer.separator) return layer.track;
	const direction = fromRow !== undefined && row !== fromRow ? Math.sign(row - fromRow) : 0;
	if (direction === 0) return null;
	for (let index = row + direction; index >= 0 && index < view.layers.length; index += direction) {
		const candidate = view.layers[index];
		if (!candidate.separator) return candidate.track;
	}
	return null;
}

function assembleView(
	song: Song,
	formatted: readonly { track: Track; layers: FormattedLayer[] }[],
	withSeparators: boolean,
): ViewSong {
	const notes: ViewNote[] = [];
	const clips: ViewClip[] = [];
	const layers: ViewLayer[] = [];
	for (const [trackIndex, { track, layers: trackLayers }] of formatted.entries()) {
		if (withSeparators && trackIndex > 0) {
			layers.push({
				id: layers.length,
				track: 0,
				name: '',
				volume: 100,
				pan: 100,
				locked: true,
				separator: true,
			});
		}
		if (trackLayers.length === 0) {
			layers.push(layerOf(track, layers.length, 0));
			continue;
		}
		for (const layer of trackLayers) {
			const row = layers.length;
			layers.push(layerOf(track, row, layer.index));
			for (const item of layer.items) pushItem(song, item, track, row, notes, clips);
		}
	}
	return {
		tempo: song.tempo,
		timeSignature: song.timeSignature,
		length: contentLength(song),
		loop: song.loop,
		instruments: song.instruments,
		tracks: song.tracks,
		notes,
		layers,
		clips,
	};
}

function layerOf(track: Track, id: number, layerIndex: number): ViewLayer {
	return {
		id,
		track: track.id,
		name: trackLayersName(track, layerIndex),
		volume: track.volume,
		pan: track.pan,
		locked: track.muted,
		primary: layerIndex === 0,
	};
}

function trackLayersName(track: Track, layerIndex: number): string {
	const base = track.name || `Track ${track.id}`;
	return layerIndex === 0 ? base : `${base} ${layerIndex + 1}`;
}

function pushItem(
	song: Song,
	item: FormattedItem,
	track: Track,
	row: number,
	notes: ViewNote[],
	clips: ViewClip[],
): void {
	if (item.kind === 'note') {
		notes.push({ ...item.note, track: track.id, layer: row });
		return;
	}
	const sourceId = item.clip.source;
	const source = song.tracks.find((candidate) => candidate.id === sourceId);
	clips.push({
		id: item.clip.id,
		track: track.id,
		layer: row,
		tick: item.start,
		length: Math.max(1, item.end - item.start),
		source: sourceId,
		name: source?.name ?? '',
	});
}
