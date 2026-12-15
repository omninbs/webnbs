/**
 * Creative-assist transforms over tracks: sustain fill, sustain trim, pitch shift and arpeggio.
 *
 * Each transform reads a song and selected note ids and returns edit ops the caller commits; none
 * mutate the song or touch the document. Tracks own notes, so every produced op names its track.
 */

import type { EditOp } from '../edit/ops';
import { KEY_MAX, KEY_MIN, type Note, type Song, type Track } from '../song/types';

/** Where a sustain note's velocity comes from. */
export type FillVolumeMode = 'off' | 'custom' | 'timbre';

/** Fade curve applied when the sustain volume is a custom fade. */
export type FillEase = 'linear' | 'easeIn' | 'easeOut' | 'quadIn' | 'quadOut';

/** The unit the pitch dialog shifts by. */
export type PitchMode = 'semitones' | 'octaves';

export interface SustainFillOptions {
	interval: number;
	gap: number;
	volumeMode: FillVolumeMode;
	ease: FillEase;
	minVelocity: number;
	ticksPerSecond?: number;
	timbreVelocity?: (instrument: number, startVelocity: number, elapsedMs: number) => number;
}

export interface SustainFillResult {
	ops: EditOp[];
	added: number;
}

export interface ClearSustainResult {
	ops: EditOp[];
	removed: number;
}

export interface PitchShiftResult {
	ops: EditOp[];
	shifted: number;
}

export interface ArpeggioResult {
	ops: EditOp[];
	moved: number;
	/** Track count the pattern needs, whether or not the song already has that many. */
	tracks: number;
}

export type NoteFactory = (init: Partial<Note> & Pick<Note, 'tick'>) => Note;
export type TrackFactory = (name?: string) => Track;

export function easeAt(ease: FillEase, position: number): number {
	const p = Math.max(0, Math.min(1, position));
	if (ease === 'easeIn') return p * p;
	if (ease === 'easeOut') return 1 - (1 - p) * (1 - p);
	if (ease === 'quadIn') return p * p * p;
	if (ease === 'quadOut') return 1 - Math.pow(1 - p, 3);
	return p;
}

export function sustainFillVelocity(
	baseVelocity: number,
	index: number,
	total: number,
	mode: FillVolumeMode,
	minVelocity: number,
	ease: FillEase,
	instrument = 0,
	elapsedMs = 0,
	timbreVelocity?: SustainFillOptions['timbreVelocity'],
): number {
	if (mode === 'timbre') {
		const gain = timbreVelocity ? timbreVelocity(instrument, baseVelocity, elapsedMs) : baseVelocity;
		return clampInt(gain, 1, 100, baseVelocity);
	}
	if (mode === 'custom') {
		const position = total > 1 ? index / (total - 1) : 1;
		const value = Math.round(baseVelocity - (baseVelocity - minVelocity) * easeAt(ease, position));
		return clampInt(value, 1, 100, baseVelocity);
	}
	return clampInt(baseVelocity, 1, 100, 100);
}

/** Fills adjacent selected notes in each track with sustain notes and extends the last note. */
export function sustainFillOps(
	source: Song,
	selectedIds: ReadonlySet<number>,
	options: SustainFillOptions,
	makeNote: NoteFactory,
): SustainFillResult {
	const interval = clampInt(options.interval, 0, 512, 0);
	const gap = clampInt(options.gap, 0, 512, 0);
	const minVelocity = clampInt(options.minVelocity, 0, 100, 30);
	const mode: FillVolumeMode = options.volumeMode === 'custom' || options.volumeMode === 'timbre'
		? options.volumeMode
		: 'off';
	const step = 1 + interval;
	const msPerTick = 1000 / Math.max(1, options.ticksPerSecond ?? 20);
	const byTrack = new Map<Track, Note[]>();
	for (const track of source.tracks) {
		for (const note of track.notes) {
			if (!selectedIds.has(note.id)) continue;
			const list = byTrack.get(track) ?? [];
			list.push(note);
			byTrack.set(track, list);
		}
	}
	const ops: EditOp[] = [];
	let addedCount = 0;
	for (const [track, notes] of byTrack) {
		const owned = new Set(track.notes.map((note) => slot(note.tick, note.key)));
		const ordered = [...notes].sort((left, right) => left.tick - right.tick);
		const added: Note[] = [];
		let lastFillCount = 0;
		for (let index = 0; index < ordered.length - 1; index += 1) {
			const from = ordered[index];
			const to = ordered[index + 1];
			const start = from.tick + step;
			const limit = to.tick - gap;
			if (limit <= start) continue;
			lastFillCount = Math.ceil((limit - start) / step);
			let velocityIndex = 0;
			for (let tick = start; tick < limit; tick += step) {
				const cell = slot(tick, from.key);
				if (!owned.has(cell)) {
					added.push(
						makeNote({
							tick,
							instrument: from.instrument,
							key: from.key,
							velocity: sustainFillVelocity(
								from.velocity,
								velocityIndex,
								lastFillCount,
								mode,
								minVelocity,
								options.ease,
								from.instrument,
								(tick - from.tick) * msPerTick,
								options.timbreVelocity,
							),
							pan: from.pan,
							detune: from.detune,
						}),
					);
					owned.add(cell);
				}
				velocityIndex += 1;
			}
		}
		const last = ordered[ordered.length - 1];
		const endTick = last.tick + 4;
		const total = Math.max(1, lastFillCount || 1);
		let extendIndex = 0;
		for (let tick = last.tick + step; tick <= endTick; tick += step) {
			const cell = slot(tick, last.key);
			if (!owned.has(cell)) {
				added.push(
					makeNote({
						tick,
						instrument: last.instrument,
						key: last.key,
						velocity: sustainFillVelocity(
							last.velocity,
							extendIndex,
							total,
							mode,
							minVelocity,
							options.ease,
							last.instrument,
							(tick - last.tick) * msPerTick,
							options.timbreVelocity,
						),
						pan: last.pan,
						detune: last.detune,
					}),
				);
				owned.add(cell);
			}
			extendIndex += 1;
		}
		if (added.length > 0) {
			ops.push({ kind: 'add-notes', track: track.id, notes: added });
			addedCount += added.length;
		}
	}
	return { ops, added: addedCount };
}

/** Trims each run of consecutive same-pitch notes in a track down to `keep` notes. */
export function clearSustainOps(source: Song, selectedIds: ReadonlySet<number>, keep: number): ClearSustainResult {
	const keepCount = Math.max(1, Math.round(keep) || 1);
	const removed: number[] = [];
	for (const track of source.tracks) {
		const list = track.notes.filter((note) => selectedIds.has(note.id)).sort((left, right) => left.tick - right.tick);
		let runStart = 0;
		while (runStart < list.length) {
			let runEnd = runStart + 1;
			while (
				runEnd < list.length
				&& list[runEnd].tick === list[runEnd - 1].tick + 1
				&& list[runEnd].key === list[runStart].key
				&& list[runEnd].instrument === list[runStart].instrument
			) {
				runEnd += 1;
			}
			for (let index = runStart + keepCount; index < runEnd; index += 1) removed.push(list[index].id);
			runStart = runEnd;
		}
	}
	return removed.length === 0 ? { ops: [], removed: 0 } : { ops: [{ kind: 'remove-notes', ids: removed }], removed: removed.length };
}

/** Shifts the selected notes by semitones or octaves, clamping pitch to the NBS key range. */
export function pitchShiftOps(source: Song, selectedIds: ReadonlySet<number>, mode: PitchMode, value: number): PitchShiftResult {
	const delta = mode === 'octaves' ? Math.round(value) * 12 : Math.round(value);
	if (delta === 0) return { ops: [], shifted: 0 };
	const changed: { track: number; note: Note }[] = [];
	for (const track of source.tracks) {
		for (const note of track.notes) {
			if (!selectedIds.has(note.id)) continue;
			const key = clampInt(note.key + delta, KEY_MIN, KEY_MAX, note.key);
			if (key !== note.key) changed.push({ track: track.id, note: { ...note, key } });
		}
	}
	const ops = replaceByTrack(changed);
	return ops.length === 0 ? { ops: [], shifted: 0 } : { ops, shifted: changed.length };
}

/**
 * Distributes selected notes across tracks according to the pattern, appending tracks as needed.
 *
 * Each pattern value is a one-based track offset from the topmost selected note's track; the
 * multiset track model allows overlap, so every selected note moves to its target without collision.
 */
export function arpeggioOps(
	source: Song,
	selectedIds: ReadonlySet<number>,
	pattern: readonly number[],
	makeTrack: TrackFactory,
): ArpeggioResult {
	const steps = pattern.map((value) => Math.round(value)).filter((value) => Number.isFinite(value) && value > 0);
	const selected: { trackIndex: number; track: Track; note: Note }[] = [];
	source.tracks.forEach((track, trackIndex) => {
		for (const note of track.notes) if (selectedIds.has(note.id)) selected.push({ trackIndex, track, note });
	});
	if (steps.length === 0 || selected.length === 0) {
		return { ops: [], moved: 0, tracks: source.tracks.length };
	}
	selected.sort((left, right) => left.note.tick - right.note.tick || left.trackIndex - right.trackIndex || left.note.id - right.note.id);
	const baseTrack = Math.min(...selected.map((entry) => entry.trackIndex));
	const maxOffset = Math.max(...steps) - 1;
	const tracks = source.tracks.slice();
	while (tracks.length < baseTrack + maxOffset + 1) {
		tracks.push(makeTrack(`Track ${tracks.length + 1}`));
	}
	const moves: { id: number; track: number; tick: number; key: number }[] = [];
	selected.forEach((entry, index) => {
		const targetIndex = Math.min(tracks.length - 1, baseTrack + steps[index % steps.length] - 1);
		const target = tracks[targetIndex];
		if (target.id === entry.track.id) return;
		moves.push({ id: entry.note.id, track: target.id, tick: entry.note.tick, key: entry.note.key });
	});
	const ops: EditOp[] = [];
	if (tracks.length > source.tracks.length) ops.push({ kind: 'set-tracks', tracks });
	if (moves.length > 0) ops.push({ kind: 'move-notes', moves });
	return { ops, moved: moves.length, tracks: tracks.length };
}

function replaceByTrack(entries: readonly { track: number; note: Note }[]): EditOp[] {
	const byTrack = new Map<number, Note[]>();
	for (const entry of entries) {
		const list = byTrack.get(entry.track) ?? [];
		list.push(entry.note);
		byTrack.set(entry.track, list);
	}
	return [...byTrack].map(([track, notes]) => ({ kind: 'replace-notes' as const, track, notes }));
}

function slot(tick: number, key: number): string {
	return `${tick}:${key}`;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	const parsed = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.max(min, Math.min(max, Math.round(parsed)));
}
