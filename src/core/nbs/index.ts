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
 *
 * Pan and amplitude are converted at this seam only: NBS wire panning is signed -100..100 as a
 * linear stereo position and wire volume is a linear 0..100 amplitude, while the document stores a
 * psychological pan angle in radians and linear gain in 0..1. Pan uses sin/asin so NBS has no
 * front/back axis and a behind angle exports as centred panning; gain is scaled linearly.
 */

import { clampGain, GAIN_SILENT, GAIN_UNITY, type Gain } from '@/core/music/gain';
import { clampPan, clampPanPosition, PAN_FRONT, panAngleFromPosition, panPositionFromAngle, type PanAngle } from '@/core/music/pan';
import { contentLength, createNote, createTrack, reseedIds } from '@/core/song/song';
import { KEY_MAX, KEY_MIN, type Instrument, type Song, type Track } from '@/core/song/types';
import { formatTrack } from '@/core/tracks/format';
import { resolveTrack } from '@/core/tracks/resolve';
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
	const wireLayers = decoded.layers.length > 0 ? decoded.layers : [];
	const groups = groupWireLayers(wireLayers);
	const tracks: Track[] = [];
	const layerBindings: LayerBinding[] = [];
	for (const group of groups) {
		const layers = group.map((layerIndex) => wireLayers[layerIndex]);
		const first = layers[0];
		const sharedVolume = layers.every((layer) => layer.volume === first.volume);
		const sharedPanning = layers.every((layer) => layer.panning === first.panning);
		const sharedDisabled = layers.every((layer) => layer.disabled === first.disabled);
		const track = createTrack(first?.name ?? '');
		track.gain = sharedVolume ? gainFromWire(first?.volume ?? rsnbs.VOLUME_FULL) : GAIN_UNITY;
		track.pan = sharedPanning ? panFromWire(first?.panning ?? 0) : PAN_FRONT;
		track.muted = sharedDisabled ? first?.disabled ?? false : false;
		tracks.push(track);
		const binding = {
			track,
			foldGain: !sharedVolume,
			foldPan: !sharedPanning,
			foldMute: !sharedDisabled,
		};
		for (const layerIndex of group) layerBindings[layerIndex] = binding;
	}
	if (tracks.length === 0 && decoded.notes.size > 0) {
		const fallbackTrack = createTrack('Track 1');
		tracks.push(fallbackTrack);
		layerBindings[0] = { track: fallbackTrack, foldGain: false, foldPan: false, foldMute: false };
	}
	const fallback = tracks[0] ?? null;
	let lastTick = 0;
	for (const [position, note] of decoded.notes.entries()) {
		if (position.layer >= layerBindings.length) {
			report(`a note sits on layer ${position.layer} but the file has ${layerBindings.length}; moved to the last track`);
		}
		const binding = layerBindings[Math.min(position.layer, layerBindings.length - 1)];
		const track = binding?.track ?? fallback;
		if (!track) {
			report(`a note sits on layer ${position.layer} but the file has no track; the note was dropped`);
			continue;
		}
		const layer = wireLayers[position.layer];
		const velocity = binding?.foldGain && layer ? rsnbs.combineVolumes(note.velocity, layer.volume) : note.velocity;
		const panning = binding?.foldPan && layer ? rsnbs.combinePanning(note.panning, layer.panning) : note.panning;
		const silenced = Boolean(binding?.foldMute && layer?.disabled);
		track.notes.push(
			createNote({
				tick: position.tick,
				instrument: note.instrument,
				key: clampWarn(note.key, KEY_MIN, KEY_MAX, report, 'note key'),
				gain: silenced ? GAIN_SILENT : gainFromWire(velocity),
				pan: panFromWire(panning),
				detune: clampWarn(note.pitch, -DETUNE_LIMIT, DETUNE_LIMIT, report, 'note detune'),
			}),
		);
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
		tracks,
		instruments: toDocumentInstruments(decoded.customInstruments, report),
	};
}

/** One wire layer's track binding; conflicting layer effects fold into that layer's notes. */
interface LayerBinding {
	track: Track;
	foldGain: boolean;
	foldPan: boolean;
	foldMute: boolean;
}

/** Groups consecutive named wire layers into runs bounded by blank-named layers. */
function groupWireLayers(layers: readonly rsnbs.Layer[]): number[][] {
	const groups: number[][] = [];
	let run: number[] | null = null;
	for (let index = 0; index < layers.length; index++) {
		if (layers[index].name.trim() === '') {
			groups.push([index]);
			run = null;
			continue;
		}
		if (!run) {
			run = [];
			groups.push(run);
		}
		run.push(index);
	}
	return groups;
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
	const { layers, notes } = toWire(song, report);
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

/** Builds wire layers and notes from exposed tracks, flattening clips and formatting layers. */
function toWire(song: Song, report: (message: string) => void): { layers: rsnbs.Layer[]; notes: rsnbs.Notes } {
	const layers: rsnbs.Layer[] = [];
	const notes = new rsnbs.Notes();
	for (const track of song.tracks) {
		if (!track.exposed) continue;
		const resolved = resolveTrack(song, track.id);
		const indexed = resolved.map((entry, index) => ({
			id: index,
			tick: entry.tick,
			instrument: entry.instrument,
			key: entry.key,
			gain: entry.gain,
			pan: entry.pan,
			detune: entry.detune,
		}));
		const tempSong: Song = {
			...song,
			tracks: [{ ...track, notes: indexed, clips: [] }],
		};
		let formatted = formatTrack(tempSong, track.id, new Map([[track.id, { start: 0, end: 1 }]]));
		if (formatted.length === 0) formatted = [{ index: 0, items: [] }];
		for (const formattedLayer of formatted) {
			if (layers.length >= MAX_SHORT) {
				report(`the song exceeds ${MAX_SHORT} layers; later layers were dropped`);
				break;
			}
			const wireLayer = {
				name: track.name,
				disabled: track.muted,
				volume: gainToWire(track.gain),
				panning: panToWire(track.pan),
			};
			const layerIndex = layers.length;
			layers.push(wireLayer);
			for (const item of formattedLayer.items) {
				if (item.kind !== 'note') continue;
				const resolvedNote = resolved[item.note.id];
				if (!resolvedNote) continue;
				const tick = Number.isFinite(resolvedNote.tick) ? Math.floor(resolvedNote.tick) : 0;
				if (tick < 0) {
					report(`the note at tick ${tick} sits before the origin; the wire format cannot store it, so it was dropped`);
					continue;
				}
				if (!Number.isInteger(resolvedNote.tick)) {
					report(`the note at tick ${resolvedNote.tick} was quantised to tick ${tick}`);
				}
				if (notes.get(tick, layerIndex)) {
					report(`another note already occupies tick ${tick} on layer ${layerIndex}; the duplicate was dropped`);
					continue;
				}
				const topGain = clampGain(track.gain);
				const innerGain: Gain = topGain > 0 ? clampGain(resolvedNote.gain / topGain) : GAIN_SILENT;
				const panning = panToWire(clampPan(resolvedNote.pan - track.pan));
				notes.insert(tick, layerIndex, {
					instrument: clamp(resolvedNote.instrument, 0, MAX_BYTE),
					key: clamp(resolvedNote.key, KEY_MIN, KEY_MAX),
					velocity: gainToWire(innerGain),
					panning,
					pitch: clamp(resolvedNote.detune, -DETUNE_LIMIT, DETUNE_LIMIT),
				});
			}
		}
		if (layers.length >= MAX_SHORT) break;
	}
	return { layers, notes };
}

/** Wire volume is a linear amplitude percentage; the document keeps linear gain in 0..1. */
function gainFromWire(volume: number): Gain {
	return clampGain(volume / rsnbs.VOLUME_FULL);
}

/** Linear gain as the wire's rounded 0..100 volume value. */
function gainToWire(gain: Gain): number {
	return clamp(gain * rsnbs.VOLUME_FULL, 0, rsnbs.VOLUME_FULL);
}

/** Signed wire panning (-100..100) is a panner position; the document keeps the psychological angle. */
function panFromWire(panning: number): PanAngle {
	return panAngleFromPosition(clampPanPosition(panning / rsnbs.PANNING_LIMIT));
}

/** Panner position of a psychological angle, rounded to the signed wire panning. */
function panToWire(pan: PanAngle): number {
	return Math.round(panPositionFromAngle(pan) * rsnbs.PANNING_LIMIT);
}

/** Dense slot list, so a note that references a slot keeps that slot's position on the wire. */
function toWireInstruments(song: Song): rsnbs.CustomInstrument[] {
	const slots: (rsnbs.CustomInstrument | undefined)[] = [];
	for (const track of song.tracks) {
		if (!track.exposed) continue;
		for (const note of resolveTrack(song, track.id)) reserveSlots(slots, slotOf(note.instrument));
	}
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
