/**
 * MIDI to song conversion.
 *
 * A file carries more than the model can hold — sustained lengths, several voices at one tick, a
 * program per channel — so this pass decides what each of those becomes and reports the decisions:
 * one lane per simultaneous voice, one instrument per track, one tempo for the whole file.
 *
 * Ticks land on the song's own grid, one song tick per sixteenth note, and the song's tempo is read
 * off the elapsed time of the file's opening tempo, so a file this codec wrote comes back on the
 * ticks and at the speed it was written with. The result is a plain song plus the warning list, and
 * the caller decides whether to show it. An options bag lets that caller decide what the file
 * cannot: which tracks to read, the tempo and bar length, and whether tracks of one timbre merge.
 * The same bytes and options always give the same song and the same list: nothing here reads a
 * clock, a store or a random source.
 */

import { createLayer, createNote, emptySong } from '@/core/song/song';
import {
	KEY_MAX,
	KEY_MIN,
	PAN_CENTER,
	VANILLA_INSTRUMENTS,
	VELOCITY_MAX,
	type Layer,
	type Note,
	type Song,
} from '@/core/song/types';
import type { MidiFile, MidiNote, MidiTrack } from './reader';

export interface MidiImportResult {
	song: Song;
	/** One line per value the model could not hold, in the order the importer met it. */
	warnings: string[];
}

/**
 * What the caller may decide about an import, on top of what the file declares.
 *
 * Every field is optional: without options the importer reads the file the way it always has, which
 * is what `midiToSong` keeps doing. The import dialog passes what the user chose, and a value the
 * model cannot hold is clamped and reported like every other approximation rather than rejected.
 */
export interface MidiImportOptions {
	/** Track indices to read, in file order; every track when omitted. */
	tracks?: readonly number[];
	/** Ticks per second for the whole song, overriding the file's opening tempo. */
	tempo?: number;
	/** Beats per bar, overriding the file's opening time signature. */
	timeSignature?: number;
	/** Match General MIDI programs to the nearest vanilla timbre; off reads every melody as the harp. */
	smartSubstitution?: boolean;
	/** Fold tracks that resolve to one instrument into a single set of lanes. */
	mergeInstruments?: boolean;
	/** Instrument a track's melodic notes become, keyed by track index, overriding its programs. */
	instruments?: Readonly<Record<number, number>>;
}

/** Song ticks one quarter note spans: a song tick is a sixteenth, so the grid is four per beat. */
const SONG_TICKS_PER_QUARTER = 4;

/** The wire range of the model's tempo, which a `.nbs` header stores as hundredths in a `uint16`. */
const TEMPO_MIN = 0.01;
const TEMPO_MAX = 655.35;

/** The drum channel of the General MIDI standard. */
export const PERCUSSION_CHANNEL = 9;

/** Index of each vanilla instrument the tables below name. */
const HARP = 0;
const DOUBLE_BASS = 1;
const BASS_DRUM = 2;
const SNARE_DRUM = 3;
const CLICK = 4;
const GUITAR = 5;
const FLUTE = 6;
const BELL = 7;
const CHIME = 8;
const IRON_XYLOPHONE = 9;
const DIDGERIDOO = 11;
const BIT = 12;
const BANJO = 13;
const PLING = 14;

/** The vanilla instruments a drum channel can become: the model has a kick, a snare and a click. */
export const PERCUSSION_INSTRUMENTS: readonly number[] = [BASS_DRUM, SNARE_DRUM, CLICK];

/** MIDI key 21 is the lowest key the NBS grid addresses, so the key axis is a fixed offset away. */
const MIDI_KEY_OFFSET = 21;

const DEFAULT_MICROSECONDS_PER_QUARTER = 500000;
const MICROSECONDS_PER_SECOND = 1_000_000;
const MAX_WARNINGS = 100;
const FALLBACK_TRACK_NAME = 'MIDI';
const FALLBACK_TIME_SIGNATURE = 4;
const TIME_SIGNATURE_MAX = 32;
const DRUM_LAYER_SUFFIX = ' Drums';
const IMPORTED_SONG_NAME = 'Imported MIDI';
const MIDI_VALUE_MAX = 127;

/** Receives one line per approximation; duplicates and the tail of a long list are dropped. */
type Report = (message: string) => void;

/** Everything one import pass shares between the tracks it walks. */
interface ImportState {
	/** Song ticks per MIDI tick, from the file's own resolution. */
	scale: number;
	/** Ticks per second the whole song plays at, from the file's opening tempo or the caller's. */
	tempo: number;
	layers: Layer[];
	notes: Note[];
	report: Report;
	clampedKeys: number;
	mergedNotes: number;
	/** Tracks the caller asked for, so the summary counts what was read rather than the file. */
	tracksRead: number;
	/** Whether General MIDI programs are matched to a vanilla timbre. */
	smartSubstitution: boolean;
	/** Per-track instrument overrides the caller chose. */
	instruments: Readonly<Record<number, number>>;
	/** Each track's notes as they will be laid out, before any lane is placed. */
	voices: VoiceGroup[];
}

/** One track's notes that become layers together, and the instrument they sound as. */
interface VoiceGroup {
	name: string;
	notes: MidiNote[];
	/** One instrument for the whole group, or the per-note mapping a drum channel uses. */
	instrument: number | ((note: MidiNote) => number);
}

/** A MIDI note already placed on the song's grid, before it knows its layer. */
interface PlacedNote {
	source: MidiNote;
	tick: number;
}

export function importMidiFile(file: MidiFile, options: MidiImportOptions = {}): MidiImportResult {
	const warnings: string[] = [];
	const report = createReport(warnings);
	const selected = options.tracks ? new Set(options.tracks) : null;
	const state: ImportState = {
		scale: gridScale(file),
		tempo: tempoOf(file, options.tempo, report),
		layers: [],
		notes: [],
		report,
		clampedKeys: 0,
		mergedNotes: 0,
		tracksRead: 0,
		smartSubstitution: options.smartSubstitution !== false,
		instruments: options.instruments ?? {},
		voices: [],
	};
	for (const [index, track] of file.tracks.entries()) {
		if (selected && !selected.has(index)) continue;
		state.tracksRead += 1;
		collectTrack(track, index, state);
	}
	const voices = options.mergeInstruments ? mergeVoices(state.voices) : state.voices;
	for (const voice of voices) appendVoices(voice.notes, voice.name, voice.instrument, state);
	const song = assembleSong(file, state, options.timeSignature);
	state.report(summary(state));
	return { song, warnings };
}

function summary(state: ImportState): string {
	const parts = [
		`${state.tracksRead} MIDI tracks read as ${state.layers.length} layers and ${state.notes.length} notes`,
		`at ${state.tempo} ticks per second`,
	];
	if (state.clampedKeys > 0) parts.push(`${state.clampedKeys} notes folded into the 88-key range`);
	if (state.mergedNotes > 0) parts.push(`${state.mergedNotes} duplicate notes merged`);
	return parts.join(', ');
}

/** Song ticks per MIDI tick: the file's own resolution rescaled onto the sixteenth-note grid. */
function gridScale(file: MidiFile): number {
	return SONG_TICKS_PER_QUARTER / file.ticksPerQuarter;
}

/** The file's opening tempo in microseconds per quarter note, 120 bpm when it declares none. */
function openingMicroseconds(file: MidiFile, report: Report): number {
	const [opening] = file.tempos;
	if (!opening) report('the file declares no tempo; read as 120 bpm');
	if (file.tempos.length > 1) report(`${file.tempos.length} tempo changes; the whole file is read at its opening tempo`);
	return opening ? opening.microsecondsPerQuarter : DEFAULT_MICROSECONDS_PER_QUARTER;
}

/** The song tempo: the caller's choice when given, the file's opening tempo otherwise. */
function tempoOf(file: MidiFile, forced: number | undefined, report: Report): number {
	if (forced === undefined) return songTempo(openingMicroseconds(file, report), report);
	if (!Number.isFinite(forced)) {
		report(`a tempo of ${forced} ticks per second is not a number; the file's opening tempo is used`);
		return songTempo(openingMicroseconds(file, report), report);
	}
	if (forced < TEMPO_MIN || forced > TEMPO_MAX) {
		report(`a tempo of ${round(forced)} ticks per second is outside ${TEMPO_MIN}..${TEMPO_MAX}; clamped`);
	}
	return round(Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, forced)));
}

/** Ticks per second a song tick plays at: four sixteenth notes to the beat the tempo measures. */
function songTempo(microsecondsPerQuarter: number, report: Report): number {
	const perSecond = (SONG_TICKS_PER_QUARTER * MICROSECONDS_PER_SECOND) / microsecondsPerQuarter;
	const clamped = Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, perSecond));
	if (clamped !== perSecond) {
		report(`an opening tempo of ${round(perSecond)} ticks per second is outside ${TEMPO_MIN}..${TEMPO_MAX}; clamped`);
	}
	return round(clamped);
}

/** Tempo is shown and saved in hundredths, the resolution a `.nbs` header stores. */
function round(tempo: number): number {
	return Math.round(tempo * 100) / 100;
}

/** Reads one track's notes into voice groups: its melodic channels first, then its drum channel. */
function collectTrack(track: MidiTrack, index: number, state: ImportState): void {
	if (track.notes.length === 0) return;
	const name = track.name || FALLBACK_TRACK_NAME;
	const melodic = track.notes.filter((note) => note.channel !== PERCUSSION_CHANNEL);
	const drums = track.notes.filter((note) => note.channel === PERCUSSION_CHANNEL);
	if (melodic.length > 0) {
		const chosen = state.instruments[index];
		const instrument = chosen ?? melodicInstrument(melodic, track, name, state.report, state.smartSubstitution);
		state.voices.push({ name, notes: melodic, instrument });
	}
	if (drums.length > 0) {
		state.report('channel 10 drums are read as the vanilla kick, snare and click');
		const drumName = melodic.length > 0 ? `${name}${DRUM_LAYER_SUFFIX}` : name;
		state.voices.push({ name: drumName, notes: drums, instrument: percussionInstrumentOf(track) });
	}
}

/**
 * Folds voice groups that share an instrument into the first one that plays it.
 *
 * Two tracks of one timbre become lanes of the same sample instead of two layer sets, which is the
 * smallest layer list that still holds every note. A group with a per-note mapping — a drum channel
 * — has no single instrument to share, so it keeps its own voice and its own lanes.
 */
function mergeVoices(voices: readonly VoiceGroup[]): VoiceGroup[] {
	const byInstrument = new Map<number, VoiceGroup>();
	const merged: VoiceGroup[] = [];
	for (const voice of voices) {
		if (typeof voice.instrument !== 'number') {
			merged.push(voice);
			continue;
		}
		const existing = byInstrument.get(voice.instrument);
		if (existing) {
			existing.notes = [...existing.notes, ...voice.notes];
			continue;
		}
		const group: VoiceGroup = { ...voice, notes: [...voice.notes] };
		byInstrument.set(voice.instrument, group);
		merged.push(group);
	}
	return merged;
}

/**
 * Appends one group of notes as voice lanes: a note takes the first lane free at its tick, and a new
 * lane named after the track appears when every lane already sounds at that tick.
 */
function appendVoices(
	notes: MidiNote[],
	baseName: string,
	instrument: number | ((note: MidiNote) => number),
	state: ImportState,
): void {
	const instrumentOf = typeof instrument === 'number' ? () => instrument : instrument;
	const placed = notes
		.map((source) => ({ source, tick: Math.max(0, Math.round(source.tick * state.scale)) }))
		.sort((left, right) => left.tick - right.tick || right.source.note - left.source.note);
	for (const [index, lane] of placeVoices(dedupe(placed, state)).entries()) {
		state.layers.push(createLayer(laneName(baseName, index)));
		const layer = state.layers.length - 1;
		for (const note of lane) state.notes.push(noteIn(note, instrumentOf(note.source), layer, state));
	}
}

/**
 * Drops notes that would land on one slot twice, keeping the loudest.
 *
 * Two attacks of the same key at the same tick are one hit in the model; a chord is not a
 * duplicate, because its keys differ and it needs a lane of its own.
 */
function dedupe(notes: PlacedNote[], state: ImportState): PlacedNote[] {
	const kept = new Map<string, PlacedNote>();
	for (const note of notes) {
		const slot = `${note.tick}:${note.source.note}`;
		const previous = kept.get(slot);
		if (!previous) {
			kept.set(slot, note);
			continue;
		}
		state.mergedNotes += 1;
		if (note.source.velocity > previous.source.velocity) kept.set(slot, note);
	}
	return [...kept.values()];
}

/** Splits notes into lanes where no two notes share a tick, highest pitch first. */
function placeVoices(notes: PlacedNote[]): PlacedNote[][] {
	const lanes: { ticks: Set<number>; notes: PlacedNote[] }[] = [];
	for (const note of notes) {
		let lane = lanes.find((candidate) => !candidate.ticks.has(note.tick));
		if (!lane) {
			lane = { ticks: new Set(), notes: [] };
			lanes.push(lane);
		}
		lane.ticks.add(note.tick);
		lane.notes.push(note);
	}
	return lanes.map((lane) => lane.notes);
}

/** One MIDI note as the model holds it: a tick on the song's grid, a key on its axis, no length. */
function noteIn(placed: PlacedNote, instrument: number, layer: number, state: ImportState): Note {
	const key = placed.source.note - MIDI_KEY_OFFSET;
	if (key < KEY_MIN || key > KEY_MAX) state.clampedKeys += 1;
	return createNote({
		tick: placed.tick,
		layer,
		instrument,
		key: Math.min(KEY_MAX, Math.max(KEY_MIN, key)),
		velocity: Math.min(VELOCITY_MAX, Math.max(1, Math.round((placed.source.velocity * VELOCITY_MAX) / MIDI_VALUE_MAX))),
		pan: PAN_CENTER,
	});
}

function laneName(baseName: string, index: number): string {
	return index === 0 ? baseName : `${baseName} ${index + 1}`;
}

/** The instrument a track's notes are read as: the General MIDI patch its channels opened with. */
function melodicInstrument(
	notes: MidiNote[],
	track: MidiTrack,
	name: string,
	report: Report,
	smart: boolean,
): number {
	if (!smart) return HARP;
	const programs = new Set<number>();
	for (const note of notes) {
		const program = track.programs[note.channel] ?? -1;
		if (program >= 0) programs.add(program);
	}
	const [first] = programs;
	if (first === undefined) {
		report(`track "${name}" changes no program; read as ${VANILLA_INSTRUMENTS[HARP]}`);
		return HARP;
	}
	const instrument = GM_INSTRUMENTS[first] ?? HARP;
	if (programs.size > 1) {
		report(`track "${name}" uses ${programs.size} programs; every note is read as ${VANILLA_INSTRUMENTS[instrument]}`);
	}
	return instrument;
}

interface PercussionWindow {
	from: number;
	to: number;
	instrument: number;
}

/**
 * Channel 10 windows, most specific first, ending in a catch-all.
 *
 * The three vanilla drums stand in for a whole kit: kicks and toms are the bass drum, snares, claps
 * and the auxiliary hand percussion are the snare, and everything metallic is the click. The
 * hi-hats come before the tom window that contains them, because a hi-hat read as a tom is the one
 * mapping a listener notices.
 */
const PERCUSSION_WINDOWS: readonly PercussionWindow[] = [
	{ from: 35, to: 36, instrument: BASS_DRUM },
	{ from: 37, to: 40, instrument: SNARE_DRUM },
	{ from: 42, to: 42, instrument: CLICK },
	{ from: 44, to: 44, instrument: CLICK },
	{ from: 46, to: 46, instrument: CLICK },
	{ from: 41, to: 50, instrument: BASS_DRUM },
	{ from: 49, to: 59, instrument: CLICK },
	{ from: 27, to: 127, instrument: SNARE_DRUM },
];

/** What a drum note becomes: the first window that covers it, so the order of the table is a rule. */
function percussionInstrument(note: MidiNote): number {
	const window = PERCUSSION_WINDOWS.find((entry) => note.note >= entry.from && note.note <= entry.to);
	return (window ?? PERCUSSION_WINDOWS[PERCUSSION_WINDOWS.length - 1]).instrument;
}

/**
 * What a drum note becomes in one track: the drum its drum channel program names, else its window.
 *
 * A file this codec wrote names the drum it exported in that program, so a percussion instrument
 * round-trips; a file that names none keeps the General MIDI key windows above.
 */
function percussionInstrumentOf(track: MidiTrack): (note: MidiNote) => number {
	const program = track.programs[PERCUSSION_CHANNEL] ?? -1;
	return PERCUSSION_INSTRUMENTS.includes(program) ? () => program : percussionInstrument;
}

/** A whole General MIDI family read as one sample. */
function family(instrument: number): number[] {
	return new Array<number>(8).fill(instrument);
}

/**
 * The vanilla instrument that stands in for each General MIDI program, indexed by program.
 *
 * Every line is a judgement about timbre rather than a measurement: the model has fifteen samples
 * and the standard has a hundred and twenty-eight patches, so each family picks the sample that
 * reads closest and keeps it. The chromatic percussion family is spelled out because its patches
 * really are three different sounds.
 */
const GM_INSTRUMENTS: readonly number[] = [
	...family(HARP), // 0-7 pianos, which the harp sample is
	CHIME, BELL, CHIME, BELL, IRON_XYLOPHONE, IRON_XYLOPHONE, BELL, BANJO, // 8-15 chromatic percussion
	...family(DIDGERIDOO), // 16-23 organs, kept as a sustained drone
	...family(GUITAR), // 24-31 guitars
	...family(DOUBLE_BASS), // 32-39 basses
	...family(FLUTE), // 40-47 strings, the nearest sustained tone
	...family(FLUTE), // 48-55 ensembles
	...family(DIDGERIDOO), // 56-63 brass
	...family(FLUTE), // 64-71 reeds
	...family(FLUTE), // 72-79 pipes
	...family(BIT), // 80-87 synth leads
	...family(CHIME), // 88-95 synth pads
	...family(PLING), // 96-103 synth effects
	...family(BANJO), // 104-111 ethnic
	...family(SNARE_DRUM), // 112-119 percussive
	...family(CLICK), // 120-127 sound effects
];

/**
 * The program each vanilla instrument writes when it leads a track.
 *
 * Each entry sits in the family that maps back to the same instrument, so a track exported and
 * re-imported keeps its timbre. The drums use their own id on the drum channel, where the standard
 * has no patch: that program is what tells a re-import which vanilla drum the track holds, and the
 * instruments the standard has no patch for fall back to the first program.
 */
const INSTRUMENT_PROGRAMS: readonly number[] = [
	0, // Harp: acoustic grand piano
	32, // Double Bass: acoustic bass
	2, // Bass Drum: its own id on the drum channel, which is how an export names its drum
	3, // Snare Drum
	4, // Click
	24, // Guitar: acoustic guitar, nylon
	73, // Flute: flute
	9, // Bell: glockenspiel
	8, // Chime: celesta
	13, // Iron Xylophone: xylophone
	0, // Cow Bell: no family of its own
	16, // Didgeridoo: drawbar organ, the nearest sustained drone
	80, // Bit: square lead
	105, // Banjo: banjo
	98, // Pling: crystal
];

/** The program a layer's instrument is written as. */
export function programForInstrument(instrument: number): number {
	return INSTRUMENT_PROGRAMS[instrument] ?? 0;
}

/** Whether every note of a layer is a drum, which is what makes the layer a drum track. */
export function isPercussionLayer(notes: readonly Note[]): boolean {
	return notes.length > 0 && notes.every((note) => PERCUSSION_INSTRUMENTS.includes(note.instrument));
}

function assembleSong(file: MidiFile, state: ImportState, forcedSignature?: number): Song {
	const base = emptySong();
	let end = 0;
	for (const note of state.notes) end = Math.max(end, note.tick);
	return {
		...base,
		name: IMPORTED_SONG_NAME,
		tempo: state.tempo,
		timeSignature: timeSignatureOf(file, state.report, forcedSignature),
		length: Math.max(end + 1, 1),
		layers: state.layers.length > 0 ? state.layers : base.layers,
		notes: state.notes,
	};
}

function timeSignatureOf(file: MidiFile, report: Report, forced?: number): number {
	const numerator = forced ?? file.timeSignature.numerator;
	if (Number.isInteger(numerator) && numerator >= 1 && numerator <= TIME_SIGNATURE_MAX) return numerator;
	report(`a time signature of ${numerator} beats is not a bar the editor can draw; read as 4/4`);
	return FALLBACK_TIME_SIGNATURE;
}

function createReport(warnings: string[]): Report {
	const seen = new Set<string>();
	return (message) => {
		if (seen.has(message) || warnings.length >= MAX_WARNINGS) return;
		seen.add(message);
		warnings.push(message);
	};
}
