/**
 * Read-only views of a song that the compression rules index once per pass.
 *
 * The rules ask the same handful of questions of every note — how crowded is its tick, is it part
 * of a chord, does a louder neighbour mask it, is it the first or last thing its layer says — so
 * this module answers them once instead of once per rule, and answers them from ids so a caller can
 * filter a candidate without comparing note objects.
 *
 * Every function here derives from the notes and the grid and mutates nothing.
 */

import { TICKS_PER_BEAT, barTicks } from '../music';
import type { ViewNote as Note, ViewSong as Song } from '../tracks/view';
import {
	ATONAL_ENTROPY,
	BASS_DRUM,
	DENSE_PERCUSSION,
	DEFAULT_DECAY,
	FUNKY_CHORD_RATIO,
	FUNKY_POLYPHONY,
	GRID_CONFIDENCE,
	INSTRUMENT_DECAY,
	MASK_SPAN,
	MELODY_SHARE,
	PERCUSSION_INSTRUMENTS,
	PHRASE_GAP_BEATS,
	RETRIGGER_GAP,
	SHORT_GAP,
	SNARE_DRUM,
	SPARSE_NOTES,
} from './tables';

/** Ticks a beat and a bar span, as a level measures the song it thins. */
export interface Grid {
	ticksPerBeat: number;
	ticksPerBar: number;
}

/** The song-wide features the rules gate on. */
export interface Structure {
	/** Pitch classes are spread evenly enough that there is no tonal centre to protect. */
	atonal: boolean;
	/** Too few notes for density rules to be safe. */
	sparse: boolean;
	/** Chord-driven enough that an octave doubling is part of the writing, not a duplicate. */
	funky: boolean;
	/** The drum part is dense enough to afford a thinner grid. */
	densePercussion: boolean;
	/** The level grid is trustworthy enough to punish off-beat removals. */
	gridConfident: boolean;
	/** The layer holding most of the notes, or `-1` when no layer dominates. */
	melodyLayer: number;
}

/** Notes sharing a tick and an instrument, with the lowest of them as the chord's root. */
export interface ChordGroup {
	root: Note;
	members: readonly Note[];
}

/** The loudest velocity reached at one tick and pitch class. */
export interface MaskEntry {
	velocity: number;
	/** How many notes reach that velocity; a twin masks its equal. */
	count: number;
	/** The note the entry was taken from. */
	id: number;
}

/**
 * The grid a level measures beats and bars against.
 *
 * A song written in a coarse grid may tell the pass to widen the beat; the default is the model's
 * own division, and the bar follows the song's time signature.
 */
export function gridFor(song: Song, ticksPerBeat: number = TICKS_PER_BEAT): Grid {
	const beat = Math.max(1, Math.round(ticksPerBeat));
	return { ticksPerBeat: beat, ticksPerBar: barTicks(song.timeSignature, beat) };
}

/**
 * The song-wide features every rule reads.
 *
 * A song with no tonal centre has no chord function to protect, a song with a dominant melody layer
 * must not thin that layer, and a drum part that already fills every tick can lose more hats than a
 * sparse one — these are the judgements the rules share, taken once.
 */
export function analyseStructure(notes: readonly Note[], grid: Grid): Structure {
	const perTick = new Map<number, number>();
	const perLayer = new Map<number, number>();
	const perPitchClass = new Map<number, number>();
	let onBeat = 0;
	let percussion = 0;
	for (const note of notes) {
		increment(perTick, note.tick);
		increment(perLayer, note.layer);
		increment(perPitchClass, pitchClass(note.key));
		if (note.tick % grid.ticksPerBeat === 0) onBeat++;
		if (PERCUSSION_INSTRUMENTS.has(note.instrument)) percussion++;
	}
	const total = notes.length;
	const ticks = perTick.size;
	const chordTicks = [...perTick.values()].filter((count) => count >= 2).length;
	const chordRatio = ticks > 0 ? chordTicks / ticks : 0;
	return {
		atonal: entropy(perPitchClass, total) > ATONAL_ENTROPY,
		sparse: total < SPARSE_NOTES,
		funky: ticks > 0 && total / ticks > FUNKY_POLYPHONY && chordRatio > FUNKY_CHORD_RATIO,
		densePercussion: ticks > 0 && percussion / ticks > DENSE_PERCUSSION,
		gridConfident: total > 0 && onBeat / total >= GRID_CONFIDENCE,
		melodyLayer: dominantLayer(perLayer, total),
	};
}

/**
 * The ids a compression pass may never remove.
 *
 * These are the anchors a listener follows the song by: the first attack of every layer, every bar
 * line, the last note of every phrase, the kick, and a snare on an even beat. Losing one changes
 * when the music starts, where the pulse sits or how a phrase resolves, which is a trade no level
 * is allowed to make — so the level never gets a say.
 */
export function anchorIds(song: Song, grid: Grid): Set<number> {
	const anchors = new Set<number>();
	const perLayer = groupNotes(song.notes, (note) => String(note.layer));
	for (const note of song.notes) {
		if (note.tick % grid.ticksPerBar === 0) anchors.add(note.id);
		if (note.instrument === BASS_DRUM) anchors.add(note.id);
		if (note.instrument === SNARE_DRUM && Math.floor(note.tick / grid.ticksPerBeat) % 2 === 1) {
			anchors.add(note.id);
		}
	}
	const phraseGap = PHRASE_GAP_BEATS * grid.ticksPerBeat;
	for (const layer of perLayer.values()) {
		const ticks = [...new Set(layer.map((note) => note.tick))].sort(ascending);
		anchorTick(layer, ticks[0], anchors);
		anchorTick(layer, ticks[ticks.length - 1], anchors);
		for (let i = 1; i < ticks.length; i++) {
			if (ticks[i] - ticks[i - 1] > phraseGap) anchorTick(layer, ticks[i - 1], anchors);
		}
	}
	return anchors;
}

/**
 * The ids of notes that sit inside a run, meaning their layer has another onset close behind.
 *
 * An ornament is only an ornament while the layer keeps moving; a note with nothing after it is the
 * end of a phrase, and that is an anchor rather than a candidate.
 */
export function shortNoteIds(notes: readonly Note[]): Set<number> {
	const ids = new Set<number>();
	for (const layer of groupNotes(notes, (note) => String(note.layer)).values()) {
		const ordered = [...layer].sort(byTick);
		for (let i = 0; i + 1 < ordered.length; i++) {
			if (ordered[i + 1].tick - ordered[i].tick <= SHORT_GAP) ids.add(ordered[i].id);
		}
	}
	return ids;
}

/** The notes sharing a tick and an instrument, keyed `tick:instrument`. */
export function chordGroups(notes: readonly Note[]): Map<string, ChordGroup> {
	const groups = new Map<string, ChordGroup>();
	for (const group of groupNotes(notes, (note) => `${note.tick}:${note.instrument}`).values()) {
		let root = group[0];
		for (const note of group) if (note.key < root.key) root = note;
		groups.set(`${root.tick}:${root.instrument}`, { root, members: group });
	}
	return groups;
}

/** Whether a note is a third, fifth or seventh above the root of its own chord. */
export function isChordTone(chords: ReadonlyMap<string, ChordGroup>, note: Note): boolean {
	const group = chords.get(`${note.tick}:${note.instrument}`);
	if (!group || group.members.length < 2) return false;
	return isChordInterval(pitchClass(note.key - group.root.key));
}

/** The loudest velocity reached at one tick and key, keyed `tick:key`. */
export function maskingIndex(notes: readonly Note[]): Map<string, MaskEntry> {
	const index = new Map<string, MaskEntry>();
	for (const note of notes) {
		const key = `${note.tick}:${note.key}`;
		const entry = index.get(key);
		if (!entry || note.velocity > entry.velocity) index.set(key, { velocity: note.velocity, count: 1, id: note.id });
		else if (note.velocity === entry.velocity) entry.count++;
	}
	return index;
}

/**
 * Whether something louder already covers this note, within the masking window.
 *
 * A note is masked by a louder neighbour at the same moment within `MASK_SPAN` semitones, and by an
 * equal twin, which cannot be told apart from it. This is the one definition of masking: the cost
 * model and the audible-loss figure both read it, so a quiet note can never be expensive to drop in
 * one place and free in another.
 *
 * The window is measured in keys rather than pitch classes — two notes an octave apart mask each
 * other not at all — which is what makes an octave doubling worth its cost and a crowded unison
 * worth dropping.
 */
export function isMasked(index: ReadonlyMap<string, MaskEntry>, note: Note): boolean {
	for (let key = note.key - MASK_SPAN; key <= note.key + MASK_SPAN; key++) {
		const entry = index.get(`${note.tick}:${key}`);
		if (!entry) continue;
		if (entry.velocity > note.velocity) return true;
		if (entry.velocity === note.velocity && entry.count > 1) return true;
	}
	return false;
}

/**
 * Runs of one instrument and pitch hit again before it has decayed.
 *
 * A retrigger is only redundant while the first hit still rings, so a run breaks at a gap longer
 * than the instrument's approximate decay — a click that is gone in a tenth of a second cannot be
 * folded into the note before it. The survivor keeps its own velocity; nothing is merged into it.
 */
export function retriggerRuns(notes: readonly Note[], tempo: number): Note[][] {
	const runs: Note[][] = [];
	const groups = groupNotes(notes, (note) => `${note.instrument}:${note.key}`);
	for (const group of groups.values()) {
		const ordered = [...group].sort(byTick);
		let run: Note[] = [ordered[0]];
		for (let i = 1; i < ordered.length; i++) {
			const gap = ordered[i].tick - ordered[i - 1].tick;
			if (gap <= RETRIGGER_GAP && gap / Math.max(1, tempo) <= decayOf(ordered[i - 1].instrument)) run.push(ordered[i]);
			else {
				if (run.length > 1) runs.push(run);
				run = [ordered[i]];
			}
		}
		if (run.length > 1) runs.push(run);
	}
	return runs;
}

/** Pitch class of a key, `0`–`11`, for keys outside the grid as well. */
export function pitchClass(key: number): number {
	return ((key % 12) + 12) % 12;
}

/** Buckets notes by a key, keeping document order inside each bucket. */
export function groupNotes(notes: readonly Note[], keyOf: (note: Note) => string): Map<string, Note[]> {
	const groups = new Map<string, Note[]>();
	for (const note of notes) {
		const key = keyOf(note);
		const group = groups.get(key);
		if (group) group.push(note);
		else groups.set(key, [note]);
	}
	return groups;
}

function decayOf(instrument: number): number {
	return INSTRUMENT_DECAY[instrument] ?? DEFAULT_DECAY;
}

function isChordInterval(interval: number): boolean {
	return interval === 3 || interval === 4 || interval === 7;
}

function anchorTick(layer: readonly Note[], tick: number, anchors: Set<number>): void {
	for (const note of layer) if (note.tick === tick) anchors.add(note.id);
}

function byTick(a: Note, b: Note): number {
	return a.tick - b.tick;
}

function ascending(a: number, b: number): number {
	return a - b;
}

function increment(counts: Map<number, number>, key: number): void {
	counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** Normalised Shannon entropy of the pitch classes, `1` when all twelve share the notes equally. */
function entropy(counts: ReadonlyMap<number, number>, total: number): number {
	if (total === 0) return 0;
	let sum = 0;
	for (const count of counts.values()) {
		const share = count / total;
		sum -= share * Math.log(share);
	}
	return sum / Math.log(12);
}

function dominantLayer(perLayer: ReadonlyMap<number, number>, total: number): number {
	let melody = -1;
	let most = 0;
	for (const [layer, count] of perLayer) {
		if (count > most) {
			most = count;
			melody = layer;
		}
	}
	return total > 0 && most / total > MELODY_SHARE ? melody : -1;
}
