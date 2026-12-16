/**
 * Standard MIDI File reading, formats 0 and 1.
 *
 * The reader turns a byte image into tracks of paired note events and the metadata a song is rebuilt
 * from: tempo, time signature, track names, and the program each channel settled on. Durations are
 * kept here because the file has them; what to do with them is the importer's decision.
 *
 * Every read is bounds-checked, so a damaged file raises `MidiFileError` rather than returning half
 * a track, and no loop can advance without consuming a byte. Values the format leaves open degrade
 * quietly instead: a note-off without a note-on is dropped, a re-attack closes the note it
 * interrupts, and a note still sounding at the end of its track ends with the track.
 */

/** Raised for a file whose layout cannot be read: truncation, bad markers, impossible events. */
export class MidiFileError extends Error {
	constructor(detail: string) {
		super(`smf: ${detail}`);
		this.name = 'MidiFileError';
	}
}

/** One sounding note, already paired with its note-off. */
export interface MidiNote {
	/** Channel the note was played on, `0`–`15`. */
	channel: number;
	/** MIDI key number, `0`–`127`. */
	note: number;
	/** Attack velocity, `1`–`127`. */
	velocity: number;
	/** Absolute position from the start of the file, in the file's own ticks. */
	tick: number;
	/** Length in the file's ticks, at least `1`. */
	duration: number;
}

export interface MidiTrack {
	/** Track name meta event, empty when the file names no track. */
	name: string;
	/** Notes in (tick, key) order. */
	notes: MidiNote[];
	/** Program in force per channel, `-1` where the track never changed it. */
	programs: number[];
	/** First CC10 pan value per channel, `-1` where the track sent none. */
	pans: number[];
}

/** A tempo meta event, in microseconds per quarter note. */
export interface MidiTempo {
	tick: number;
	microsecondsPerQuarter: number;
}

/** A time signature meta event; `denominator` is the note value that gets the beat. */
export interface MidiTimeSignature {
	tick: number;
	numerator: number;
	denominator: number;
}

export interface MidiFile {
	/** 0 for a single sequence, 1 for tracks played together. */
	format: number;
	ticksPerQuarter: number;
	tracks: MidiTrack[];
	/** Tempo changes in the order the file plays them: smallest tick first, ties in file order. */
	tempos: MidiTempo[];
	/** The time signature in force from the start, or 4/4 when the file declares none. */
	timeSignature: MidiTimeSignature;
}

const HEADER_ID = 0x4d546864;
const TRACK_ID = 0x4d54726b;
const CHUNK_HEADER_BYTES = 8;
const HEADER_BYTES = 6;
const SUPPORTED_FORMAT = 1;
const MIDI_KEY_COUNT = 128;
const CHANNEL_COUNT = 16;
const STATUS_BYTE_MIN = 0x80;
const DATA_BYTE_MAX = 0x7f;
const VLQ_BASE = 0x80;
const META_STATUS = 0xff;
const SYSEX_STATUS = 0xf0;
const SYSEX_ESCAPE_STATUS = 0xf7;
const META_TRACK_NAME = 0x03;
const META_END_OF_TRACK = 0x2f;
const CONTROLLER_PAN = 10;
const META_TEMPO = 0x51;
const META_TIME_SIGNATURE = 0x58;
const TEMPO_META_BYTES = 3;
const TIME_SIGNATURE_META_BYTES = 4;
const SMPTE_DIVISION_FLAG = 0x8000;
const VLQ_MAX_BYTES = 4;
const DEFAULT_TIME_SIGNATURE: MidiTimeSignature = { tick: 0, numerator: 4, denominator: 4 };

export function readMidiFile(bytes: Uint8Array): MidiFile {
	const cursor = createCursor(bytes);
	const header = readHeader(cursor);
	const collected: Collected = { tempos: [], signatures: [] };
	const tracks: MidiTrack[] = [];
	while (cursor.remaining() >= CHUNK_HEADER_BYTES) {
		const id = cursor.u32();
		const length = cursor.u32();
		const end = cursor.position() + length;
		if (end > bytes.byteLength) throw new MidiFileError('a chunk declares more bytes than the file holds');
		if (id === TRACK_ID) tracks.push(readTrack(cursor, end, collected));
		cursor.skip(end - cursor.position());
	}
	return {
		format: header.format,
		ticksPerQuarter: header.ticksPerQuarter,
		tracks,
		tempos: orderedByTick(collected.tempos),
		timeSignature: orderedByTick(collected.signatures)[0] ?? DEFAULT_TIME_SIGNATURE,
	};
}

/**
 * The metadata of a whole file, in the order it is read back.
 *
 * Tempo and time signature are reported by tick, not by the track that declares them, because a
 * format 1 file may put its conductor track anywhere: the opening value is the one at the smallest
 * tick. Events on one tick keep the order the file declares them in.
 */
interface Collected {
	tempos: MidiTempo[];
	signatures: MidiTimeSignature[];
}

/**
 * Events ordered as the file plays them, the earliest tick first.
 *
 * `sort` is stable, so two events on one tick keep the order their tracks declared them in.
 */
function orderedByTick<T extends { tick: number }>(events: readonly T[]): T[] {
	return [...events].sort((left, right) => left.tick - right.tick);
}

interface MidiHeader {
	format: number;
	ticksPerQuarter: number;
}

function readHeader(cursor: MidiCursor): MidiHeader {
	if (cursor.u32() !== HEADER_ID) throw new MidiFileError('the file does not open with an MThd chunk');
	const length = cursor.u32();
	if (length < HEADER_BYTES) throw new MidiFileError(`the MThd chunk is ${length} bytes, ${HEADER_BYTES} are required`);
	const format = cursor.u16();
	cursor.u16(); // track count: the chunk list is authoritative, a mismatch is not fatal
	const division = cursor.u16();
	cursor.skip(length - HEADER_BYTES);
	if (format > SUPPORTED_FORMAT) throw new MidiFileError(`format ${format} is not a format 0 or 1 file`);
	if ((division & SMPTE_DIVISION_FLAG) !== 0) throw new MidiFileError('SMPTE time division is not supported');
	if (division === 0) throw new MidiFileError('the header declares zero ticks per quarter note');
	return { format, ticksPerQuarter: division };
}

/** One track while it is read: the pairing state its events update. */
interface TrackState {
	tick: number;
	/** Channel status in force for running status, `0` when the next event needs its own. */
	status: number;
	name: string;
	notes: MidiNote[];
	programs: number[];
	pans: number[];
	sounding: Map<number, SoundingNote>;
	collected: Collected;
	ended: boolean;
}

/** A note whose note-off has not arrived yet. */
interface SoundingNote {
	tick: number;
	velocity: number;
}

function readTrack(cursor: MidiCursor, end: number, collected: Collected): MidiTrack {
	const state = createTrackState(collected);
	while (!state.ended && cursor.position() < end) {
		state.tick += cursor.vlq();
		readEvent(cursor, cursor.u8(), state);
		if (cursor.position() > end) throw new MidiFileError('a track chunk ends inside an event');
	}
	cursor.skip(end - cursor.position());
	flushSounding(state);
	state.notes.sort((left, right) => left.tick - right.tick || left.note - right.note || left.channel - right.channel);
	return { name: state.name, notes: state.notes, programs: state.programs, pans: state.pans };
}

function createTrackState(collected: Collected): TrackState {
	return {
		tick: 0,
		status: 0,
		name: '',
		notes: [],
		programs: new Array<number>(CHANNEL_COUNT).fill(-1),
		pans: new Array<number>(CHANNEL_COUNT).fill(-1),
		sounding: new Map(),
		collected,
		ended: false,
	};
}

function readEvent(cursor: MidiCursor, head: number, state: TrackState): void {
	if (head >= SYSEX_STATUS) {
		readExtendedEvent(cursor, head, state);
		return;
	}
	if (head >= STATUS_BYTE_MIN) state.status = head;
	else if (state.status === 0) throw new MidiFileError(`tick ${state.tick}: a data byte appears before any status byte`);
	let pending: number | null = head >= STATUS_BYTE_MIN ? null : head;
	const next = (): number => {
		if (pending === null) return cursor.u8();
		const value = pending;
		pending = null;
		return value;
	};
	readChannelEvent(state, state.status & 0xf0, state.status & 0x0f, next);
}

function readChannelEvent(
	state: TrackState,
	kind: number,
	channel: number,
	next: () => number,
): void {
	switch (kind) {
		case 0x80: {
			const note = next();
			next();
			endNote(state, channel, note);
			return;
		}
		case 0x90: {
			const note = next();
			const velocity = next();
			if (velocity === 0) endNote(state, channel, note);
			else startNote(state, channel, note, velocity);
			return;
		}
		case 0xa0:
		case 0xe0:
			next();
			next();
			return;
		case 0xb0: {
			const controller = next();
			const value = next();
			if (controller === CONTROLLER_PAN && state.pans[channel] < 0) {
				state.pans[channel] = Math.min(value, DATA_BYTE_MAX);
			}
			return;
		}
		case 0xc0:
			setProgram(state, channel, next());
			return;
		case 0xd0:
			next();
			return;
		default:
			throw new MidiFileError(`tick ${state.tick}: status 0x${kind.toString(16)} cannot start a channel event`);
	}
}

function readExtendedEvent(cursor: MidiCursor, head: number, state: TrackState): void {
	state.status = 0;
	if (head === META_STATUS) {
		readMetaEvent(cursor, state);
		return;
	}
	if (head !== SYSEX_STATUS && head !== SYSEX_ESCAPE_STATUS) {
		throw new MidiFileError(`tick ${state.tick}: system status 0x${head.toString(16)} is not a file event`);
	}
	cursor.skip(cursor.vlq());
}

function readMetaEvent(cursor: MidiCursor, state: TrackState): void {
	const type = cursor.u8();
	const data = cursor.bytes(cursor.vlq());
	if (type === META_END_OF_TRACK) state.ended = true;
	if (type === META_TRACK_NAME && state.name === '') state.name = decodeText(data);
	if (type === META_TEMPO && data.length >= TEMPO_META_BYTES) {
		const microseconds = (data[0] << 16) | (data[1] << 8) | data[2];
		if (microseconds > 0) state.collected.tempos.push({ tick: state.tick, microsecondsPerQuarter: microseconds });
	}
	if (type === META_TIME_SIGNATURE && data.length >= TIME_SIGNATURE_META_BYTES) {
		state.collected.signatures.push({
			tick: state.tick,
			numerator: Math.max(1, data[0]),
			denominator: 2 ** data[1],
		});
	}
}

function startNote(state: TrackState, channel: number, note: number, velocity: number): void {
	endNote(state, channel, note);
	state.sounding.set(slotOf(channel, note), { tick: state.tick, velocity });
}

function endNote(state: TrackState, channel: number, note: number): void {
	const slot = slotOf(channel, note);
	const start = state.sounding.get(slot);
	if (!start) return;
	state.sounding.delete(slot);
	state.notes.push({
		channel,
		note,
		velocity: start.velocity,
		tick: start.tick,
		duration: Math.max(1, state.tick - start.tick),
	});
}

/** A note the file never closes still played, so it is closed at the tick its track ended on. */
function flushSounding(state: TrackState): void {
	for (const slot of state.sounding.keys()) {
		endNote(state, Math.floor(slot / MIDI_KEY_COUNT), slot % MIDI_KEY_COUNT);
	}
}

function setProgram(state: TrackState, channel: number, program: number): void {
	if (state.programs[channel] >= 0) return;
	// A malformed byte above the data range cannot name a patch, and a program is only read once.
	state.programs[channel] = Math.min(program, DATA_BYTE_MAX);
}

function slotOf(channel: number, note: number): number {
	return channel * MIDI_KEY_COUNT + note;
}

/** Shared cursor type the reader's helpers read through. */
interface MidiCursor {
	position(): number;
	remaining(): number;
	u8(): number;
	u16(): number;
	u32(): number;
	vlq(): number;
	skip(length: number): void;
	bytes(length: number): Uint8Array;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const legacyText = new TextDecoder('windows-1252');

/** Files written before UTF-8 was common filled the same slot with single-byte text. */
function decodeText(data: Uint8Array): string {
	let text: string;
	try {
		text = utf8.decode(data);
	} catch {
		text = legacyText.decode(data);
	}
	return text.replace(/\0+$/, '').trim();
}

function createCursor(bytes: Uint8Array): MidiCursor {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let offset = 0;

	function need(length: number): void {
		if (offset + length > bytes.byteLength) throw new MidiFileError('the bytes end inside a structure');
	}

	function u8(): number {
		need(1);
		return bytes[offset++];
	}

	function vlq(): number {
		let value = 0;
		for (let read = 0; read < VLQ_MAX_BYTES; read++) {
			const byte = u8();
			value = value * VLQ_BASE + (byte & DATA_BYTE_MAX);
			if (byte < VLQ_BASE) return value;
		}
		throw new MidiFileError('a variable-length quantity runs past four bytes');
	}

	function u16(): number {
		need(2);
		const value = view.getUint16(offset);
		offset += 2;
		return value;
	}

	function u32(): number {
		need(4);
		const value = view.getUint32(offset);
		offset += 4;
		return value;
	}

	function skip(length: number): void {
		need(length);
		offset += length;
	}

	function take(length: number): Uint8Array {
		need(length);
		const slice = bytes.subarray(offset, offset + length);
		offset += length;
		return slice;
	}

	return { position: () => offset, remaining: () => bytes.byteLength - offset, u8, u16, u32, vlq, skip, bytes: take };
}
