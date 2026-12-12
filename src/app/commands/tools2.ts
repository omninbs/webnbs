/**
 * Tools-menu edits that change the song without opening another surface.
 *
 * Each helper takes a song and returns the operations for one gesture, so a command is only the
 * reading of the open document, one commit and one message; the testable work stays pure. The five
 * commands use the legacy defaults and each one is a single undo step.
 *
 * The whole-track range pass shifts one octave offset per layer, keeping every interval inside a
 * track; folding individual notes is the separate "转8度内" command.
 */

import type { EditOp } from '@/core/edit/ops';
import { TICKS_PER_BEAT } from '@/core/song/time';
import { KEY_MAX, KEY_MIN, type Layer, type Note, type Song } from '@/core/song/types';
import { t } from '../i18n';
import { commit, song } from '../store/document';
import { reconcileSelection } from '../store/selection';
import { toast } from '../store/ui';
import { defineCommands } from './index';

/** Legacy "缩放精度" default: every time position doubles. */
const SCALE_FACTOR = 2;

/** Legacy "音符吸附" default: the quarter-note grid. */
const SNAP_STEP = TICKS_PER_BEAT;

/** The pitch window a vanilla note block plays without timbre substitution. */
const MINECRAFT_KEY_MIN = 33;
const MINECRAFT_KEY_MAX = 57;

/** One octave in semitones, and the widest offset the range pass tries. */
const OCTAVE = 12;
const OFFSET_RANGE = 60;

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/**
 * Retimes notes through a pure tick mapping and keeps one note per slot.
 *
 * The first note in document order wins a contested slot and the later one is removed, matching the
 * engine's own duplicate rule, so an edit can never leave the document holding two notes on a cell.
 */
function retimed(source: Song, tickOf: (note: Note) => number): EditOp[] {
	const taken = new Set<string>();
	const moved: Note[] = [];
	const dropped: number[] = [];
	for (const note of source.notes) {
		const tick = Math.max(0, Math.round(tickOf(note)));
		const slot = `${tick}:${note.layer}`;
		if (taken.has(slot)) {
			dropped.push(note.id);
			continue;
		}
		taken.add(slot);
		if (tick !== note.tick) moved.push({ ...note, tick });
	}
	const operations: EditOp[] = [];
	if (moved.length > 0) operations.push({ kind: 'replace-notes', notes: moved });
	if (dropped.length > 0) operations.push({ kind: 'remove-notes', ids: dropped });
	return operations;
}

/** Scales every note's tick by `factor`, also scaling the stored song length. */
export function scalePrecision(source: Song, factor = SCALE_FACTOR): EditOp[] {
	if (source.notes.length === 0 || !Number.isFinite(factor) || factor <= 0 || factor === 1) return [];
	const operations = retimed(source, (note) => note.tick * factor);
	const lastTick = source.notes.reduce((end, note) => Math.max(end, Math.round(note.tick * factor)), 0);
	const length = Math.max(1, Math.round(source.length * factor), lastTick + 1);
	if (length !== source.length) operations.push({ kind: 'set-metadata', patch: { length } });
	return operations;
}

/** Folds one key into the Minecraft window by whole octaves. */
function foldKey(key: number): number {
	let next = key;
	while (next < MINECRAFT_KEY_MIN) next += OCTAVE;
	while (next > MINECRAFT_KEY_MAX) next -= OCTAVE;
	return clamp(next, KEY_MIN, KEY_MAX);
}

/** Folds every out-of-range note into F#3–F#5 by octaves, keeping its pitch class. */
export function foldToOctaveRange(source: Song): EditOp[] {
	const changed: Note[] = [];
	for (const note of source.notes) {
		const key = foldKey(note.key);
		if (key !== note.key) changed.push({ ...note, key });
	}
	return changed.length > 0 ? [{ kind: 'replace-notes', notes: changed }] : [];
}

/** The octave offset that leaves the fewest notes outside the window, nearest zero on a tie. */
function bestOctaveOffset(notes: readonly Note[]): number {
	let best = 0;
	let bestOutside = Number.POSITIVE_INFINITY;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (let offset = -OFFSET_RANGE; offset <= OFFSET_RANGE; offset += OCTAVE) {
		let outside = 0;
		for (const note of notes) {
			const key = note.key + offset;
			if (key < MINECRAFT_KEY_MIN || key > MINECRAFT_KEY_MAX) outside++;
		}
		const distance = Math.abs(offset);
		if (outside < bestOutside || (outside === bestOutside && distance < bestDistance)) {
			best = offset;
			bestOutside = outside;
			bestDistance = distance;
		}
	}
	return best;
}

/** Shifts each layer by the octave offset that best fits it inside the Minecraft window. */
export function processRange(source: Song): EditOp[] {
	const groups = new Map<number, Note[]>();
	for (const note of source.notes) {
		const group = groups.get(note.layer);
		if (group) group.push(note);
		else groups.set(note.layer, [note]);
	}
	const changed: Note[] = [];
	for (const group of groups.values()) {
		const offset = bestOctaveOffset(group);
		if (offset === 0) continue;
		for (const note of group) {
			const key = clamp(note.key + offset, KEY_MIN, KEY_MAX);
			if (key !== note.key) changed.push({ ...note, key });
		}
	}
	return changed.length > 0 ? [{ kind: 'replace-notes', notes: changed }] : [];
}

/** Snaps every note to the nearest multiple of `step` ticks, one note per slot. */
export function snapNotes(source: Song, step = SNAP_STEP): EditOp[] {
	if (source.notes.length === 0 || step <= 0) return [];
	return retimed(source, (note) => Math.round(note.tick / step) * step);
}

/**
 * Removes layers that hold no notes and shifts the remaining notes down to the compacted rows.
 *
 * A document with no notes keeps its first layer, so an empty song still has somewhere to edit.
 */
export function removeEmptyTracks(source: Song): EditOp[] {
	if (source.layers.length === 0) return [];
	const used = new Set(source.notes.map((note) => note.layer));
	const keep = source.layers.map((_, index) => used.has(index) || (source.notes.length === 0 && index === 0));
	if (keep.every(Boolean)) return [];
	const layerMap = new Map<number, number>();
	const layers: Layer[] = [];
	source.layers.forEach((layer, index) => {
		if (!keep[index]) return;
		layerMap.set(index, layers.length);
		layers.push(layer);
	});
	const moved: Note[] = [];
	for (const note of source.notes) {
		const layer = layerMap.get(note.layer);
		if (layer !== undefined && layer !== note.layer) moved.push({ ...note, layer });
	}
	const operations: EditOp[] = [{ kind: 'set-layers', layers }];
	if (moved.length > 0) operations.push({ kind: 'replace-notes', notes: moved });
	return operations;
}

/** Commits a planned edit as one step and reports it; an empty plan leaves history alone. */
function apply(operations: readonly EditOp[]): boolean {
	if (operations.length === 0) return false;
	commit(operations);
	reconcileSelection();
	return true;
}

function hasNotes(): boolean {
	return song.value.notes.length > 0;
}

function scaleAll(): void {
	if (!hasNotes()) {
		toast(t('当前没有音符，无法缩放'), 'info');
		return;
	}
	if (apply(scalePrecision(song.value))) toast(t('处理完成'), 'success');
}

function foldAll(): void {
	if (apply(foldToOctaveRange(song.value))) toast(t('处理完成'), 'success');
	else toast(t('当前没有可处理的音符。'), 'info');
}

function processAllRanges(): void {
	if (apply(processRange(song.value))) toast(t('处理完成'), 'success');
	else toast(t('当前没有可处理的音符。'), 'info');
}

function snapAll(): void {
	if (!hasNotes()) {
		toast(t('当前没有音符'), 'info');
		return;
	}
	if (apply(snapNotes(song.value))) toast(t('处理完成'), 'success');
	else toast(t('没有需要吸附的音符'), 'info');
}

function removeEmpty(): void {
	if (apply(removeEmptyTracks(song.value))) toast(t('处理完成'), 'success');
	else toast(t('没有空轨可清除'), 'info');
}

export function registerTool2Commands(): void {
	defineCommands([
		{ id: 'tools.scalePrecision', labelKey: '缩放精度', run: scaleAll },
		{ id: 'tools.foldOctave', labelKey: '转8度内', run: foldAll },
		{ id: 'tools.rangeProcess', labelKey: '音域处理', run: processAllRanges },
		{ id: 'tools.snapNotes', labelKey: '音符吸附', run: snapAll },
		{ id: 'tools.removeEmptyTracks', labelKey: '清除空轨道', run: removeEmpty },
	]);
}
