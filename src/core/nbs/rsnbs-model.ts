/**
 * model: the values an `.nbs` song is made of, and the hooks that transform them.
 *
 * A version, a key, a volume, a panning, a position; a note grid keyed by tick and layer; a song
 * with its header, layers and custom instruments. The transformer chain that folds older formats
 * into this vocabulary lives here too, because it works on values and never on bytes.
 *
 * Every size, default and combination rule lives in this module; the wire's widths and offsets
 * live in `rsnbs-codec.ts` and never leak into a value a caller can see.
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
