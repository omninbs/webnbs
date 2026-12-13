/**
 * The `.nbs` codec as the editor uses it: a file in, the document model out.
 *
 * `rsnbs.ts` owns the format and its own wire model; this module is the seam to `core/song`. It
 * unwraps the gzip container, converts between the two models and turns every value it changes into
 * a warning instead of a lost song. Reading accepts every format version from 0 to 6; writing
 * always targets version 6, the newest.
 *
 * A file that cannot be read at all raises `NbsFileError` with a message a caller can show: a gzip
 * body that will not inflate, a header that ends early, a tick past `MAX_SONG_TICKS`. Everything
 * else degrades to a warning.
 */

import { contentLength, createLayer, reseedIds, takeId } from '@/core/song/song';
import {
	KEY_MAX,
	KEY_MIN,
	PAN_CENTER,
	VELOCITY_MAX,
	type Instrument,
	type Layer,
	type Note,
	type Song,
} from '@/core/song/types';
import * as rsnbs from './rsnbs';

export { CUSTOM_INSTRUMENT_BASE } from './rsnbs';

export interface ParseNbsOptions {
	/** Called once per distinct problem found in the file, in the order they were found. */
	onWarning?: (message: string) => void;
}

export interface SerializeNbsOptions {
	/** Called once per distinct note the document holds and the file cannot, in drop order. */
	onWarning?: (message: string) => void;
}

/**
 * Longest song the reader accepts, in ticks.
 *
 * Ten minutes at the fastest tempo the header can declare, 655.35 ticks per second, so every song
 * short enough to render is short enough to open. A jump repeated past it is damage: the caller is
 * told with `NbsFileError` instead of handed a song no surface can draw.
 */
export const MAX_SONG_TICKS = 393_210;

/** Raised for a file the codec cannot open at all: a truncated header, a corrupt gzip body. */
export class NbsFileError extends Error {
	constructor(detail: string) {
		super(`nbs: ${detail}`);
		this.name = 'NbsFileError';
	}
}

/** A corrupt file can produce a report per note; the first few say everything a user can act on. */
const MAX_WARNINGS = 100;

/** Detune is stored in cents and the model keeps it within one octave either way. */
const DETUNE_LIMIT = 1200;

/** Custom instruments are tuned to this key unless the file says otherwise. */
const DEFAULT_INSTRUMENT_KEY = 45;

const MAX_BYTE = 0xff;
const MAX_SHORT = 0xffff;

/** Gzip files start with `1f 8b`; anything else is read as a bare NBS stream. */
export function isGzip(bytes: Uint8Array): boolean {
	return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export async function parseNbs(bytes: Uint8Array, options: ParseNbsOptions = {}): Promise<Song> {
	const raw = isGzip(bytes) ? await gunzip(bytes) : bytes;
	const report = createReport(options.onWarning);
	let decoded: rsnbs.Song;
	try {
		decoded = rsnbs.parseSong(raw, { onWarning: report, maxTick: MAX_SONG_TICKS });
	} catch (error) {
		if (error instanceof rsnbs.NbsFormatError) throw new NbsFileError(error.message);
		throw error;
	}
	const song = toDocument(decoded, report);
	reseedIds(song);
	return song;
}

/** The newest format, gzip-compressed: what a `.nbs` file on disk looks like. */
export async function serializeNbs(song: Song, options: SerializeNbsOptions = {}): Promise<Uint8Array> {
	return gzip(toBytes(song, options));
}

/** The same bytes without the compression wrapper, for inspection and for plain clients. */
export async function serializeNbsPlain(song: Song, options: SerializeNbsOptions = {}): Promise<Uint8Array> {
	return toBytes(song, options);
}

function toBytes(song: Song, options: SerializeNbsOptions): Uint8Array {
	return rsnbs.writeSong(fromDocument(song, createReport(options.onWarning)));
}

// document model
//
// ++++++++++++============++++++++++++============++++++++++++============

function toDocument(decoded: rsnbs.Song, report: (message: string) => void): Song {
	const layers = toDocumentLayers(decoded.layers);
	const notes: Note[] = [];
	let lastTick = 0;
	for (const [position, note] of decoded.notes.entries()) {
		if (position.layer >= layers.length) {
			report(`a note sits on layer ${position.layer} but the file has ${layers.length}; moved to the last layer`);
		}
		notes.push({
			id: takeId(),
			tick: position.tick,
			layer: Math.min(position.layer, layers.length - 1),
			instrument: note.instrument,
			key: clampWarn(note.key, KEY_MIN, KEY_MAX, report, 'note key'),
			velocity: note.velocity,
			pan: note.panning + PAN_CENTER,
			detune: clampWarn(note.pitch, -DETUNE_LIMIT, DETUNE_LIMIT, report, 'note detune'),
		});
		lastTick = Math.max(lastTick, position.tick);
	}
	return {
		version: decoded.header.version,
		name: decoded.header.songName,
		author: decoded.header.songAuthor,
		originalAuthor: decoded.header.originalAuthor,
		description: decoded.header.description,
		tempo: decoded.header.tempo,
		timeSignature: decoded.header.timeSignature,
		length: Math.max(decoded.header.songLength, lastTick + 1),
		loop: {
			enabled: decoded.header.isLoop,
			count: decoded.header.maxLoopCount,
			start: decoded.header.loopStart,
		},
		layers,
		notes,
		instruments: toDocumentInstruments(decoded.customInstruments, report),
	};
}

function toDocumentLayers(layers: rsnbs.Layer[]): Layer[] {
	if (layers.length === 0) return [createLayer('')];
	return layers.map((layer) => ({
		id: takeId(),
		name: layer.name,
		volume: layer.volume,
		pan: layer.panning + PAN_CENTER,
		locked: layer.disabled,
	}));
}

function toDocumentInstruments(instruments: rsnbs.CustomInstrument[], report: (message: string) => void): Instrument[] {
	return instruments.map((entry, slot) => ({
		id: rsnbs.CUSTOM_INSTRUMENT_BASE + slot,
		name: entry.name,
		sound: entry.file,
		pressKey: entry.pressKey,
		key: clampWarn(entry.pitch, KEY_MIN, KEY_MAX, report, 'instrument key'),
	}));
}

function fromDocument(song: Song, report: (message: string) => void): rsnbs.Song {
	const layers = toWireLayers(song);
	const notes = toWireNotes(song, layers.length, report);
	return {
		header: {
			version: rsnbs.VERSION_LATEST,
			defaultInstruments: rsnbs.vanillaInstruments(rsnbs.VERSION_LATEST),
			songLength: Math.min(contentLength(song), MAX_SHORT),
			songLayers: layers.length,
			songName: song.name,
			songAuthor: song.author,
			originalAuthor: song.originalAuthor,
			description: song.description,
			tempo: song.tempo,
			autoSave: false,
			autoSaveDuration: 0,
			timeSignature: song.timeSignature,
			minutesSpent: 0,
			leftClicks: 0,
			rightClicks: 0,
			blocksAdded: 0,
			blocksRemoved: 0,
			songOrigin: '',
			isLoop: song.loop.enabled,
			maxLoopCount: song.loop.count,
			loopStart: song.loop.start,
		},
		notes,
		layers,
		customInstruments: toWireInstruments(song),
	};
}

/** Layers covering every note, so no note is written onto a layer the file does not declare. */
function toWireLayers(song: Song): rsnbs.Layer[] {
	let count = Math.min(song.layers.length, MAX_SHORT);
	for (const note of song.notes) {
		if (!Number.isFinite(note.layer)) continue;
		count = Math.min(Math.max(count, Math.floor(note.layer) + 1), MAX_SHORT);
	}
	const layers: rsnbs.Layer[] = [];
	for (let index = 0; index < count; index++) {
		const layer = song.layers[index];
		layers.push(
			layer
				? {
						name: layer.name,
						disabled: layer.locked,
						volume: clamp(layer.volume, 0, VELOCITY_MAX),
						panning: clamp(layer.pan - PAN_CENTER, -PAN_CENTER, PAN_CENTER),
					}
				: { name: '', disabled: false, volume: VELOCITY_MAX, panning: 0 },
		);
	}
	return layers;
}

function toWireNotes(song: Song, layerCount: number, report: (message: string) => void): rsnbs.Notes {
	const notes = new rsnbs.Notes();
	for (const note of song.notes) {
		const tick = Number.isFinite(note.tick) ? Math.floor(note.tick) : 0;
		if (tick < 0) {
			report(`the note at tick ${tick} sits before the origin; the wire format cannot store it, so it was dropped`);
			continue;
		}
		const layer = clamp(note.layer, 0, Math.max(layerCount - 1, 0));
		if (notes.get(tick, layer)) {
			report(`a second note sits on tick ${tick}, layer ${layer}; the format holds one, so it was dropped`);
			continue;
		}
		notes.insert(tick, layer, {
			instrument: clamp(note.instrument, 0, MAX_BYTE),
			key: clamp(note.key, KEY_MIN, KEY_MAX),
			velocity: clamp(note.velocity, 0, VELOCITY_MAX),
			panning: clamp(note.pan - PAN_CENTER, -PAN_CENTER, PAN_CENTER),
			pitch: clamp(note.detune, -DETUNE_LIMIT, DETUNE_LIMIT),
		});
	}
	return notes;
}

/** Dense slot list, so a note that references a slot keeps that slot's position on the wire. */
function toWireInstruments(song: Song): rsnbs.CustomInstrument[] {
	const slots: (rsnbs.CustomInstrument | undefined)[] = [];
	for (const note of song.notes) reserveSlots(slots, slotOf(note.instrument));
	for (const instrument of song.instruments) {
		const slot = slotOf(instrument.id);
		if (slot < 0 || slot >= rsnbs.MAX_CUSTOM_INSTRUMENTS) continue;
		reserveSlots(slots, slot);
		slots[slot] = {
			name: instrument.name,
			file: instrument.sound,
			pitch: clamp(instrument.key, KEY_MIN, KEY_MAX),
			pressKey: instrument.pressKey,
		};
	}
	return slots.map((slot) => slot ?? emptyInstrument());
}

function emptyInstrument(): rsnbs.CustomInstrument {
	return { name: '', file: '', pitch: DEFAULT_INSTRUMENT_KEY, pressKey: false };
}

function reserveSlots(slots: (rsnbs.CustomInstrument | undefined)[], slot: number): void {
	while (slot >= slots.length && slots.length < rsnbs.MAX_CUSTOM_INSTRUMENTS) slots.push(undefined);
}

function slotOf(instrument: number): number {
	return instrument >= rsnbs.CUSTOM_INSTRUMENT_BASE
		? Math.floor(instrument) - rsnbs.CUSTOM_INSTRUMENT_BASE
		: -1;
}

// reporting
//
// ++++++++++++============++++++++++++============++++++++++++============

function createReport(onWarning?: (message: string) => void): (message: string) => void {
	const seen = new Set<string>();
	if (!onWarning) return () => {};
	return (message) => {
		if (seen.has(message) || seen.size >= MAX_WARNINGS) return;
		seen.add(message);
		onWarning(message);
	};
}

function clamp(value: number, min: number, max: number): number {
	const rounded = Math.round(value);
	if (!Number.isFinite(rounded)) return min;
	return Math.min(Math.max(rounded, min), max);
}

function clampWarn(value: number, min: number, max: number, report: (message: string) => void, field: string): number {
	if (value >= min && value <= max) return value;
	report(`${field} ${value} is outside ${min}..${max}; clamped`);
	return Math.min(Math.max(value, min), max);
}

// gzip container
//
// ++++++++++++============++++++++++++============++++++++++++============

function through(bytes: Uint8Array, transform: CompressionStream | DecompressionStream): Promise<Uint8Array> {
	const source = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(bytes);
			controller.close();
		},
	});
	// The platform types pin the writable side to `BufferSource`; the bytes we hold are one.
	const piped = source.pipeThrough(transform as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
	return collect(piped);
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (let next = await reader.read(); !next.done; next = await reader.read()) {
		chunks.push(next.value);
		total += next.value.byteLength;
	}
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
	try {
		return await through(bytes, new DecompressionStream('gzip'));
	} catch (error) {
		// A valid header with a corrupt body fails inside the platform stream, not in our reader.
		throw new NbsFileError(`the gzip body is damaged (${describe(error)})`);
	}
}

/** The platform's own words for a stream failure, which a gzip error often leaves empty. */
function describe(error: unknown): string {
	if (!(error instanceof Error)) return String(error);
	return error.message || error.name;
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
	return through(bytes, new CompressionStream('gzip'));
}
