/**
 * codec: the `.nbs` byte layout in both directions, plus the primitives it is built on.
 *
 * `parseSong` walks the bytes into the model and `writeSong` lays the model back out; a truncated
 * note list, layer list or custom instrument table keeps what was read and reports the loss, while
 * a header that ends early or a tick past the caller's ceiling is fatal. The writer emits the
 * header's format version, derives its statistics through the transformer chain, and clamps every
 * field to its declared width.
 *
 * The reader refuses to invent bytes that are not there, the writer grows its buffer as the song
 * needs, and both share the little-endian primitives at the end of this module. Panning and text
 * are converted exactly where the format stores them differently from the model.
 */

import {
	CUSTOM_INSTRUMENT_BASE,
	Hooks,
	NbsError,
	Notes,
	PANNING_CENTER,
	PANNING_LIMIT,
	VOLUME_FULL,
	VERSION_LATEST,
	defaultTransformers,
	vanillaInstruments,
	type CustomInstrument,
	type Header,
	type Layer,
	type Note,
	type Song,
	type Transformer,
} from './rsnbs-model';

// codec
//
// ++++++++++++============++++++++++++============++++++++++++============

/** Raised for bytes the codec cannot read at all, with a message a caller can show. */
export class NbsFormatError extends NbsError {
	constructor(detail: string) {
		super('format', detail);
		this.name = 'NbsFormatError';
	}
}

export interface ParseOptions {
	/** Called once per value that had to be changed, in the order it was found. */
	onWarning?: (message: string) => void;
	/** Deepest tick the caller can hold; a note past it stops the read. Unlimited by default. */
	maxTick?: number;
	/** Replaces the transformer chain; the crate's two hooks run by default. */
	hooks?: Transformer[];
}

export interface WriteOptions {
	/** Replaces the transformer chain; the crate's two hooks run by default. */
	hooks?: Transformer[];
}

/**
 * Reads one bare `.nbs` stream; a compressed container is the caller's business.
 *
 * A truncated note list, layer list or custom instrument table keeps what was read and reports the
 * loss, since a song that is merely cut short is still worth opening.
 */
export function parseSong(bytes: Uint8Array, options: ParseOptions = {}): Song {
	const warn = options.onWarning ?? noWarnings;
	const hooks = new Hooks(options.hooks ?? defaultTransformers());
	const reader = new ByteReader(bytes);
	const header = hooks.decodeHeader(readHeader(reader, warn));
	const firstCustom = customSlotBase(header.defaultInstruments, warn);
	const notes = readNotes(reader, header.version, firstCustom, options.maxTick ?? Infinity, warn, hooks);
	const layers = readLayers(reader, header.version, header.songLayers, warn, hooks);
	const customInstruments = readCustomInstruments(reader, warn, hooks);
	return hooks.decodeSong({ header, notes, layers, customInstruments });
}

/** Writes the song as a bare stream in the header's format version, its statistics derived. */
export function writeSong(song: Song, options: WriteOptions = {}): Uint8Array {
	const hooks = new Hooks(options.hooks ?? defaultTransformers());
	const source = { ...song, header: { ...song.header, version: writeVersion(song.header.version) } };
	const encoded = hooks.encodeSong(source);
	const version = encoded.header.version;
	const firstCustom = vanillaInstruments(version);
	const writer = new ByteWriter();
	writeHeader(writer, hooks.encodeHeader(encoded.header), version);
	writeNotes(writer, encoded.notes, version, firstCustom, hooks);
	writeLayers(writer, encoded.layers, version, hooks);
	writeCustomInstruments(writer, encoded.customInstruments, firstCustom, hooks);
	return writer.toBytes();
}

/** The writer knows versions 0 to 6; a header outside that range is written as the newest it does. */
function writeVersion(version: number): number {
	if (!Number.isFinite(version)) return VERSION_LATEST;
	return Math.min(Math.max(Math.floor(version), 0), VERSION_LATEST);
}

// header
//
// ++++++++++++============++++++++++++============++++++++++++============

function readHeader(reader: ByteReader, warn: (message: string) => void): Header {
	try {
		return readHeaderFields(reader, warn);
	} catch (error) {
		if (!(error instanceof TruncatedBytesError)) throw error;
		throw new NbsFormatError('the file header is truncated');
	}
}

function readHeaderFields(reader: ByteReader, warn: (message: string) => void): Header {
	const marker = reader.u16();
	const version = marker === 0 ? reader.u8() : 0;
	if (version > VERSION_LATEST) {
		warn(`format version ${version} is newer than ${VERSION_LATEST}; read with the newest rules`);
	}
	const defaultInstruments = version === 0 ? 10 : reader.u8();
	return {
		version,
		defaultInstruments,
		songLength: version >= VERSION_SONG_LENGTH ? reader.u16() : marker,
		songLayers: reader.u16(),
		songName: reader.string(),
		songAuthor: reader.string(),
		originalAuthor: reader.string(),
		description: reader.string(),
		tempo: reader.u16() / TEMPO_SCALE,
		autoSave: reader.u8() !== 0,
		autoSaveDuration: reader.u8(),
		timeSignature: reader.u8(),
		minutesSpent: reader.u32(),
		leftClicks: reader.u32(),
		rightClicks: reader.u32(),
		blocksAdded: reader.u32(),
		blocksRemoved: reader.u32(),
		songOrigin: reader.string(),
		isLoop: version >= VERSION_LOOP ? reader.u8() !== 0 : false,
		maxLoopCount: version >= VERSION_LOOP ? reader.u8() : 0,
		loopStart: version >= VERSION_LOOP ? reader.u16() : 0,
	};
}

/** A file addresses custom slots after its own vanilla table; the model always after twenty. */
function customSlotBase(declared: number, warn: (message: string) => void): number {
	if (declared >= 1) return declared;
	warn('the header declares no default instruments; custom slots start at 20');
	return CUSTOM_INSTRUMENT_BASE;
}

function writeHeader(writer: ByteWriter, header: Header, version: number): void {
	if (version > 0) {
		writer.u16(0); // an empty legacy length announces the versioned header that follows
		writer.u8(version);
		writer.u8(clamp(header.defaultInstruments, 0, MAX_BYTE));
	} else {
		writer.u16(clamp(header.songLength, 1, MAX_SHORT)); // version 0 has nowhere else to keep it
	}
	if (version >= VERSION_SONG_LENGTH) writer.u16(clamp(header.songLength, 0, MAX_SHORT));
	writer.u16(clamp(header.songLayers, 0, MAX_SHORT));
	writer.string(header.songName);
	writer.string(header.songAuthor);
	writer.string(header.originalAuthor);
	writer.string(header.description);
	writer.u16(clamp(Math.round(header.tempo * TEMPO_SCALE), 0, MAX_SHORT));
	writer.u8(header.autoSave ? 1 : 0);
	writer.u8(clamp(header.autoSaveDuration, 0, MAX_BYTE));
	writer.u8(clamp(header.timeSignature, 0, MAX_BYTE));
	writer.u32(clamp(header.minutesSpent, 0, MAX_LONG));
	writer.u32(clamp(header.leftClicks, 0, MAX_LONG));
	writer.u32(clamp(header.rightClicks, 0, MAX_LONG));
	writer.u32(clamp(header.blocksAdded, 0, MAX_LONG));
	writer.u32(clamp(header.blocksRemoved, 0, MAX_LONG));
	writer.string(header.songOrigin);
	if (version >= VERSION_LOOP) {
		writer.u8(header.isLoop ? 1 : 0);
		writer.u8(clamp(header.maxLoopCount, 0, MAX_BYTE));
		writer.u16(clamp(header.loopStart, 0, MAX_SHORT));
	}
}

// notes
//
// ++++++++++++============++++++++++++============++++++++++++============

function readNotes(
	reader: ByteReader,
	version: number,
	firstCustom: number,
	maxTick: number,
	warn: (message: string) => void,
	hooks: Hooks,
): Notes {
	const notes = new Notes();
	let tick = -1;
	try {
		for (let jump = reader.u16(); jump !== 0; jump = reader.u16()) {
			tick += jump;
			if (tick > maxTick) throw new NbsFormatError(`a note sits at tick ${tick}, past the ${maxTick} a song can hold`);
			let layer = -1;
			for (let layerJump = reader.u16(); layerJump !== 0; layerJump = reader.u16()) {
				layer += layerJump;
				notes.insert(tick, layer, readNote(reader, version, firstCustom, hooks));
			}
		}
	} catch (error) {
		if (!(error instanceof TruncatedBytesError)) throw error;
		warn(`note data ends after ${notes.size} notes`);
	}
	return notes;
}

function readNote(reader: ByteReader, version: number, firstCustom: number, hooks: Hooks): Note {
	const wireInstrument = reader.u8();
	const key = reader.u8();
	const detailed = version >= VERSION_NOTE_MODULATION;
	return hooks.decodeNote({
		instrument: hooks.decodeInstrument(modelInstrument(wireInstrument, firstCustom)),
		key,
		velocity: detailed ? clamp(reader.u8(), 0, VOLUME_FULL) : VOLUME_FULL,
		panning: detailed ? readPanning(reader) : PANNING_CENTER,
		pitch: detailed ? reader.i16() : 0,
	});
}

/** A byte below the file's vanilla count names a vanilla instrument; the rest name a slot. */
function modelInstrument(wire: number, firstCustom: number): number {
	return wire < firstCustom ? wire : CUSTOM_INSTRUMENT_BASE + wire - firstCustom;
}

function writeNotes(writer: ByteWriter, notes: Notes, version: number, firstCustom: number, hooks: Hooks): void {
	let previousTick = -1;
	let previousLayer = -1;
	for (const [position, note] of notes.entries()) {
		if (position.tick !== previousTick) {
			if (previousTick >= 0) writer.u16(0); // close the chord of the tick that just ended
			writeTickJump(writer, position.tick - previousTick);
			previousTick = position.tick;
			previousLayer = -1;
		}
		if (position.layer <= previousLayer) continue;
		writer.u16(position.layer - previousLayer);
		previousLayer = position.layer;
		writeNote(writer, note, version, firstCustom, hooks);
	}
	if (previousTick >= 0) writer.u16(0);
	writer.u16(0);
}

/** A jump is a `u16`, so a longer gap is crossed with empty chords that add no note. */
function writeTickJump(writer: ByteWriter, delta: number): void {
	while (delta > MAX_SHORT) {
		writer.u16(MAX_SHORT);
		writer.u16(0);
		delta -= MAX_SHORT;
	}
	writer.u16(delta);
}

function writeNote(writer: ByteWriter, note: Note, version: number, firstCustom: number, hooks: Hooks): void {
	const encoded = hooks.encodeNote(note);
	const instrument = hooks.encodeInstrument(encoded.instrument);
	writer.u8(
		instrument >= CUSTOM_INSTRUMENT_BASE
			? clamp(firstCustom + instrument - CUSTOM_INSTRUMENT_BASE, 0, MAX_BYTE)
			: clamp(instrument < firstCustom ? instrument : 0, 0, MAX_BYTE),
	);
	writer.u8(clamp(encoded.key, 0, MAX_BYTE));
	if (version >= VERSION_NOTE_MODULATION) {
		writer.u8(clamp(encoded.velocity, 0, VOLUME_FULL));
		writer.u8(clamp(encoded.panning + WIRE_PAN_CENTER, 0, MAX_BYTE));
		writer.i16(clamp(encoded.pitch, MIN_SHORT, MAX_SIGNED_SHORT));
	}
}

// layers
//
// ++++++++++++============++++++++++++============++++++++++++============

function readLayers(
	reader: ByteReader,
	version: number,
	count: number,
	warn: (message: string) => void,
	hooks: Hooks,
): Layer[] {
	const layers: Layer[] = [];
	try {
		while (layers.length < count) layers.push(readLayer(reader, version, hooks));
	} catch (error) {
		if (!(error instanceof TruncatedBytesError)) throw error;
		warn(`layer list ends after ${layers.length} of ${count} layers`);
	}
	return layers;
}

function readLayer(reader: ByteReader, version: number, hooks: Hooks): Layer {
	const name = reader.string();
	const disabled = version >= VERSION_LAYER_LOCK ? reader.u8() !== 0 : false;
	const volume = clamp(reader.u8(), 0, VOLUME_FULL);
	const panning = version >= VERSION_LAYER_PAN ? readPanning(reader) : PANNING_CENTER;
	return hooks.decodeLayer({ name, disabled, volume, panning });
}

function writeLayers(writer: ByteWriter, layers: Layer[], version: number, hooks: Hooks): void {
	for (const layer of layers) {
		const encoded = hooks.encodeLayer(layer);
		writer.string(encoded.name);
		if (version >= VERSION_LAYER_LOCK) writer.u8(encoded.disabled ? 1 : 0);
		writer.u8(clamp(encoded.volume, 0, VOLUME_FULL));
		if (version >= VERSION_LAYER_PAN) writer.u8(clamp(encoded.panning + WIRE_PAN_CENTER, 0, MAX_BYTE));
	}
}

// custom instruments
//
// ++++++++++++============++++++++++++============++++++++++++============

function readCustomInstruments(
	reader: ByteReader,
	warn: (message: string) => void,
	hooks: Hooks,
): CustomInstrument[] {
	const instruments: CustomInstrument[] = [];
	try {
		const count = reader.u8();
		while (instruments.length < count) {
			instruments.push(
				hooks.decodeCustomInstrument({
					name: reader.string(),
					file: reader.string(),
					pitch: reader.u8(),
					pressKey: reader.u8() !== 0,
				}),
			);
		}
	} catch (error) {
		if (!(error instanceof TruncatedBytesError)) throw error;
		// A version before the table's introduction simply ends where the list would start.
		if (instruments.length > 0) warn(`custom instrument list ends after ${instruments.length} slots`);
	}
	return hooks.decodeCustomInstruments(instruments);
}

function writeCustomInstruments(
	writer: ByteWriter,
	instruments: CustomInstrument[],
	firstCustom: number,
	hooks: Hooks,
): void {
	const table = hooks.encodeCustomInstruments(instruments);
	const count = Math.min(table.length, MAX_BYTE, 0x100 - firstCustom);
	writer.u8(count);
	for (let slot = 0; slot < count; slot++) {
		const instrument = hooks.encodeCustomInstrument(table[slot]);
		writer.string(instrument.name);
		writer.string(instrument.file);
		writer.u8(clamp(instrument.pitch, 0, MAX_BYTE));
		writer.u8(instrument.pressKey ? 1 : 0);
	}
}

// wire primitives
//
// ++++++++++++============++++++++++++============++++++++++++============

const MAX_BYTE = 0xff;
const MAX_SHORT = 0xffff;
const MAX_SIGNED_SHORT = 0x7fff;
const MIN_SHORT = -0x8000;
const MAX_LONG = 0xffff_ffff;
/** Byte value that stores centred panning; the rsnbs model itself uses signed -100..100. */
const WIRE_PAN_CENTER = 100;
const TEMPO_SCALE = 100;
const INITIAL_CAPACITY = 4096;

const VERSION_LAYER_PAN = 2;
const VERSION_SONG_LENGTH = 3;
const VERSION_NOTE_MODULATION = 4;
const VERSION_LAYER_LOCK = 4;
const VERSION_LOOP = 4;

const utf8 = new TextDecoder('utf-8', { fatal: true });
const legacy = new TextDecoder('windows-1252');
const text = new TextEncoder();

/** A file the reader could not finish; the caller decides whether the part it read is worth keeping. */
class TruncatedBytesError extends NbsFormatError {
	constructor() {
		super('the bytes end inside a structure');
	}
}

function noWarnings(): void {}

/** Files saved before the format settled on UTF-8 store single-byte text in the same slot. */
function decodeText(bytes: Uint8Array): string {
	try {
		return utf8.decode(bytes);
	} catch {
		return legacy.decode(bytes);
	}
}

/** Panning is a signed value in the wire model and an offset from `100` on the wire bytes. */
function readPanning(reader: ByteReader): number {
	return clamp(reader.u8() - WIRE_PAN_CENTER, -PANNING_LIMIT, PANNING_LIMIT);
}

function clamp(value: number, min: number, max: number): number {
	const rounded = Math.round(value);
	if (!Number.isFinite(rounded)) return min;
	return Math.min(Math.max(rounded, min), max);
}

/** Reads the little-endian layout of the format and refuses to invent bytes that are not there. */
class ByteReader {
	private readonly bytes: Uint8Array;
	private readonly view: DataView;
	private position = 0;

	constructor(bytes: Uint8Array) {
		this.bytes = bytes;
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}

	u8(): number {
		this.need(1);
		return this.view.getUint8(this.position++);
	}

	u16(): number {
		this.need(2);
		const value = this.view.getUint16(this.position, true);
		this.position += 2;
		return value;
	}

	i16(): number {
		this.need(2);
		const value = this.view.getInt16(this.position, true);
		this.position += 2;
		return value;
	}

	u32(): number {
		this.need(4);
		const value = this.view.getUint32(this.position, true);
		this.position += 4;
		return value;
	}

	string(): string {
		const length = this.u32();
		this.need(length);
		const start = this.bytes.byteOffset + this.position;
		this.position += length;
		return decodeText(new Uint8Array(this.bytes.buffer, start, length));
	}

	private need(length: number): void {
		if (this.position + length <= this.bytes.byteLength) return;
		throw new TruncatedBytesError();
	}
}

/** Writes the same layout, growing its buffer as the song needs, truncating every field width. */
class ByteWriter {
	private buffer = new Uint8Array(INITIAL_CAPACITY);
	private view = new DataView(this.buffer.buffer);
	private position = 0;

	u8(value: number): void {
		this.reserve(1);
		this.buffer[this.position++] = value;
	}

	u16(value: number): void {
		this.reserve(2);
		this.view.setUint16(this.position, value, true);
		this.position += 2;
	}

	i16(value: number): void {
		this.reserve(2);
		this.view.setInt16(this.position, value, true);
		this.position += 2;
	}

	u32(value: number): void {
		this.reserve(4);
		this.view.setUint32(this.position, value, true);
		this.position += 4;
	}

	string(value: string): void {
		const encoded = text.encode(value);
		this.u32(encoded.byteLength);
		this.reserve(encoded.byteLength);
		this.buffer.set(encoded, this.position);
		this.position += encoded.byteLength;
	}

	toBytes(): Uint8Array {
		return this.buffer.slice(0, this.position);
	}

	private reserve(length: number): void {
		if (this.position + length <= this.buffer.byteLength) return;
		let capacity = this.buffer.byteLength * 2;
		while (capacity < this.position + length) capacity *= 2;
		const grown = new Uint8Array(capacity);
		grown.set(this.buffer.subarray(0, this.position));
		this.buffer = grown;
		this.view = new DataView(grown.buffer);
	}
}
