/**
 * The rsnbs project document: the song model plus everything the `.nbs` format cannot hold.
 *
 * A project is one versioned JSON object. `song` is the existing model written field by field, so a
 * session needs no second document model; `extras` is the open bag where later features — lyrics
 * first, segments and audio lanes after — keep their own data without touching the song.
 *
 * Reading validates every field it declares and keeps every field it does not: a wrong type rejects
 * with a `ProjectFormatError`, a missing optional field falls back to its default, and an
 * unrecognised key in the extras bag survives a load untouched.
 *
 * A document written before a feature existed simply lacks its extras: no `extras` reads as an empty
 * lyric list, and a lyric line without a `duration` runs to the next one.
 */

import type { Segment } from '@/core/segments/types';
import { reseedIds, takeId } from '@/core/song/song';
import {
	DEFAULT_TEMPO,
	KEY_CENTER,
	PAN_CENTER,
	type Instrument,
	type Layer,
	type Loop,
	type Note,
	type Song,
} from '@/core/song/types';

export const PROJECT_FORMAT = 'rsnbs-project';
export const PROJECT_VERSION = 1;

/** One lyric line, sounding from `tick`; `duration` is `0` when the line runs to the next one. */
export interface LyricLine {
	tick: number;
	text: string;
	duration: number;
}

/**
 * The project's data that a song does not describe.
 *
 * Lyrics and segments are the members with a shape and are typed; every other key is carried
 * through a load and a save as it arrived, so a file written by a newer build loses nothing here.
 *
 * A project written before segments existed simply has no `segments` key, which reads as absent
 * rather than as an empty list, so an older file keeps loading and a newer one keeps its windows.
 */
export interface ProjectExtras {
	lyrics: LyricLine[];
	segments?: Segment[];
	[key: string]: unknown;
}

/** The one document a project file holds, in the order it is written. */
export interface ProjectDocument {
	format: typeof PROJECT_FORMAT;
	/** Format version of the file; only `PROJECT_VERSION` is readable. */
	version: number;
	/** Milliseconds since the epoch the file was written, `0` when it does not say. */
	savedAt: number;
	song: Song;
	extras: ProjectExtras;
}

/** A validated document plus one message per value the load had to settle. */
export interface ProjectReadResult {
	document: ProjectDocument;
	warnings: string[];
}

export type ProjectErrorCode = 'not-json' | 'unsupported-version' | 'bad-field';

/** The one failure a project read raises, whatever went wrong with the file. */
export class ProjectFormatError extends Error {
	readonly code: ProjectErrorCode;
	/** Dotted path of the offending value, e.g. `song.notes[2].key`. */
	readonly path: string;

	constructor(code: ProjectErrorCode, path: string, detail: string) {
		super(`rsnbs project: ${path} ${detail}`);
		this.name = 'ProjectFormatError';
		this.code = code;
		this.path = path;
	}
}

/** Model defaults, matching what `emptySong` and the `create*` helpers start a document from. */
const SONG_DEFAULTS = {
	version: 6,
	name: 'Untitled',
	author: '',
	originalAuthor: '',
	description: '',
	tempo: DEFAULT_TEMPO,
	timeSignature: 4,
	length: 128,
};
const LOOP_DEFAULTS = { enabled: false, count: 0, start: 0 };

/** Builds the document a save writes: the song as it stands, plus whatever the session holds. */
export function createProjectDocument(
	song: Song,
	extras: ProjectExtras = { lyrics: [] },
	savedAt = Date.now(),
): ProjectDocument {
	return { format: PROJECT_FORMAT, version: PROJECT_VERSION, savedAt, song, extras };
}

/** Validates an already-parsed project value and reports what it had to settle. */
export function readProjectDocument(value: unknown): ProjectReadResult {
	const raw = readRecord(value, 'project');
	if (raw['format'] !== PROJECT_FORMAT) fail('format', `must be "${PROJECT_FORMAT}"`);
	const version = readWhole(raw['version'], 'version');
	if (version !== PROJECT_VERSION) {
		throw new ProjectFormatError(
			'unsupported-version',
			'version',
			`is ${version}, this build reads ${PROJECT_VERSION}`,
		);
	}
	const warnings: string[] = [];
	const song = readSong(raw['song'], warnings);
	settleIds(song, warnings);
	return {
		document: {
			format: PROJECT_FORMAT,
			version: PROJECT_VERSION,
			savedAt: readOptionalWhole(raw['savedAt'], 0, 'savedAt'),
			song,
			extras: readExtras(raw['extras'], warnings),
		},
		warnings,
	};
}

function readSong(value: unknown, warnings: string[]): Song {
	const raw = readRecord(value, 'song');
	const layers = readLayers(raw['layers'], 'song.layers', warnings);
	const notes = readNotes(raw['notes'], layers.length, 'song.notes', warnings);
	return {
		version: readOptionalWhole(raw['version'], SONG_DEFAULTS.version, 'song.version'),
		name: readOptionalString(raw['name'], SONG_DEFAULTS.name, 'song.name'),
		author: readOptionalString(raw['author'], SONG_DEFAULTS.author, 'song.author'),
		originalAuthor: readOptionalString(
			raw['originalAuthor'],
			SONG_DEFAULTS.originalAuthor,
			'song.originalAuthor',
		),
		description: readOptionalString(raw['description'], SONG_DEFAULTS.description, 'song.description'),
		tempo: readOptionalNumber(raw['tempo'], SONG_DEFAULTS.tempo, 'song.tempo'),
		timeSignature: readOptionalWhole(
			raw['timeSignature'],
			SONG_DEFAULTS.timeSignature,
			'song.timeSignature',
		),
		length: readOptionalWhole(raw['length'], SONG_DEFAULTS.length, 'song.length'),
		loop: readLoop(raw['loop'], 'song.loop'),
		layers,
		notes,
		instruments: readInstruments(raw['instruments'], 'song.instruments'),
	};
}

function readLyricLine(value: unknown, path: string): LyricLine {
	const raw = readRecord(value, path);
	return {
		tick: readWhole(raw['tick'], `${path}.tick`),
		text: readString(raw['text'], `${path}.text`),
		duration: readOptionalWhole(raw['duration'], 0, `${path}.duration`),
	};
}

function readSegment(value: unknown, path: string): Segment {
	const raw = readRecord(value, path);
	const segment: Segment = {
		id: readWhole(raw['id'], `${path}.id`),
		name: readOptionalString(raw['name'], '', `${path}.name`),
		startTick: readWhole(raw['startTick'], `${path}.startTick`),
		endTick: readWhole(raw['endTick'], `${path}.endTick`),
	};
	if (raw['color'] !== undefined) segment.color = readString(raw['color'], `${path}.color`);
	return segment;
}

function readSegments(value: unknown, path: string): Segment[] | undefined {
	if (value === undefined) return undefined;
	const entries = readArray(value, path);
	return entries.map((entry, index) => readSegment(entry, `${path}[${index}]`));
}

function readLyrics(value: unknown, path: string): LyricLine[] {
	if (value === undefined) return [];
	const entries = readArray(value, path);
	return entries.map((entry, index) => readLyricLine(entry, `${path}[${index}]`));
}

/** Reads the open bag: the typed members are validated, every other key is carried through. */
function readExtras(value: unknown, warnings: string[]): ProjectExtras {
	if (value === undefined) return { lyrics: [] };
	const raw = readRecord(value, 'extras');
	const extras: ProjectExtras = { lyrics: readLyrics(raw['lyrics'], 'extras.lyrics') };
	const segments = readSegments(raw['segments'], 'extras.segments');
	if (segments !== undefined) extras.segments = segments;
	const kept: string[] = [];
	for (const [key, entry] of Object.entries(raw)) {
		if (key === 'lyrics' || key === 'segments') continue;
		extras[key] = entry;
		kept.push(key);
	}
	if (kept.length > 0) {
		warnings.push(`extras: kept fields this build does not read (${kept.sort().join(', ')})`);
	}
	return extras;
}

function readLoop(value: unknown, path: string): Loop {
	if (value === undefined) return { ...LOOP_DEFAULTS };
	const raw = readRecord(value, path);
	// `time` is the field name this build wrote before the wire meaning of the slot was corrected.
	const start = raw['start'] ?? raw['time'];
	return {
		enabled: readOptionalBoolean(raw['enabled'], LOOP_DEFAULTS.enabled, `${path}.enabled`),
		count: readOptionalWhole(raw['count'], LOOP_DEFAULTS.count, `${path}.count`),
		start: readOptionalWhole(start, LOOP_DEFAULTS.start, `${path}.start`),
	};
}

function readLayers(value: unknown, path: string, warnings: string[]): Layer[] {
	const entries = readArray(value, path);
	if (entries.length === 0) fail(path, 'must hold at least one layer');
	return entries.map((entry, index) => readLayer(entry, `${path}[${index}]`, warnings));
}

function readLayer(value: unknown, path: string, warnings: string[]): Layer {
	const raw = readRecord(value, path);
	return {
		id: readId(raw['id'], `${path}.id`, warnings),
		name: readOptionalString(raw['name'], '', `${path}.name`),
		volume: readOptionalNumber(raw['volume'], 100, `${path}.volume`),
		pan: readOptionalNumber(raw['pan'], PAN_CENTER, `${path}.pan`),
		locked: readOptionalBoolean(raw['locked'], false, `${path}.locked`),
	};
}

function readNotes(value: unknown, layerCount: number, path: string, warnings: string[]): Note[] {
	const entries = readArray(value, path);
	return entries.map((entry, index) => {
		const notePath = `${path}[${index}]`;
		return pinLayer(readNote(entry, notePath, warnings), layerCount, notePath, warnings);
	});
}

function readNote(value: unknown, path: string, warnings: string[]): Note {
	const raw = readRecord(value, path);
	return {
		id: readId(raw['id'], `${path}.id`, warnings),
		tick: readWhole(raw['tick'], `${path}.tick`),
		layer: readWhole(raw['layer'], `${path}.layer`),
		instrument: readOptionalWhole(raw['instrument'], 0, `${path}.instrument`),
		key: readOptionalWhole(raw['key'], KEY_CENTER, `${path}.key`),
		velocity: readOptionalWhole(raw['velocity'], 100, `${path}.velocity`),
		pan: readOptionalWhole(raw['pan'], PAN_CENTER, `${path}.pan`),
		detune: readOptionalNumber(raw['detune'], 0, `${path}.detune`),
	};
}

/** A note whose layer index has no layer is pinned to the first one rather than dropped. */
function pinLayer(note: Note, layerCount: number, path: string, warnings: string[]): Note {
	const last = layerCount - 1;
	if (note.layer >= 0 && note.layer <= last) return note;
	warnings.push(`${path}.layer: ${note.layer} is outside 0–${last}, pinned to 0`);
	return { ...note, layer: 0 };
}

function readInstruments(value: unknown, path: string): Instrument[] {
	if (value === undefined) return [];
	const entries = readArray(value, path);
	return entries.map((entry, index) => readInstrument(entry, `${path}[${index}]`));
}

function readInstrument(value: unknown, path: string): Instrument {
	const raw = readRecord(value, path);
	return {
		id: readWhole(raw['id'], `${path}.id`),
		name: readOptionalString(raw['name'], '', `${path}.name`),
		sound: readOptionalString(raw['sound'], '', `${path}.sound`),
		pressKey: readOptionalBoolean(raw['pressKey'], false, `${path}.pressKey`),
		key: readOptionalWhole(raw['key'], KEY_CENTER, `${path}.key`),
	};
}

/** Identity may be absent or repeated in a hand-edited file; `settleIds` makes it unique again. */
function readId(value: unknown, path: string, warnings: string[]): number {
	if (value === undefined) return takeId();
	if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
	warnings.push(`${path}: not a whole number, a fresh id is assigned`);
	return takeId();
}

/** Moves the shared allocator past every id in the file, then replaces each id it already uses. */
function settleIds(song: Song, warnings: string[]): void {
	reseedIds(song);
	const used = new Set<number>();
	for (const item of [...song.layers, ...song.notes]) {
		const duplicate = item.id;
		if (used.has(duplicate)) item.id = takeId();
		used.add(item.id);
		if (item.id !== duplicate) {
			warnings.push(`a second layer or note claimed id ${duplicate}, it was given ${item.id}`);
		}
	}
}

function fail(path: string, detail: string): never {
	throw new ProjectFormatError('bad-field', path, detail);
}

function readRecord(value: unknown, path: string): Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		fail(path, 'must be an object');
	}
	return value as Record<string, unknown>;
}

function readArray(value: unknown, path: string): unknown[] {
	if (!Array.isArray(value)) fail(path, 'must be an array');
	return value;
}

function readString(value: unknown, path: string): string {
	if (typeof value === 'string') return value;
	return fail(path, 'must be a string');
}

function readBoolean(value: unknown, path: string): boolean {
	if (typeof value === 'boolean') return value;
	return fail(path, 'must be true or false');
}

function readNumber(value: unknown, path: string): number {
	if (typeof value === 'number' && Number.isFinite(value)) return value;
	return fail(path, 'must be a number');
}

function readWhole(value: unknown, path: string): number {
	if (value === undefined) fail(path, 'is missing');
	if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
	return fail(path, 'must be a whole number');
}

function readOptionalString(value: unknown, fallback: string, path: string): string {
	return value === undefined ? fallback : readString(value, path);
}

function readOptionalBoolean(value: unknown, fallback: boolean, path: string): boolean {
	return value === undefined ? fallback : readBoolean(value, path);
}

function readOptionalNumber(value: unknown, fallback: number, path: string): number {
	return value === undefined ? fallback : readNumber(value, path);
}

function readOptionalWhole(value: unknown, fallback: number, path: string): number {
	return value === undefined ? fallback : readWhole(value, path);
}
