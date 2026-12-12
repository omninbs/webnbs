/**
 * rsnbs: the OpenNBS `.nbs` format, as one self-contained library.
 *
 * A hand port of the `rsnbs` crate, 0.1.12 (MIT OR Apache-2.0), keeping its shape: one vocabulary of
 * values (a version, a key, a volume, a panning, a position), one collection for notes keyed by tick
 * and layer, one song model, and a codec that reads and writes the format's own layout. The whole
 * surface is exported here, so a caller can build, transform and play a song without importing
 * anything else.
 *
 * The writer emits the header's format version, `VERSION_LATEST` (6) when it is unset — the newest
 * version, and the one every instrument can be addressed in. The reader accepts 0 to 6 and reports
 * each value it had to change through `onWarning`; only a header that ends early and a tick past
 * the caller's ceiling are fatal. Both directions run a transformer chain, as the crate does:
 * `instrumentTranslation()` folds preset instruments an older format carried as custom slots back
 * into vanilla ones and restores them on write, `headerStatistics()` derives the header on write.
 *
 * Two behaviours are the editor's rather than the crate's: text is UTF-8 with Windows-1252 as the
 * fallback, so a name in a non-Latin script round-trips, and a tick jump longer than a `u16` is
 * crossed with empty chords instead of being silently shortened.
 *
 * MIT License
 *
 * Copyright (c) 2024-2026 kemiamu & John-Bush14
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
 * associated documentation files (the "Software"), to deal in the Software without restriction,
 * including without limitation the rights to use, copy, modify, merge, publish, distribute,
 * sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or
 * substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
 * BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
 * NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
 * DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

// types
//
// ++++++++++++============++++++++++++============++++++++++++============

/** A layer index: the format's second note coordinate. */
export type Index = number;

/** A tick: the format's time coordinate. */
export type Tick = number;

/** The newest format version, and the one a song starts at. */
export const VERSION_LATEST = 6;

/** Custom instrument slots are addressed after this many vanilla instruments. */
export const CUSTOM_INSTRUMENT_BASE = 20;

/** Slots a `u8` instrument byte can still address past the vanilla table. */
export const MAX_CUSTOM_INSTRUMENTS = 0x100 - CUSTOM_INSTRUMENT_BASE;

/** Full linear amplitude gain. */
export const VOLUME_FULL = 100;

/** Centred panning; the wire stores it as `100`, the model as `0`. */
export const PANNING_CENTER = 0;

/** Hard left, and the mirror of hard right. */
export const PANNING_LIMIT = 100;

/** The key whose note block plays its sample untouched. */
export const KEY_FS3 = 33;

export type NbsErrorCode = 'invalid-version' | 'invalid-panning' | 'invalid-volume' | 'format';

/** Raised for a value the library will not accept, with a code a caller can branch on. */
export class NbsError extends Error {
	readonly code: NbsErrorCode;

	constructor(code: NbsErrorCode, detail: string) {
		super(detail);
		this.name = 'NbsError';
		this.code = code;
	}
}

/** Vanilla instruments a format version can carry without declaring them. */
export function vanillaInstruments(version: number): number {
	if (version === 0) return 10;
	return version <= 5 ? 16 : 20;
}

/** A format version from 0 to the newest; anything newer is refused rather than misread. */
export function versionOf(raw: number): number {
	if (!Number.isInteger(raw) || raw < 0 || raw > VERSION_LATEST) {
		throw new NbsError('invalid-version', `invalid or unsupported version: ${raw}`);
	}
	return raw;
}

/** A linear gain in `0`–`100`; `100` is unity, `50` half amplitude. */
export function volumeOf(raw: number): number {
	if (!Number.isInteger(raw) || raw < 0 || raw > VOLUME_FULL) {
		throw new NbsError('invalid-volume', `invalid velocity value: ${raw} (must be 0-100)`);
	}
	return raw;
}

/**
 * Combines a note's gain with its layer's, as NBS playback does.
 *
 * Both operands are linear amplitudes, so the result is their product over `100` — the same as
 * adding their dB values, not averaging or adding percentages.
 */
export function combineVolumes(note: number, layer: number): number {
	return Math.trunc((note * layer) / VOLUME_FULL);
}

/** A stereo position in `-100`–`100`; `0` is centre. */
export function panningOf(raw: number): number {
	if (!Number.isInteger(raw) || raw < -PANNING_LIMIT || raw > PANNING_LIMIT) {
		throw new NbsError('invalid-panning', `invalid panning value: ${raw} (must be -100 to 100)`);
	}
	return raw;
}

/** Combines a note's position with its layer's; a centred layer leaves the note where it is. */
export function combinePanning(note: number, layer: number): number {
	return layer === 0 ? note : Math.floor((note + layer) / 2);
}

/** One slot of the note grid: a tick and the layer index that owns it. */
export interface Position {
	tick: Tick;
	layer: Index;
}

export function positionOf(tick: Tick, layer: Index): Position {
	return { tick, layer };
}

// model
//
// ++++++++++++============++++++++++++============++++++++++++============

/** Song metadata from the file header, including the fields an editor may treat as opaque. */
export interface Header {
	/** Format version the file was read from or will be written as. */
	version: number;
	/** Vanilla instruments the header declares; custom slots follow them on the wire. */
	defaultInstruments: number;
	/** Song length in ticks as stored; the writer raises it to cover the last note. */
	songLength: number;
	/** Layers the file declares. */
	songLayers: number;
	songName: string;
	songAuthor: string;
	originalAuthor: string;
	description: string;
	/** Ticks per second, stored with two decimal places. */
	tempo: number;
	autoSave: boolean;
	autoSaveDuration: number;
	timeSignature: number;
	minutesSpent: number;
	leftClicks: number;
	rightClicks: number;
	blocksAdded: number;
	blocksRemoved: number;
	songOrigin: string;
	isLoop: boolean;
	/** Repeats before playback stops, `0` for forever. */
	maxLoopCount: number;
	/** Tick playback jumps back to. */
	loopStart: number;
}

/** One layer row: a name, whether playback skips it, and its gain and position. */
export interface Layer {
	name: string;
	disabled: boolean;
	/** Linear amplitude gain, `0`–`100`. */
	volume: number;
	/** `-100` is hard left, `0` centre, `100` hard right. */
	panning: number;
}

/** One custom instrument slot, addressed as `CUSTOM_INSTRUMENT_BASE + index`. */
export interface CustomInstrument {
	name: string;
	/** Sound file name the song referenced. */
	file: string;
	/** Key the sample is tuned to. */
	pitch: number;
	/** Whether the piano presses the matching key while the note plays. */
	pressKey: boolean;
}

/** One note, as the file carries it: an instrument and key plus their modulation. */
export interface Note {
	/** Vanilla index below `CUSTOM_INSTRUMENT_BASE`, otherwise `CUSTOM_INSTRUMENT_BASE + slot`. */
	instrument: number;
	/** Pitch key; `KEY_FS3` is the untransposed sample. */
	key: number;
	/** Linear amplitude gain, `0`–`100`. */
	velocity: number;
	/** `-100` hard left, `0` centre, `100` hard right. */
	panning: number;
	/** Detune in cents relative to `key`. */
	pitch: number;
}

/** A complete song: header, note grid, layers and the custom instrument table. */
export interface Song {
	header: Header;
	notes: Notes;
	layers: Layer[];
	customInstruments: CustomInstrument[];
}

// note
//
// ++++++++++++============++++++++++++============++++++++++++============

/** One vanilla instrument: the name and sound file OpenNBS stores for it. */
export interface InstrumentDefinition {
	name: string;
	file: string;
}

/** The twenty vanilla instruments, in wire order; the four trumpets are format 6. */
export const VANILLA_INSTRUMENTS: readonly InstrumentDefinition[] = [
	{ name: 'Harp', file: 'harp.ogg' },
	{ name: 'Double Bass', file: 'dbass.ogg' },
	{ name: 'Bass Drum', file: 'bdrum.ogg' },
	{ name: 'Snare Drum', file: 'sdrum.ogg' },
	{ name: 'Click', file: 'click.ogg' },
	{ name: 'Guitar', file: 'guitar.ogg' },
	{ name: 'Flute', file: 'flute.ogg' },
	{ name: 'Bell', file: 'bell.ogg' },
	{ name: 'Chime', file: 'icechime.ogg' },
	{ name: 'Xylophone', file: 'xylobone.ogg' },
	{ name: 'Iron Xylophone', file: 'iron_xylophone.ogg' },
	{ name: 'Cow Bell', file: 'cow_bell.ogg' },
	{ name: 'Didgeridoo', file: 'didgeridoo.ogg' },
	{ name: 'Bit', file: 'bit.ogg' },
	{ name: 'Banjo', file: 'banjo.ogg' },
	{ name: 'Pling', file: 'pling.ogg' },
	{ name: 'Trumpet', file: 'trumpet.ogg' },
	{ name: 'Exposed Trumpet', file: 'trumpet_exposed.ogg' },
	{ name: 'Weathered Trumpet', file: 'trumpet_weathered.ogg' },
	{ name: 'Oxidized Trumpet', file: 'trumpet_oxidized.ogg' },
];

/** The name and sound file of a vanilla instrument, if the id names one. */
export function instrumentDefinition(instrument: number): InstrumentDefinition | undefined {
	return instrument >= 0 && instrument < VANILLA_INSTRUMENTS.length ? VANILLA_INSTRUMENTS[instrument] : undefined;
}

/** The Minecraft note (0–24, F#3–F#5) a key stands for, or `undefined` outside that window. */
export function minecraftNoteOf(key: number): number | undefined {
	const note = key - KEY_FS3;
	return note >= 0 && note <= 24 ? note : undefined;
}

/** The key a Minecraft note (0–24) stands for, or `undefined` outside that window. */
export function keyFromMinecraftNote(note: number): number | undefined {
	if (!Number.isInteger(note) || note < 0 || note > 24) return undefined;
	return KEY_FS3 + note;
}

const NOTE_NAMES = ['F#', 'G', 'G#', 'A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F'] as const;

/** The musical name of a key, such as `F#4`. */
export function keyName(key: number): string {
	const degree = (((key - KEY_FS3) % 12) + 12) % 12;
	const octave = 4 + Math.floor((key - 39) / 12); // C4 is key 39, so octaves turn over there
	return `${NOTE_NAMES[degree]}${octave}`;
}

/** The name and Minecraft click count of a key, such as `F#4 (12 clicks)`. */
export function describeKey(key: number): string {
	const clicks = minecraftNoteOf(key);
	return `${keyName(key)} (${clicks === undefined ? 'invalid' : `${String(clicks).padStart(2, '0')} clicks`})`;
}

/** A note with the model's defaults: harp, F#3, full volume, centred, no detune. */
export function createNote(init: Partial<Note> = {}): Note {
	return { instrument: 0, key: KEY_FS3, velocity: VOLUME_FULL, panning: PANNING_CENTER, pitch: 0, ...init };
}

/**
 * Resolves a note against the layer it sits on, giving the note as it actually sounds.
 *
 * The result is lossy, because it has to fit back into a plain note: the layer's gain and position
 * are folded in and cannot be recovered from it.
 */
export function applyLayer(note: Note, layer: Layer): Note {
	return {
		instrument: note.instrument,
		key: note.key,
		velocity: combineVolumes(note.velocity, layer.volume),
		panning: combinePanning(note.panning, layer.panning),
		pitch: note.pitch,
	};
}

/**
 * The note grid, one note per `(tick, layer)` slot, iterated in wire order.
 *
 * The format addresses a note by the tick and layer it sits on and has no room for a second note
 * on one slot, so inserting into an occupied slot replaces its note. Iteration ascends by tick and
 * then by layer, which is the order the writer emits.
 */
export class Notes {
	private readonly rows = new Map<Tick, Map<Index, Note>>();

	get size(): number {
		let total = 0;
		for (const row of this.rows.values()) total += row.size;
		return total;
	}

	has(tick: Tick, layer: Index): boolean {
		return this.rows.get(tick)?.has(layer) ?? false;
	}

	get(tick: Tick, layer: Index): Note | undefined {
		return this.rows.get(tick)?.get(layer);
	}

	insert(tick: Tick, layer: Index, note: Note): void {
		let row = this.rows.get(tick);
		if (!row) this.rows.set(tick, (row = new Map()));
		row.set(layer, note);
	}

	delete(tick: Tick, layer: Index): boolean {
		const row = this.rows.get(tick);
		if (!row?.delete(layer)) return false;
		if (row.size === 0) this.rows.delete(tick);
		return true;
	}

	/** Every occupied slot, in ascending tick and layer order. */
	*entries(): IterableIterator<[Position, Note]> {
		const ticks = [...this.rows.keys()].sort((left, right) => left - right);
		for (const tick of ticks) {
			const row = this.rows.get(tick)!;
			const layers = [...row.keys()].sort((left, right) => left - right);
			for (const layer of layers) yield [{ tick, layer }, row.get(layer)!];
		}
	}

	/** Every occupied slot position, in wire order. */
	keys(): Position[] {
		return [...this.entries()].map(([position]) => position);
	}

	/** Every note, in wire order. */
	values(): Note[] {
		return [...this.entries()].map(([, note]) => note);
	}

	/** The last slot in wire order, or `undefined` when the grid is empty. */
	last(): [Position, Note] | undefined {
		let found: [Position, Note] | undefined;
		for (const entry of this.entries()) found = entry;
		return found;
	}

	/** One past the last occupied tick, or `0` when the grid is empty. */
	tickCount(): Tick {
		let last = -1;
		for (const tick of this.rows.keys()) last = Math.max(last, tick);
		return last + 1;
	}

	/** One past the highest occupied layer, or `0` when the grid is empty. */
	layerCount(): Index {
		let last = -1;
		for (const row of this.rows.values()) for (const layer of row.keys()) last = Math.max(last, layer);
		return last + 1;
	}

	/** Groups notes into contiguous blocks separated by unused layers. */
	splitByLayerGaps(): Notes[] {
		const used = [...new Set(this.keys().map((position) => position.layer))].sort((left, right) => left - right);
		const starts: Index[] = [];
		let previous: Index | undefined;
		for (const layer of used) {
			if (previous === undefined || previous + 1 !== layer) starts.push(layer);
			previous = layer;
		}
		const groups = starts.map(() => new Notes());
		for (const [position, note] of this.entries()) {
			let index = 0;
			while (index + 1 < starts.length && starts[index + 1] <= position.layer) index++;
			groups[index].insert(position.tick, position.layer - starts[index], note);
		}
		return groups;
	}

	/** Splits notes into groups of `size` layers each, renumbering each group from zero. */
	splitByLayerCount(size?: number): Notes[] {
		if (!size || size < 1) return [this];
		const groups = new Map<Index, Notes>();
		for (const [position, note] of this.entries()) {
			const group = Math.floor(position.layer / size);
			let notes = groups.get(group);
			if (!notes) groups.set(group, (notes = new Notes()));
			notes.insert(position.tick, position.layer % size, note);
		}
		return [...groups.keys()].sort((left, right) => left - right).map((group) => groups.get(group)!);
	}
}

/**
 * Rescales ticks from an arbitrary tempo to a target tick rate.
 *
 * The factor is approximated to a whole ratio so ticks stay integral; scaling down may collapse
 * several ticks onto one, which is why the result is a plain stream the caller can resolve (see
 * {@link packLayers}) instead of a grid that would overwrite.
 */
export function* rescaleToTickRate(
	source: Iterable<[Position, Note]>,
	tempo: number,
	targetRate: number,
): Generator<[Position, Note]> {
	const scale = tempo > 0 && tempo < 30 ? targetRate / tempo : targetRate / 20;
	const [numerator, denominator] = scale >= 1 ? [Math.round(scale), 1] : [1, Math.round(1 / scale)];
	for (const [position, note] of source) {
		yield [{ tick: Math.floor((position.tick * numerator) / denominator), layer: position.layer }, note];
	}
}

/** Rescales ticks to the game's 20 ticks per second. */
export function rescaleToGameTick(source: Iterable<[Position, Note]>, tempo: number): Generator<[Position, Note]> {
	return rescaleToTickRate(source, tempo, 20);
}

/** Rescales ticks to the redstone clock's 10 ticks per second. */
export function rescaleToRedstoneTick(source: Iterable<[Position, Note]>, tempo: number): Generator<[Position, Note]> {
	return rescaleToTickRate(source, tempo, 10);
}

/** Assigns successive layers to same-tick notes, so a collapsed rescaled stream loses nothing. */
export function* packLayers(source: Iterable<[Position, Note]>): Generator<[Position, Note]> {
	const layers = new Map<Tick, Index>();
	for (const [position, note] of source) {
		const layer = layers.get(position.tick) ?? 0;
		layers.set(position.tick, layer + 1);
		yield [{ tick: position.tick, layer }, note];
	}
}

/** Resolves every note against its layer, dropping the notes on disabled layers. */
export function* applyLayers(source: Iterable<[Position, Note]>, layers: Layer[]): Generator<[Position, Note]> {
	for (const [position, note] of source) {
		const layer = layers[position.layer];
		if (layer?.disabled) continue;
		yield [position, layer ? applyLayer(note, layer) : note];
	}
}

/** Stacks several grids vertically in order, so their layers never collide. */
export function* concatNotes(groups: Iterable<Notes>): Generator<[Position, Note]> {
	let offset = 0;
	for (const group of groups) {
		for (const [position, note] of group.entries()) {
			yield [{ tick: position.tick, layer: position.layer + offset }, note];
		}
		const layers = group.layerCount();
		offset += layers === 0 ? 0 : layers + 1;
	}
}

// song
//
// ++++++++++++============++++++++++++============++++++++++++============

/** A header with the format's defaults: version 6, tempo 10, four beats per bar. */
export function createHeader(): Header {
	return {
		version: VERSION_LATEST,
		defaultInstruments: vanillaInstruments(VERSION_LATEST),
		songLength: 0,
		songLayers: 0,
		songName: '',
		songAuthor: '',
		originalAuthor: '',
		description: '',
		tempo: 10,
		autoSave: false,
		autoSaveDuration: 10,
		timeSignature: 4,
		minutesSpent: 0,
		leftClicks: 0,
		rightClicks: 0,
		blocksAdded: 0,
		blocksRemoved: 0,
		songOrigin: '',
		isLoop: false,
		maxLoopCount: 0,
		loopStart: 0,
	};
}

/** A neutral layer: unnamed, enabled, full volume, centred. */
export function createLayer(): Layer {
	return { name: '', disabled: false, volume: VOLUME_FULL, panning: PANNING_CENTER };
}

/** A neutral custom instrument: unnamed, tuned to F#4, pressing the matching key. */
export function createCustomInstrument(): CustomInstrument {
	return { name: '', file: '', pitch: 45, pressKey: true };
}

/** A song with no notes and no layers, starting at the newest format version. */
export function createSong(): Song {
	return { header: createHeader(), notes: new Notes(), layers: [], customInstruments: [] };
}

/** The song's tick count: one past its last note, or `0` when it has none. */
export function songLength(song: Song): Tick {
	return song.notes.tickCount();
}

/** Every note resolved against its layer, which is how the song actually sounds. */
export function resolvedNotes(song: Song): [Position, Note][] {
	return [...applyLayers(song.notes.entries(), song.layers)];
}

// transformers
//
// ++++++++++++============++++++++++++============++++++++++++============

/** Per-level hooks: a read calls the `decode` half, a write the `encode` half. */
export interface Transformer {
	decodeHeader?(header: Header): Header;
	encodeHeader?(header: Header): Header;
	decodeSong?(song: Song): Song;
	encodeSong?(song: Song): Song;
	decodeNote?(note: Note): Note;
	encodeNote?(note: Note): Note;
	decodeLayer?(layer: Layer): Layer;
	encodeLayer?(layer: Layer): Layer;
	decodeCustomInstruments?(instruments: CustomInstrument[]): CustomInstrument[];
	encodeCustomInstruments?(instruments: CustomInstrument[]): CustomInstrument[];
	decodeCustomInstrument?(instrument: CustomInstrument): CustomInstrument;
	encodeCustomInstrument?(instrument: CustomInstrument): CustomInstrument;
	decodeInstrument?(instrument: number): number;
	encodeInstrument?(instrument: number): number;
}

/**
 * An ordered chain of transformers, applied one after another at every level.
 *
 * Each level passes its result to the next hook, so a hook sees what the hooks before it produced;
 * a hook that leaves a method out is an identity step there.
 */
export class Hooks {
	private readonly chain: Transformer[];

	constructor(chain: Transformer[] = []) {
		this.chain = chain;
	}

	decodeHeader(value: Header): Header {
		return fold(this.chain, (hook) => hook.decodeHeader, value);
	}

	decodeSong(value: Song): Song {
		return fold(this.chain, (hook) => hook.decodeSong, value);
	}

	decodeNote(value: Note): Note {
		return fold(this.chain, (hook) => hook.decodeNote, value);
	}

	decodeLayer(value: Layer): Layer {
		return fold(this.chain, (hook) => hook.decodeLayer, value);
	}

	decodeInstrument(value: number): number {
		return fold(this.chain, (hook) => hook.decodeInstrument, value);
	}

	decodeCustomInstrument(value: CustomInstrument): CustomInstrument {
		return fold(this.chain, (hook) => hook.decodeCustomInstrument, value);
	}

	decodeCustomInstruments(value: CustomInstrument[]): CustomInstrument[] {
		return fold(this.chain, (hook) => hook.decodeCustomInstruments, value);
	}

	encodeHeader(value: Header): Header {
		return fold(this.chain, (hook) => hook.encodeHeader, value);
	}

	encodeSong(value: Song): Song {
		return fold(this.chain, (hook) => hook.encodeSong, value);
	}

	encodeNote(value: Note): Note {
		return fold(this.chain, (hook) => hook.encodeNote, value);
	}

	encodeLayer(value: Layer): Layer {
		return fold(this.chain, (hook) => hook.encodeLayer, value);
	}

	encodeInstrument(value: number): number {
		return fold(this.chain, (hook) => hook.encodeInstrument, value);
	}

	encodeCustomInstrument(value: CustomInstrument): CustomInstrument {
		return fold(this.chain, (hook) => hook.encodeCustomInstrument, value);
	}

	encodeCustomInstruments(value: CustomInstrument[]): CustomInstrument[] {
		return fold(this.chain, (hook) => hook.encodeCustomInstruments, value);
	}
}

/** The chain the crate installs on both directions. */
export function defaultTransformers(): Transformer[] {
	return [instrumentTranslation(), headerStatistics()];
}

/**
 * Folds the preset instruments an older format carried as custom slots into vanilla ones, and puts
 * them back as custom slots when writing below the version that has them natively.
 */
export function instrumentTranslation(): Transformer {
	let version = VERSION_LATEST;
	let used: number[] = [];
	let reuse: [number, number][] = [];
	let customCount = 0;

	const slotFor = (instrument: number): number => {
		for (const [entry, slot] of reuse) if (entry === instrument) return slot;
		const rank = used.indexOf(instrument);
		if (rank >= 0) return customCount + rank;
		used.push(instrument);
		return customCount + used.length - 1;
	};

	return {
		decodeHeader(header) {
			version = header.version;
			return header;
		},
		decodeSong(song) {
			return foldPresets(song, version);
		},
		encodeSong(song) {
			version = song.header.version;
			customCount = song.customInstruments.length;
			used = [];
			reuse = [];
			const firstCustom = vanillaInstruments(version);
			song.customInstruments.forEach((custom, slot) => {
				const vanilla = builtinAfter(firstCustom, custom);
				if (vanilla !== undefined) reuse.push([vanilla, slot]);
			});
			return song;
		},
		encodeInstrument(instrument) {
			const firstCustom = vanillaInstruments(version);
			if (instrument >= CUSTOM_INSTRUMENT_BASE || instrument < firstCustom) return instrument;
			return CUSTOM_INSTRUMENT_BASE + slotFor(instrument);
		},
		encodeCustomInstruments(instruments) {
			if (used.length === 0) return instruments;
			return instruments.concat(used.map(presetInstrument));
		},
	};
}

/** Derives the header statistics on write; a declared length longer than the notes survives. */
export function headerStatistics(): Transformer {
	let songLength = 0;
	let songLayers = 0;
	let version = VERSION_LATEST;
	return {
		encodeSong(song) {
			songLength = Math.max(song.header.songLength, song.notes.tickCount());
			songLayers = song.layers.length;
			version = song.header.version;
			return song;
		},
		encodeHeader(header) {
			return { ...header, songLength, songLayers, defaultInstruments: vanillaInstruments(version) };
		},
	};
}

function fold<Value>(
	chain: Transformer[],
	pick: (hook: Transformer) => ((value: Value) => Value) | undefined,
	value: Value,
): Value {
	let current = value;
	for (const hook of chain) {
		const method = pick(hook);
		if (method) current = method(current);
	}
	return current;
}

/** The vanilla instrument a custom entry stands in for, if it is one an older format lacks. */
function builtinAfter(firstCustom: number, custom: CustomInstrument): number | undefined {
	for (let index = firstCustom; index < VANILLA_INSTRUMENTS.length; index++) {
		const definition = VANILLA_INSTRUMENTS[index];
		if (definition.name === custom.name && definition.file === custom.file) return index;
	}
	return undefined;
}

function presetInstrument(instrument: number): CustomInstrument {
	const definition = VANILLA_INSTRUMENTS[instrument];
	return { name: definition.name, file: definition.file, pitch: 45, pressKey: true };
}

function foldPresets(song: Song, version: number): Song {
	const firstCustom = vanillaInstruments(version);
	const folded = new Map<number, number>();
	song.customInstruments.forEach((custom, slot) => {
		const vanilla = builtinAfter(firstCustom, custom);
		if (vanilla !== undefined) folded.set(slot, vanilla);
	});
	if (folded.size === 0) return song;
	const foldedSlots = [...folded.keys()].sort((left, right) => left - right);
	const kept = song.customInstruments.filter((_, slot) => !folded.has(slot));
	for (const [, note] of song.notes.entries()) {
		if (note.instrument < CUSTOM_INSTRUMENT_BASE) continue;
		const slot = note.instrument - CUSTOM_INSTRUMENT_BASE;
		const vanilla = folded.get(slot);
		if (vanilla !== undefined) {
			note.instrument = vanilla;
			continue;
		}
		let removed = 0;
		for (const foldedSlot of foldedSlots) {
			if (foldedSlot > slot) break;
			removed++;
		}
		note.instrument = CUSTOM_INSTRUMENT_BASE + slot - removed;
	}
	return { ...song, customInstruments: kept };
}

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
		writer.u8(clamp(encoded.panning + PAN_CENTER, 0, MAX_BYTE));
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
		if (version >= VERSION_LAYER_PAN) writer.u8(clamp(encoded.panning + PAN_CENTER, 0, MAX_BYTE));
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
const PAN_CENTER = 100;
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

/** Panning is a signed value in the model and an offset from `100` on the wire. */
function readPanning(reader: ByteReader): number {
	return clamp(reader.u8() - PAN_CENTER, -PANNING_LIMIT, PANNING_LIMIT);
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
