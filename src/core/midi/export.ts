/**
 * Song to Standard MIDI File, format 1.
 *
 * The model stores onsets where the file stores durations, so this pass writes the conductor track
 * a workstation expects and then one track per layer: its name, its pan, the program its instrument
 * maps to, and a short stub after each note so the note is audible. A layer made only of drums
 * travels on the drum channel, which is what makes an exported drum track land in a drum instrument.
 *
 * One song tick is written as a sixteenth note and the tempo meta is derived from `song.tempo`, so
 * the file lasts as long as the song does in the editor. Note pan, detune and layer volume have no
 * place in this mapping; a re-import recovers ticks, keys, velocities and instruments.
 *
 * A song a file cannot describe — an event farther from the previous one than a variable-length
 * quantity reaches — raises `MidiExportError` rather than writing a file that plays wrong.
 */

import { VELOCITY_MAX, type Layer, type Note, type Song } from '@/core/song/types';
import { PERCUSSION_CHANNEL, isPercussionLayer, programForInstrument } from './import';

/** Raised for a song whose timing or text no variable-length quantity can describe. */
export class MidiExportError extends Error {
	constructor(detail: string) {
		super(`smf write: ${detail}`);
		this.name = 'MidiExportError';
	}
}

const HEADER_ID = [0x4d, 0x54, 0x68, 0x64];
const TRACK_ID = [0x4d, 0x54, 0x72, 0x6b];
const HEADER_BYTES = 6;
const FORMAT_PARALLEL = 1;
const TICKS_PER_QUARTER = 480;
/** One song tick is the editor's ruler step, a sixteenth note. */
const TICKS_PER_SONG_TICK = TICKS_PER_QUARTER / 4;
/** With no lengths in the model, every note is a stub: a sixty-fourth note. */
const NOTE_GATE_TICKS = TICKS_PER_SONG_TICK / 4;
const MICROSECONDS_PER_QUARTER_CAP = 0xffffff;
const DEFAULT_MICROSECONDS_PER_QUARTER = 500000;
const MICROSECONDS_PER_SECOND = 1_000_000;
const VLQ_MAX = 0x0fffffff;
const VLQ_BASE = 0x80;
const DATA_BYTE_MAX = 0x7f;
/** A raw byte of the three-byte tempo field, which is not a variable-length digit. */
const BYTE_MAX = 0xff;
const META_TRACK_NAME = 0x03;
const META_END_OF_TRACK = 0x2f;
const META_TEMPO = 0x51;
const META_TIME_SIGNATURE = 0x58;
const CONTROLLER_PAN = 10;
const MIDI_KEY_OFFSET = 21;
const MIDI_KEY_MAX = 127;
const MIDI_VALUE_MAX = 127;
const PAN_MODEL_MAX = 200;
const INITIAL_CAPACITY = 512;
/** Channels a melodic layer may take; the drum channel is never handed out here. */
const MELODIC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];

export function writeMidiFile(song: Song): Uint8Array {
	const chunks = [conductorChunk(song)];
	const byLayer = notesByLayer(song);
	let melodic = 0;
	for (const [index, layer] of song.layers.entries()) {
		const notes = byLayer.get(index) ?? [];
		const channel = isPercussionLayer(notes) ? PERCUSSION_CHANNEL : MELODIC_CHANNELS[melodic++ % MELODIC_CHANNELS.length];
		chunks.push(layerChunk(layer, notes, index, channel));
	}
	return assemble(chunks);
}

/** The notes of every layer in one pass, so a wide layer table costs one scan instead of one each. */
function notesByLayer(song: Song): Map<number, Note[]> {
	const byLayer = new Map<number, Note[]>();
	for (const note of song.notes) {
		const bucket = byLayer.get(note.layer);
		if (bucket) bucket.push(note);
		else byLayer.set(note.layer, [note]);
	}
	return byLayer;
}

/** The track that carries what belongs to the song rather than to a layer: tempo, metre, name. */
function conductorChunk(song: Song): Uint8Array {
	const track = createTrackWriter();
	track.event(0, metaEvent(META_TRACK_NAME, song.name));
	track.event(0, metaEvent(META_TEMPO, microsecondsPerQuarter(song.tempo)));
	// numerator, denominator as a power of two (4 is 2), MIDI clocks per click, 32nds per quarter
	track.event(0, metaEvent(META_TIME_SIGNATURE, [clamp(song.timeSignature, 1, 32), 2, 24, 8]));
	track.event(0, metaEvent(META_END_OF_TRACK, []));
	return track.toBytes();
}

function layerChunk(layer: Layer, notes: readonly Note[], index: number, channel: number): Uint8Array {
	const track = createTrackWriter();
	track.event(0, metaEvent(META_TRACK_NAME, layer.name || `Layer ${index + 1}`));
	track.event(0, channelEvent(0xb0 | channel, CONTROLLER_PAN, scale(layer.pan, PAN_MODEL_MAX, MIDI_VALUE_MAX)));
	// On the drum channel the program names which drum the track uses: the standard ignores it there,
	// but the reader keeps it, so a percussion instrument survives a round trip.
	track.event(0, channelEvent(0xc0 | channel, programForInstrument(dominantInstrument(notes))));
	writeNotes(track, notes, channel);
	track.event(0, metaEvent(META_END_OF_TRACK, []));
	return track.toBytes();
}

/** Note-on and note-off pairs, written in tick order so the deltas never run backwards. */
function writeNotes(track: TrackWriter, notes: readonly Note[], channel: number): void {
	const events: { tick: number; rank: number; bytes: number[] }[] = [];
	for (const note of notes) {
		const key = clamp(note.key + MIDI_KEY_OFFSET, 0, MIDI_KEY_MAX);
		const velocity = Math.max(1, scale(note.velocity, VELOCITY_MAX, MIDI_VALUE_MAX));
		const tick = Math.round(note.tick) * TICKS_PER_SONG_TICK;
		if (tick < 0) continue;
		events.push({ tick, rank: 1, bytes: channelEvent(0x90 | channel, key, velocity) });
		events.push({ tick: tick + NOTE_GATE_TICKS, rank: 0, bytes: channelEvent(0x80 | channel, key, 0) });
	}
	events.sort((left, right) => left.tick - right.tick || left.rank - right.rank);
	for (const event of events) track.event(event.tick, event.bytes);
}

/** The instrument most of a layer's notes use, ties settled by the lower instrument index. */
function dominantInstrument(notes: readonly Note[]): number {
	const counts = new Map<number, number>();
	for (const note of notes) counts.set(note.instrument, (counts.get(note.instrument) ?? 0) + 1);
	let best = 0;
	let bestCount = 0;
	for (const [instrument, count] of counts) {
		if (count > bestCount || (count === bestCount && instrument < best)) {
			best = instrument;
			bestCount = count;
		}
	}
	return best;
}

/** A song tick lasts `1 / tempo` seconds, which the file holds as four of its own ticks. */
function microsecondsPerQuarter(tempo: number): number[] {
	const microseconds =
		Number.isFinite(tempo) && tempo > 0 ? Math.round((4 * MICROSECONDS_PER_SECOND) / tempo) : DEFAULT_MICROSECONDS_PER_QUARTER;
	const value = clamp(microseconds, 1, MICROSECONDS_PER_QUARTER_CAP);
	return [value >> 16, (value >> 8) & BYTE_MAX, value & BYTE_MAX];
}

function assemble(chunks: readonly Uint8Array[]): Uint8Array {
	const sink = createByteSink();
	sink.bytes(HEADER_ID);
	sink.u32(HEADER_BYTES);
	sink.u16(FORMAT_PARALLEL);
	sink.u16(chunks.length);
	sink.u16(TICKS_PER_QUARTER);
	for (const chunk of chunks) {
		sink.bytes(TRACK_ID);
		sink.u32(chunk.byteLength);
		sink.bytes(chunk);
	}
	return sink.toBytes();
}

function metaEvent(type: number, data: readonly number[] | string): number[] {
	const payload = typeof data === 'string' ? Array.from(textEncoder.encode(data)) : data;
	return [0xff, type, ...vlqBytes(payload.length), ...payload];
}

function channelEvent(status: number, ...data: number[]): number[] {
	return [status, ...data];
}

function scale(value: number, from: number, to: number): number {
	return clamp(Math.round((value / from) * to), 0, to);
}

function clamp(value: number, min: number, max: number): number {
	const rounded = Math.round(value);
	if (!Number.isFinite(rounded)) return min;
	return Math.min(Math.max(rounded, min), max);
}

function vlqBytes(value: number): number[] {
	const span = Math.round(value);
	if (!Number.isFinite(span) || span <= 0) return [0];
	if (span > VLQ_MAX) {
		throw new MidiExportError(`a value of ${span} does not fit a variable-length quantity (max ${VLQ_MAX})`);
	}
	const digits = [span & DATA_BYTE_MAX];
	let rest = Math.floor(span / VLQ_BASE);
	while (rest > 0) {
		digits.unshift(rest & DATA_BYTE_MAX);
		rest = Math.floor(rest / VLQ_BASE);
	}
	for (let index = 0; index < digits.length - 1; index++) digits[index] |= 0x80;
	return digits;
}

const textEncoder = new TextEncoder();

/** One track while it is written: a growable byte image plus the tick the last event sat on. */
interface TrackWriter {
	/** Appends an event with its delta from the previous one; a tick that goes back is held. */
	event(tick: number, bytes: readonly number[]): void;
	toBytes(): Uint8Array;
}

function createTrackWriter(): TrackWriter {
	const sink = createByteSink();
	let last = 0;
	return {
		event(tick, bytes) {
			const position = Math.max(last, Math.round(tick));
			sink.bytes(vlqBytes(position - last));
			sink.bytes(bytes);
			last = position;
		},
		toBytes: () => sink.toBytes(),
	};
}

/** Growable big-endian byte image: the file's byte order, which no other writer here shares. */
interface ByteSink {
	u8(value: number): void;
	u16(value: number): void;
	u32(value: number): void;
	bytes(data: ArrayLike<number>): void;
	toBytes(): Uint8Array;
}

function createByteSink(): ByteSink {
	let buffer = new Uint8Array(INITIAL_CAPACITY);
	let view = new DataView(buffer.buffer);
	let position = 0;

	function reserve(length: number): void {
		if (position + length <= buffer.byteLength) return;
		let capacity = buffer.byteLength * 2;
		while (capacity < position + length) capacity *= 2;
		const grown = new Uint8Array(capacity);
		grown.set(buffer.subarray(0, position));
		buffer = grown;
		view = new DataView(grown.buffer);
	}

	function u8(value: number): void {
		reserve(1);
		buffer[position++] = value;
	}

	function u16(value: number): void {
		reserve(2);
		view.setUint16(position, value);
		position += 2;
	}

	function u32(value: number): void {
		reserve(4);
		view.setUint32(position, value);
		position += 4;
	}

	function bytes(data: ArrayLike<number>): void {
		reserve(data.length);
		buffer.set(data instanceof Uint8Array ? data : Array.from(data), position);
		position += data.length;
	}

	return { u8, u16, u32, bytes, toBytes: () => buffer.slice(0, position) };
}
