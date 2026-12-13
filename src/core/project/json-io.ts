/**
 * The JSON side of a pack: lyrics, segment windows and audio lanes, read and written as pure values.
 *
 * These three files travel beside an `.nbs` inside a pack, and a project file carries the same data
 * in its extras, so the shapes live here once: a writer that fixes the order of every key it emits,
 * and a reader that validates what it understands, keeps what it does not and reports each value it
 * had to settle. Nothing here touches a DOM, a store or a file.
 *
 * The shapes are the reference build's own — `noteblock-web-lyrics` version 3, `noteblock-web-segments`
 * version 2 and the audio pack the `.mnb` container writes — so a pack this build writes opens in the
 * original. What the song model has no field for — a lyric's lane, the lane definitions of either
 * file, the whole audio lane and clip graph — enters and leaves through the caller's own bag, never
 * through invented document state.
 *
 * A reader raises `ProjectFormatError` only when the document cannot be understood at all; every
 * value it drops or clamps becomes a warning, so a partly damaged file still opens.
 */

import type { LyricLine } from './format';
import { ProjectFormatError } from './format';
import type { Segment } from '@/core/segments/types';
import { takeId } from '@/core/song/song';
import { DEFAULT_TEMPO } from '@/core/song/types';

export const LYRICS_JSON_TYPE = 'noteblock-web-lyrics';
export const LYRICS_JSON_VERSION = 3;
export const SEGMENTS_JSON_TYPE = 'noteblock-web-segments';
export const SEGMENTS_JSON_VERSION = 2;

/** Duration a line takes when neither it nor the file says one, in ticks; the reference default. */
export const LYRIC_DEFAULT_DURATION = 4;

/** Longest duration a lyric line may take, so a hand-edited file cannot hold the line forever. */
const MAX_LYRIC_DURATION = 1_000_000;

/* ---------------------------------------------------------------- lyrics */

/** One lyric line as `lyrics.json` carries it. */
export interface LyricsJsonLine {
	tick: number;
	/** Lyric lane the line belongs to; the model holds no lanes, so a caller supplies them. */
	lane: number;
	text: string;
	/** Ticks the line stays up; the model's `0`, "to the next line", is written as the default. */
	duration: number;
	/** First line of a syllable run, when the words were aligned character by character. */
	lineStart?: true;
	/** Layer of the note the line is bound to, when the words were aligned to a song. */
	noteLayer?: number;
	/** Tick of the note the line is bound to. */
	noteTick?: number;
	/** Position of the line's first character within the bound note's word. */
	charIndex?: number;
}

export interface LyricsJson {
	type: typeof LYRICS_JSON_TYPE;
	formatVersion: number;
	laneCount: number;
	/** Lane definitions the model does not hold, carried through from the caller untouched. */
	lyricLanes: readonly unknown[];
	tempo: number;
	lyrics: LyricsJsonLine[];
}

/** What a caller must supply for a lyrics file: the clock, and the lanes the model cannot name. */
export interface LyricsJsonOptions {
	/** Ticks per second the stamps belong to; a non-positive value writes the song default. */
	tempo: number;
	/** Lane a line goes to; `0` unless the caller keeps lanes of its own. */
	laneOf?: (line: LyricLine) => number;
	/** Lane definitions carried into the file as they arrive, e.g. names and heights. */
	lanes?: readonly unknown[];
}

/** A lyric file read back: the lines in tick order, plus what the read had to settle. */
export interface LyricsReadResult {
	/** The model's lines, in tick order, one per entry kept. */
	lines: LyricLine[];
	/** The same rows as the file carried them, lane and alignment extras included. */
	entries: LyricsJsonLine[];
	laneCount: number;
	/** Lane definitions the file named, or `null` when it named none. */
	lanes: readonly unknown[] | null;
	warnings: string[];
}

/** Writes the lines as a `lyrics.json` value, sorted by tick then lane. */
export function buildLyricsJson(
	lines: readonly LyricLine[],
	options: LyricsJsonOptions,
): LyricsJson {
	const laneOf = options.laneOf ?? (() => 0);
	const lyrics = lines.map((line) => writeLyricLine(line, laneOf(line)));
	lyrics.sort((first, second) => first.tick - second.tick || first.lane - second.lane);
	const highestLane = lyrics.reduce((highest, line) => Math.max(highest, line.lane), 0);
	return {
		type: LYRICS_JSON_TYPE,
		formatVersion: LYRICS_JSON_VERSION,
		laneCount: Math.max(1, options.lanes?.length ?? 0, highestLane + 1),
		lyricLanes: [...(options.lanes ?? [])],
		tempo: positive(options.tempo, DEFAULT_TEMPO),
		lyrics,
	};
}

/** Reads `lyrics.json` text; a bare array and the oldest tick-keyed object also read. */
export function parseLyricsJson(text: string): LyricsReadResult {
	const value = parseText(text, 'lyrics');
	const warnings: string[] = [];
	const container = Array.isArray(value) ? null : recordOf(value, 'lyrics');
	const lanes = Array.isArray(container?.['lyricLanes']) ? (container['lyricLanes'] as unknown[]) : null;
	const rows = readLyricRows(lyricEntries(value, container, 'lyrics'), warnings);
	return {
		lines: rows.map((row) => row.line),
		entries: rows.map((row) => row.entry),
		laneCount: Math.max(1, lanes?.length ?? 0, highestLane(rows)),
		lanes,
		warnings,
	};
}

/** One more than the highest lane any kept row names, so the count covers the busiest one. */
function highestLane(rows: readonly { entry: LyricsJsonLine }[]): number {
	return rows.reduce((high, row) => Math.max(high, row.entry.lane + 1), 0);
}

function writeLyricLine(line: LyricLine, lane: number): LyricsJsonLine {
	const duration =
		line.duration > 0
			? Math.min(MAX_LYRIC_DURATION, wholeAtLeast(line.duration, 1))
			: LYRIC_DEFAULT_DURATION;
	return { tick: wholeAtLeast(line.tick, 0), lane, text: line.text, duration };
}

/** The rows of a lyrics file, whatever of the three accepted shapes it takes. */
function lyricEntries(
	value: unknown,
	container: Record<string, unknown> | null,
	path: string,
): unknown[] {
	if (Array.isArray(value)) return value;
	const lyrics = container ? (container['lyrics'] ?? container) : null;
	if (Array.isArray(lyrics)) return lyrics as unknown[];
	if (isRecord(lyrics)) return Object.entries(lyrics).map(([tick, body]) => tickRow(tick, body));
	throw new ProjectFormatError('bad-field', path, 'holds no lyrics array');
}

/** The oldest shape: a tick key mapping to the words, or to an object carrying a duration. */
function tickRow(tick: string, body: unknown): unknown {
	if (!isRecord(body)) return { tick: Number(tick), text: String(body ?? '') };
	return { tick: Number(tick), text: body['text'] ?? '', duration: body['duration'] };
}

/** Reads every row, keeping one per lane and tick — the later row wins — in tick then lane order. */
function readLyricRows(
	entries: readonly unknown[],
	warnings: string[],
): { entry: LyricsJsonLine; line: LyricLine }[] {
	const kept = new Map<string, { entry: LyricsJsonLine; line: LyricLine }>();
	for (const entry of entries) {
		const row = readLyricLine(entry, warnings);
		if (!row) continue;
		kept.set(`${row.entry.lane}:${row.entry.tick}`, row);
	}
	return [...kept.values()].sort(
		(first, second) => first.entry.tick - second.entry.tick || first.entry.lane - second.entry.lane,
	);
}

/** One row, or `null` when it carries no usable position or words. */
function readLyricLine(
	entry: unknown,
	warnings: string[],
): { entry: LyricsJsonLine; line: LyricLine } | null {
	if (!isRecord(entry)) {
		warnings.push('lyrics: an entry is not an object and was skipped');
		return null;
	}
	const tick = Math.round(numberOf(entry['tick'], -1));
	if (!Number.isFinite(tick) || tick < 0) {
		warnings.push(`lyrics: the entry at tick ${String(entry['tick'])} was skipped`);
		return null;
	}
	const text = String(entry['text'] ?? '').trim();
	if (!text) {
		warnings.push(`lyrics: the entry at tick ${tick} carries no words and was skipped`);
		return null;
	}
	const duration = settleDuration(numberOf(entry['duration'], 0));
	const written: LyricsJsonLine = {
		tick,
		lane: wholeAtLeast(numberOf(entry['lane'], 0), 0),
		text,
		duration,
	};
	readAlignment(entry, written);
	return { entry: written, line: { tick, text, duration } };
}

/** Character-level alignment four extra fields describe; they are carried, never interpreted here. */
function readAlignment(entry: Record<string, unknown>, written: LyricsJsonLine): void {
	if (entry['lineStart']) written.lineStart = true;
	if (Number.isFinite(entry['noteLayer'])) written.noteLayer = Number(entry['noteLayer']);
	if (Number.isFinite(entry['noteTick'])) written.noteTick = Number(entry['noteTick']);
	if (Number.isFinite(entry['charIndex'])) written.charIndex = Number(entry['charIndex']);
}

function settleDuration(value: number): number {
	if (!Number.isFinite(value) || value < 1) return LYRIC_DEFAULT_DURATION;
	return Math.min(MAX_LYRIC_DURATION, Math.round(value));
}

/* -------------------------------------------------------------- segments */

/** One segment lane as `segments.json` carries it; every field is the reference build's own. */
export interface SegmentLaneJson {
	name?: string;
	muted?: boolean;
	solo?: boolean;
	volume?: number;
	height?: number;
	color?: string;
	/** MIDI channel the lane came from, when the lane was imported. */
	channel?: number;
	voice?: string;
	isDrum?: boolean;
	/** One global NBS layer the lane maps to, when it maps to exactly one. */
	layerKey?: number;
	/** Every global NBS layer the lane maps to, which is what an import slices by. */
	layerKeys?: number[];
	/** Layers the lane's windows hold, as the writer found them. */
	layers?: number[];
}

/** One window as `segments.json` carries it: half-open ticks plus the lane it sits on. */
export interface SegmentJson {
	lane: number;
	start: number;
	end: number;
	name: string;
}

export interface SegmentsJson {
	type: typeof SEGMENTS_JSON_TYPE;
	formatVersion: number;
	lanes: SegmentLaneJson[];
	segments: SegmentJson[];
	/** Sum of every window's length, in ticks: the packed length of the song they describe. */
	totalLength: number;
}

/** What a caller supplies for a segments file: the lane graph the model does not hold. */
export interface SegmentsJsonOptions {
	/** Lane definitions written as they arrive; a window's lane indexes this list. */
	lanes?: readonly SegmentLaneJson[];
	/** Lane a window is written under; `0` for a project the model has no lanes for. */
	laneOf?: (segment: Segment) => number;
}

/** A segments file read back: windows in start order, plus the lanes the file carried. */
export interface SegmentsReadResult {
	segments: Segment[];
	lanes: SegmentLaneJson[];
	warnings: string[];
}

/** Writes the windows as a `segments.json` value, sorted by start then lane. */
export function buildSegmentsJson(
	segments: readonly Segment[],
	options: SegmentsJsonOptions = {},
): SegmentsJson {
	const laneOf = options.laneOf ?? (() => 0);
	const written: SegmentJson[] = segments
		.map((segment) => ({
			lane: wholeAtLeast(laneOf(segment), 0),
			start: wholeAtLeast(segment.startTick, 0),
			end: wholeAtLeast(segment.endTick, wholeAtLeast(segment.startTick, 0) + 1),
			name: segment.name,
		}))
		.sort((first, second) => first.start - second.start || first.lane - second.lane);
	return {
		type: SEGMENTS_JSON_TYPE,
		formatVersion: SEGMENTS_JSON_VERSION,
		lanes: (options.lanes ?? []).map((lane) => writeSegmentLane(lane)),
		segments: written,
		totalLength: written.reduce((total, segment) => total + Math.max(1, segment.end - segment.start), 0),
	};
}

/** Reads `segments.json` text; a bare array of windows also reads. */
export function parseSegmentsJson(text: string): SegmentsReadResult {
	const value = parseText(text, 'segments');
	const warnings: string[] = [];
	const container = Array.isArray(value) ? null : recordOf(value, 'segments');
	const entries = Array.isArray(value) ? value : container?.['segments'];
	if (!Array.isArray(entries)) {
		throw new ProjectFormatError('bad-field', 'segments', 'holds no segments array');
	}
	return {
		segments: entries.flatMap((entry, index) => readSegment(entry, index, warnings)),
		lanes: readSegmentLanes(container?.['lanes'], warnings),
		warnings,
	};
}

/** Copies the lane fields a caller set, leaving out the ones it did not rather than writing null. */
function writeSegmentLane(lane: SegmentLaneJson): SegmentLaneJson {
	const written: SegmentLaneJson = {};
	if (typeof lane.name === 'string') written.name = lane.name;
	if (lane.muted) written.muted = true;
	if (lane.solo) written.solo = true;
	if (Number.isFinite(lane.volume)) written.volume = lane.volume;
	if (Number.isFinite(lane.height)) written.height = lane.height;
	if (typeof lane.color === 'string') written.color = lane.color;
	if (Number.isFinite(lane.channel)) written.channel = lane.channel;
	if (lane.voice !== undefined) written.voice = lane.voice;
	if (lane.isDrum !== undefined) written.isDrum = lane.isDrum;
	if (Number.isFinite(lane.layerKey)) written.layerKey = lane.layerKey;
	if (lane.layerKeys?.length) written.layerKeys = [...lane.layerKeys];
	if (lane.layers?.length) written.layers = [...lane.layers];
	return written;
}

function readSegmentLanes(value: unknown, warnings: string[]): SegmentLaneJson[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) {
		warnings.push('segments.lanes: not an array, the windows are read as one lane');
		return [];
	}
	return value.map((entry, index) => {
		if (!isRecord(entry)) {
			warnings.push(`segments.lanes[${index}]: not an object, read as an empty lane`);
			return {};
		}
		return writeSegmentLane(entry as SegmentLaneJson);
	});
}

/** One window, or nothing when it has no readable position; a window is at least one tick long. */
function readSegment(entry: unknown, index: number, warnings: string[]): Segment[] {
	const path = `segments[${index}]`;
	if (!isRecord(entry)) {
		warnings.push(`${path}: not an object and was skipped`);
		return [];
	}
	const start = Math.round(numberOf(entry['start'], -1));
	const end = Math.round(numberOf(entry['end'], -1));
	if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end)) {
		warnings.push(`${path}: no readable window and was skipped`);
		return [];
	}
	if (end <= start) warnings.push(`${path}: ended at ${end}, widened to one tick past ${start}`);
	return [
		{
			id: takeId(),
			name: typeof entry['name'] === 'string' ? entry['name'] : '',
			startTick: start,
			endTick: Math.max(start + 1, end),
		},
	];
}

/* ----------------------------------------------------------------- audio */

/** One decoded audio file a pack carries, as `audio.json` describes it. */
export interface AudioBufferJson {
	bufferId: string;
	/** Name the audio was imported under. */
	name: string;
	/** Path of the WAV inside the pack, e.g. `audio/<bufferId>.wav`. */
	fileName: string;
	duration: number;
}

/** One placement of an audio file on the timeline, in the song's ticks. */
export interface AudioClipJson {
	id: number;
	lane: number;
	/** First tick the clip sounds at. */
	tick: number;
	/** Length in ticks. */
	dur: number;
	/** Seconds into the file the clip starts. */
	offsetSec: number;
	bufferId: string;
	gain: number;
}

/** One audio lane; every field beyond its identity is the reference build's own. */
export interface AudioLaneJson {
	id?: number;
	name?: string;
	muted?: boolean;
	solo?: boolean;
	volume?: number;
	height?: number;
	color?: string;
	[key: string]: unknown;
}

/** The `audio.json` value: the lane graph, its clips and one descriptor per file. */
export interface AudioJson {
	lanes: AudioLaneJson[];
	clips: AudioClipJson[];
	buffers: AudioBufferJson[];
}

/** What a caller supplies for an audio file: the graph it holds and one descriptor per file. */
export interface AudioJsonSource {
	lanes?: readonly AudioLaneJson[];
	clips?: readonly AudioClipJson[];
	buffers?: readonly AudioBufferJson[];
}

/** Writes the audio graph as an `audio.json` value, files in the order the caller carries them. */
export function buildAudioJson(source: AudioJsonSource): AudioJson {
	return {
		lanes: (source.lanes ?? []).map((lane) => ({ ...lane })),
		clips: (source.clips ?? []).map((clip) => writeAudioClip(clip)),
		buffers: (source.buffers ?? []).map((buffer) => ({
			bufferId: buffer.bufferId,
			name: buffer.name,
			fileName: buffer.fileName,
			duration: Number.isFinite(buffer.duration) ? buffer.duration : 0,
		})),
	};
}

/** Reads `audio.json` text; a graph with no lanes, clips or files reads as an empty one. */
export function parseAudioJson(text: string): { audio: AudioJson; warnings: string[] } {
	const value = parseText(text, 'audio');
	const warnings: string[] = [];
	const container = recordOf(value, 'audio');
	return {
		audio: {
			lanes: readAudioLanes(container['lanes'], warnings),
			clips: readAudioClips(container['clips'], warnings),
			buffers: readAudioBuffers(container['buffers'], warnings),
		},
		warnings,
	};
}

function writeAudioClip(clip: AudioClipJson): AudioClipJson {
	return {
		id: wholeAtLeast(clip.id, 0),
		lane: wholeAtLeast(clip.lane, 0),
		tick: wholeAtLeast(clip.tick, 0),
		dur: wholeAtLeast(clip.dur, 0),
		offsetSec: Number.isFinite(clip.offsetSec) ? clip.offsetSec : 0,
		bufferId: clip.bufferId,
		gain: Number.isFinite(clip.gain) ? clip.gain : 1,
	};
}

function readAudioLanes(value: unknown, warnings: string[]): AudioLaneJson[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) {
		warnings.push('audio.lanes: not an array and was dropped');
		return [];
	}
	return value.filter((lane): lane is AudioLaneJson => isRecord(lane));
}

function readAudioClips(value: unknown, warnings: string[]): AudioClipJson[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) {
		warnings.push('audio.clips: not an array and was dropped');
		return [];
	}
	return value.flatMap((entry, index) => {
		if (!isRecord(entry) || typeof entry['bufferId'] !== 'string' || !entry['bufferId']) {
			warnings.push(`audio.clips[${index}]: no audio file and was skipped`);
			return [];
		}
		return [writeAudioClip(entry as unknown as AudioClipJson)];
	});
}

function readAudioBuffers(value: unknown, warnings: string[]): AudioBufferJson[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) {
		warnings.push('audio.buffers: not an array and was dropped');
		return [];
	}
	return value.flatMap((entry, index) => {
		if (!isRecord(entry) || typeof entry['bufferId'] !== 'string' || !entry['bufferId']) {
			warnings.push(`audio.buffers[${index}]: no file id and was skipped`);
			return [];
		}
		return [
			{
				bufferId: entry['bufferId'],
				name: typeof entry['name'] === 'string' ? entry['name'] : '',
				fileName: typeof entry['fileName'] === 'string' ? entry['fileName'] : '',
				duration: Math.max(0, numberOf(entry['duration'], 0)),
			},
		];
	});
}

/* --------------------------------------------------------------- helpers */

/** The text one of these files is written as: two-space indented JSON, as the reference wrote it. */
export function writeJsonText(value: unknown): string {
	return JSON.stringify(value, null, 2);
}

function parseText(text: string, path: string): unknown {
	try {
		return JSON.parse(text);
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		throw new ProjectFormatError('not-json', path, `is not JSON (${detail})`);
	}
}

function recordOf(value: unknown, path: string): Record<string, unknown> {
	if (!isRecord(value)) throw new ProjectFormatError('bad-field', path, 'must be an object');
	return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numberOf(value: unknown, fallback: number): number {
	const parsed = typeof value === 'string' ? Number(value) : value;
	return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback;
}

function wholeAtLeast(value: number, least: number): number {
	if (!Number.isFinite(value)) return least;
	return Math.max(least, Math.round(value));
}

function positive(value: number, fallback: number): number {
	return Number.isFinite(value) && value > 0 ? value : fallback;
}
