/**
 * Derived presentation view: track groups over temporary display rows.
 *
 * Tracks remain the only musical containers; each group carries a track's identity and mix once and
 * owns a run of derived layer rows produced by the formatter. Rows are presentation-only, never
 * store track metadata and never enter history; separators divide groups in Global view.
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

/** One display row: a derived layer owned by a track, a growth row, or a separator between groups. */
export interface ViewRow {
	id: number;
	/** Owning track id; 0 for a separator row. */
	track: number;
	/** Derived layer index inside the owning track, or -1 for a separator or growth row. */
	layerIndex: number;
	/** Empty row separating track groups in Global view. */
	separator?: boolean;
	/** Blank growth row below a track group's derived layers; editable through its owning track, never a note owner itself. */
	growth?: boolean;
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
	volume: number;
	pan: number;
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
}

/** Builds the derived layer view; hidden tracks are optional, separators belong to Global view, and tail growth rows extend the last group's editable space. */
export function viewSong(song: Song, includeHidden = false, withSeparators = false, tailGrowthRows = 0): ViewSong {
	const tracks = includeHidden ? song.tracks : song.tracks.filter((track) => track.exposed);
	const formatted = formatTracks(song, tracks);
	return assembleView(song, formatted, withSeparators, 0, tailGrowthRows);
}

/** Minimum editable rows a growable view carries: Track view's single group, or Global view's last group. */
export const TRACK_VIEW_GROW_ROWS = 128;

/** Builds a single-track view, including a hidden template track; growth rows let the canvas be edited anywhere. */
export function viewTrack(song: Song, trackId: number, minRows = 0): ViewSong {
	const track = song.tracks.find((item) => item.id === trackId);
	if (!track) return viewSong(song);
	const layers = formatTrack(song, trackId);
	return assembleView(song, [{ track, layers }], false, minRows);
}

/** Effective timeline extent helpers re-exported so old surfaces read the track model. */
export { contentStart, contentLength };

/** First display row belonging to a track, or 0 when the view does not show it. */
export function firstRowOf(view: ViewSong, trackId: number): number {
	return view.groups.find((group) => group.track === trackId)?.firstRow ?? 0;
}

/** Track owning a row; a separator redirects to the nearest real row in the drag direction. */
export function trackAtRow(view: ViewSong, row: number, fromRow?: number): number | null {
	const entry = view.rows[row];
	if (!entry) return null;
	if (!entry.separator) return entry.track;
	const direction = fromRow !== undefined && row !== fromRow ? Math.sign(row - fromRow) : 0;
	if (direction === 0) return null;
	for (let index = row + direction; index >= 0 && index < view.rows.length; index += direction) {
		const candidate = view.rows[index];
		if (!candidate.separator) return candidate.track;
	}
	return null;
}

function assembleView(
	song: Song,
	formatted: readonly { track: Track; layers: FormattedLayer[] }[],
	withSeparators: boolean,
	minRows = 0,
	tailGrowthRows = 0,
): ViewSong {
	const notes: ViewNote[] = [];
	const clips: ViewClip[] = [];
	const rows: ViewRow[] = [];
	const groups: ViewGroup[] = [];
	for (const [trackIndex, { track, layers: trackLayers }] of formatted.entries()) {
		if (withSeparators && trackIndex > 0) {
			rows.push({ id: rows.length, track: 0, layerIndex: -1, separator: true });
		}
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
		const targetRows = trackIndex === formatted.length - 1 ? Math.max(minRows, tailGrowthRows) : minRows;
		while (rows.length - firstRow < targetRows) {
			rows.push({ id: rows.length, track: track.id, layerIndex: -1, growth: true });
		}
		groups.push({
			track: track.id,
			firstRow,
			rowCount: rows.length - firstRow,
			layerCount: trackLayers.length,
			name: track.name || `Track ${track.id}`,
			volume: track.volume,
			pan: track.pan,
			locked: track.muted,
			exposed: track.exposed,
		});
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
