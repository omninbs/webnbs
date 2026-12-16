/**
 * Derived presentation view: track groups over temporary display rows.
 *
 * Tracks remain the only musical containers; each group carries a track's identity and mix once and
 * owns a run of derived layer rows produced by the formatter. Rows are presentation-only, never
 * store track metadata and never enter history; every group ends in one editable growth row, so a
 * blank row between tracks belongs to the upper track. Global view always adds one trailing extra
 * track row below all groups for creating a new track, even when the song has zero tracks.
 */

import type { Gain } from '../music/gain';
import type { PanAngle } from '../music/pan';
import { contentStart, contentLength } from '../song/song';
import type { Instrument, Loop, Note, Song, Track } from '../song/types';
import { formatTrack, formatTracks, type FormattedItem, type FormattedLayer } from './format';

export interface ViewNote extends Note {
	/** Owning track id. */
	track: number;
	/** Temporary display row index. */
	layer: number;
}

/** One display row: a derived layer or growth row owned by a track, or the extra new-track row. */
export interface ViewRow {
	id: number;
	/** Owning track id; 0 for the extra new-track row. */
	track: number;
	/** Derived layer index inside the owning track, or -1 for a growth or new-track row. */
	layerIndex: number;
	/** Blank editable row owned by the upper track; placing there adds notes to that track. */
	growth?: boolean;
	/** The one trailing extra track row that creates a new track when clicked or painted. */
	newTrack?: boolean;
}

/** One track's presentation group: track metadata once plus the run of rows it owns. */
export interface ViewGroup {
	/** Owning track id. */
	track: number;
	/** First display row owned by this group. */
	firstRow: number;
	/** Number of display rows in this group (one placeholder row for an empty track). */
	rowCount: number;
	/** Derived layers produced by the formatter; 0 for an empty track. */
	layerCount: number;
	name: string;
	gain: Gain;
	pan: PanAngle;
	locked: boolean;
	exposed: boolean;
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
	groups: ViewGroup[];
	rows: ViewRow[];
	clips: ViewClip[];
	/** Row index of the trailing extra new-track row, or -1 when the view has no new-track row (Track view). */
	newTrackStart: number;
}

/** Number of editable growth rows every Global track group carries below its derived layers. */
export const GLOBAL_GROW_ROWS = 1;

/** Builds the Global layer view; hidden tracks are optional, every group owns one growth row, and one extra new-track row trails all groups. */
export function viewSong(song: Song, includeHidden = false): ViewSong {
	const tracks = includeHidden ? song.tracks : song.tracks.filter((track) => track.exposed);
	const formatted = formatTracks(song, tracks);
	return assembleView(song, formatted, GLOBAL_GROW_ROWS, 0, true);
}

/** Minimum editable rows a growable Track view carries. */
export const TRACK_VIEW_GROW_ROWS = 128;

/** Builds a single-track view, including a hidden template track; growth rows let the canvas be edited anywhere. */
export function viewTrack(song: Song, trackId: number, minRows = 0): ViewSong {
	const track = song.tracks.find((item) => item.id === trackId);
	if (!track) return viewSong(song);
	const layers = formatTrack(song, trackId);
	return assembleView(song, [{ track, layers }], 0, minRows, false);
}

/** Effective timeline extent helpers re-exported so old surfaces read the track model. */
export { contentStart, contentLength };

/** First display row belonging to a track, or 0 when the view does not show it. */
export function firstRowOf(view: ViewSong, trackId: number): number {
	return view.groups.find((group) => group.track === trackId)?.firstRow ?? 0;
}

/** Track owning a row, including growth rows; the extra new-track row owns no track. */
export function trackAtRow(view: ViewSong, row: number): number | null {
	const entry = view.rows[row];
	if (!entry || entry.newTrack) return null;
	return entry.track;
}

/** Whether a row is the extra new-track row or lies beyond it in the open tail below all tracks. */
export function isNewTrackRow(view: ViewSong, row: number): boolean {
	return view.newTrackStart >= 0 && row >= view.newTrackStart;
}

function assembleView(
	song: Song,
	formatted: readonly { track: Track; layers: FormattedLayer[] }[],
	growthRows: number,
	minRows: number,
	withNewTrack: boolean,
): ViewSong {
	const notes: ViewNote[] = [];
	const clips: ViewClip[] = [];
	const rows: ViewRow[] = [];
	const groups: ViewGroup[] = [];
	for (const [trackIndex, { track, layers: trackLayers }] of formatted.entries()) {
		const firstRow = rows.length;
		if (trackLayers.length === 0) {
			rows.push({ id: rows.length, track: track.id, layerIndex: 0 });
		} else {
			for (const layer of trackLayers) {
				const row = rows.length;
				rows.push({ id: row, track: track.id, layerIndex: layer.index });
				for (const item of layer.items) pushItem(song, item, track, row, notes, clips);
			}
		}
		const baseRows = rows.length - firstRow;
		const targetRows = trackIndex === formatted.length - 1
			? Math.max(baseRows + growthRows, minRows)
			: baseRows + growthRows;
		while (rows.length - firstRow < targetRows) {
			rows.push({ id: rows.length, track: track.id, layerIndex: -1, growth: true });
		}
		groups.push({
			track: track.id,
			firstRow,
			rowCount: rows.length - firstRow,
			layerCount: trackLayers.length,
			name: track.name || `Track ${track.id}`,
			gain: track.gain,
			pan: track.pan,
			locked: track.muted,
			exposed: track.exposed,
		});
	}
	let newTrackStart = -1;
	if (withNewTrack) {
		newTrackStart = rows.length;
		rows.push({ id: newTrackStart, track: 0, layerIndex: -1, newTrack: true });
	}
	return {
		tempo: song.tempo,
		timeSignature: song.timeSignature,
		length: contentLength(song),
		loop: song.loop,
		instruments: song.instruments,
		tracks: song.tracks,
		notes,
		groups,
		rows,
		clips,
		newTrackStart,
	};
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
