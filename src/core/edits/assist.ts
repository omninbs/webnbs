/**
 * Creative-assist transforms: sustain fill, sustain trimming, pitch shift and track arpeggio.
 *
 * Each transform reads a song and a set of selected note ids and returns the edit ops a caller
 * commits; none of them mutates the song or touches the document, so a dialog can describe the same
 * result the commit will write. The fill and arpeggio transforms allocate ids through the factories
 * the application passes in, which keeps `core` free of the document's id counter.
 *
 * The numbers are the legacy editor's: a sustain note every `1 + interval` ticks, a gap of `gap`
 * empty ticks before the next original note, a four-tick tail after the last one, and a fade curve
 * from the start velocity down to the minimum over the whole group.
 */

import type { EditOp } from '../edit/ops';
import { KEY_MAX, KEY_MIN, type Layer, type Note, type Song } from '../song/types';

/** Where a sustain note's velocity comes from. */
export type FillVolumeMode = 'off' | 'custom' | 'timbre';

/** Fade curve applied when the sustain volume is a custom fade. */
export type FillEase = 'linear' | 'easeIn' | 'easeOut' | 'quadIn' | 'quadOut';

/** The unit the pitch dialog shifts by. */
export type PitchMode = 'semitones' | 'octaves';

export interface SustainFillOptions {
	/** Empty ticks between two filled notes; `0` packs them edge to edge. */
	interval: number;
	/** Empty ticks before the next original note of the same layer. */
	gap: number;
	volumeMode: FillVolumeMode;
	ease: FillEase;
	minVelocity: number;
	/** Song tempo in ticks per second; only a timbre envelope needs it. */
	ticksPerSecond?: number;
	/** Produces the velocity the timbre would have at an elapsed time; absent keeps the start. */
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
	/** Layer count the pattern needs, whether or not the song already has that many. */
	layers: number;
}

export type NoteFactory = (init: Partial<Note> & Pick<Note, 'tick' | 'layer'>) => Note;
export type LayerFactory = (name?: string) => Layer;

/** The legacy fade curves, evaluated at a normalized position. */
export function easeAt(ease: FillEase, position: number): number {
	const p = Math.max(0, Math.min(1, position));
	if (ease === 'easeIn') return p * p;
	if (ease === 'easeOut') return 1 - (1 - p) * (1 - p);
	if (ease === 'quadIn') return p * p * p;
	if (ease === 'quadOut') return 1 - Math.pow(1 - p, 3);
	return p;
}

/** The velocity of one sustain note, given the group it belongs to. */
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

/**
 * Fills every pair of adjacent selected notes on a layer with sustain notes and extends the last
 * note by four ticks, skipping cells another note already owns.
 */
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
	const owned = new Set(source.notes.map((note) => slot(note.tick, note.layer)));
	const byLayer = new Map<number, Note[]>();
	for (const note of source.notes) {
		if (!selectedIds.has(note.id)) continue;
		const list = byLayer.get(note.layer) ?? [];
		list.push(note);
		byLayer.set(note.layer, list);
	}
	for (const list of byLayer.values()) list.sort((left, right) => left.tick - right.tick);

	const added: Note[] = [];
	let lastFillCount = 0;
	for (const list of byLayer.values()) {
		for (let index = 0; index < list.length - 1; index += 1) {
			const from = list[index];
			const to = list[index + 1];
			const start = from.tick + step;
			const limit = to.tick - gap;
			if (limit <= start) continue;
			lastFillCount = Math.ceil((limit - start) / step);
			let velocityIndex = 0;
			for (let tick = start; tick < limit; tick += step) {
				const cell = slot(tick, from.layer);
				if (!owned.has(cell)) {
					added.push(makeNote({
						tick,
						layer: from.layer,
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
					}));
					owned.add(cell);
				}
				velocityIndex += 1;
			}
		}

		const last = list[list.length - 1];
		const endTick = last.tick + 4;
		const total = Math.max(1, lastFillCount || 1);
		let extendIndex = 0;
		for (let tick = last.tick + step; tick <= endTick; tick += step) {
			const cell = slot(tick, last.layer);
			if (!owned.has(cell)) {
				added.push(makeNote({
					tick,
					layer: last.layer,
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
				}));
				owned.add(cell);
			}
			extendIndex += 1;
		}
	}

	return added.length === 0
		? { ops: [], added: 0 }
		: { ops: [{ kind: 'add-notes', notes: added }], added: added.length };
}

/**
 * Trims each run of consecutive same-pitch, same-instrument notes on a layer down to `keep` notes.
 *
 * Notes that are not selected are never touched; a removed note is removed from the song, not
 * shortened, which is what the legacy "clear sustain" dialog did.
 */
export function clearSustainOps(
	source: Song,
	selectedIds: ReadonlySet<number>,
	keep: number,
): ClearSustainResult {
	const keepCount = Math.max(1, Math.round(keep) || 1);
	const byLayer = new Map<number, Note[]>();
	for (const note of source.notes) {
		if (!selectedIds.has(note.id)) continue;
		const list = byLayer.get(note.layer) ?? [];
		list.push(note);
		byLayer.set(note.layer, list);
	}
	for (const list of byLayer.values()) list.sort((left, right) => left.tick - right.tick);

	const removed: number[] = [];
	for (const list of byLayer.values()) {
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

	return removed.length === 0
		? { ops: [], removed: 0 }
		: { ops: [{ kind: 'remove-notes', ids: removed }], removed: removed.length };
}

/** Shifts the selected notes by semitones or octaves, clamping pitch to the NBS key range. */
export function pitchShiftOps(
	source: Song,
	selectedIds: ReadonlySet<number>,
	mode: PitchMode,
	value: number,
): PitchShiftResult {
	const delta = mode === 'octaves' ? Math.round(value) * 12 : Math.round(value);
	if (delta === 0) return { ops: [], shifted: 0 };
	const changed: Note[] = [];
	for (const note of source.notes) {
		if (!selectedIds.has(note.id)) continue;
		const key = clampInt(note.key + delta, KEY_MIN, KEY_MAX, note.key);
		if (key !== note.key) changed.push({ ...note, key });
	}
	return changed.length === 0
		? { ops: [], shifted: 0 }
		: { ops: [{ kind: 'replace-notes', notes: changed }], shifted: changed.length };
}

/**
 * Moves the selected notes onto the layers the pattern names, one note per column and repeating.
 *
 * The pattern's `1` is the topmost selected layer; a target cell another unselected note owns keeps
 * the note on its current layer. Layers the pattern needs beyond the song are appended and the whole
 * change is returned as ops so one undo step restores both the notes and the layer list.
 */
export function arpeggioOps(
	source: Song,
	selectedIds: ReadonlySet<number>,
	pattern: readonly number[],
	makeLayer: LayerFactory,
): ArpeggioResult {
	const steps = pattern.map((value) => Math.round(value)).filter((value) => Number.isFinite(value) && value > 0);
	const selected = source.notes.filter((note) => selectedIds.has(note.id));
	if (steps.length === 0 || selected.length === 0) {
		return { ops: [], moved: 0, layers: source.layers.length };
	}
	selected.sort((left, right) => (left.tick - right.tick) || (left.layer - right.layer));

	const baseLayer = selected.reduce((lowest, note) => Math.min(lowest, note.layer), selected[0].layer);
	const maxOffset = Math.max(...steps) - 1;
	const layers = source.layers.slice();
	while (layers.length < baseLayer + maxOffset + 1) {
		layers.push(makeLayer(`Layer ${layers.length + 1}`));
	}

	const owned = new Set(
		source.notes
			.filter((note) => !selectedIds.has(note.id))
			.map((note) => slot(note.tick, note.layer)),
	);
	const moved: Note[] = [];
	selected.forEach((note, index) => {
		const target = baseLayer + steps[index % steps.length] - 1;
		const cell = slot(note.tick, target);
		if (owned.has(cell)) return;
		owned.add(cell);
		if (target !== note.layer) moved.push({ ...note, layer: target });
	});

	const ops: EditOp[] = [];
	if (layers.length > source.layers.length) ops.push({ kind: 'set-layers', layers });
	if (moved.length > 0) ops.push({ kind: 'replace-notes', notes: moved });
	return { ops, moved: moved.length, layers: layers.length };
}

function slot(tick: number, layer: number): string {
	return `${tick}_${layer}`;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	const parsed = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.max(min, Math.min(max, Math.round(parsed)));
}
