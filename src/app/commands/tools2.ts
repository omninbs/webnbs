/**
 * Tools-menu edits that change the song without opening another surface.
 *
 * Each helper takes a song and returns the operations for one gesture, so a command is only the
 * reading of the open document, one commit and one message; the testable work stays pure. The five
 * commands use the legacy defaults and each one is a single undo step.
 */

import type { EditOp } from '@/core/edit/ops';
import { KEY_WINDOW } from '@/core/music/register';
import { TICKS_PER_BEAT } from '@/core/music';
import { flatNotes } from '@/core/song/song';
import { KEY_MAX, KEY_MIN, type Note, type Song } from '@/core/song/types';
import { t } from '../i18n';
import { commit, song } from '../store/document';
import { reconcileSelection } from '../store/selection';
import { toast } from '../store/ui';
import { defineCommands } from './index';

const SCALE_FACTOR = 2;
const SNAP_STEP = TICKS_PER_BEAT;
const OCTAVE = 12;
const OFFSET_RANGE = 60;

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

function retimed(source: Song, tickOf: (note: Note) => number): EditOp[] {
	const ops: EditOp[] = [];
	for (const note of flatNotes(source)) {
		const tick = Math.round(tickOf(note));
		if (tick !== note.tick) ops.push({ kind: 'update-notes', ids: [note.id], patch: { tick } });
	}
	return ops;
}

/** Scales every note's tick by `factor`, also scaling the stored song length. */
export function scalePrecision(source: Song, factor = SCALE_FACTOR): EditOp[] {
	const notes = flatNotes(source);
	if (notes.length === 0 || !Number.isFinite(factor) || factor <= 0 || factor === 1) return [];
	const operations = retimed(source, (note) => note.tick * factor);
	const lastTick = notes.reduce((end, note) => Math.max(end, Math.round(note.tick * factor)), 0);
	const length = Math.max(1, Math.round(source.length * factor), lastTick + 1);
	if (length !== source.length) operations.push({ kind: 'set-metadata', patch: { length } });
	return operations;
}

function foldKey(key: number): number {
	let next = key;
	while (next < KEY_WINDOW.low) next += OCTAVE;
	while (next > KEY_WINDOW.high) next -= OCTAVE;
	return clamp(next, KEY_MIN, KEY_MAX);
}

/** Folds every out-of-range note into F#3-F#5 by octaves, keeping its pitch class. */
export function foldToOctaveRange(source: Song): EditOp[] {
	const ops: EditOp[] = [];
	for (const note of flatNotes(source)) {
		const key = foldKey(note.key);
		if (key !== note.key) ops.push({ kind: 'update-notes', ids: [note.id], patch: { key } });
	}
	return ops;
}

function bestOctaveOffset(notes: readonly Note[]): number {
	let best = 0;
	let bestOutside = Number.POSITIVE_INFINITY;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (let offset = -OFFSET_RANGE; offset <= OFFSET_RANGE; offset += OCTAVE) {
		let outside = 0;
		for (const note of notes) {
			const key = note.key + offset;
			if (key < KEY_WINDOW.low || key > KEY_WINDOW.high) outside++;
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

/** Shifts each track by the octave offset that best fits it inside the Minecraft window. */
export function processRange(source: Song): EditOp[] {
	const ops: EditOp[] = [];
	for (const track of source.tracks) {
		if (track.notes.length === 0) continue;
		const offset = bestOctaveOffset(track.notes);
		if (offset === 0) continue;
		for (const note of track.notes) {
			const key = clamp(note.key + offset, KEY_MIN, KEY_MAX);
			if (key !== note.key) ops.push({ kind: 'update-notes', ids: [note.id], patch: { key } });
		}
	}
	return ops;
}

/** Snaps every note to the nearest multiple of `step` ticks. */
export function snapNotes(source: Song, step = SNAP_STEP): EditOp[] {
	if (flatNotes(source).length === 0 || step <= 0) return [];
	return retimed(source, (note) => Math.round(note.tick / step) * step);
}

/** Removes tracks that hold no notes or clips, keeping the first track when all are empty. */
export function removeEmptyTracks(source: Song): EditOp[] {
	if (source.tracks.length === 0) return [];
	const used = source.tracks.filter((track) => track.notes.length > 0 || track.clips.length > 0);
	const kept = used.length > 0 ? used : [source.tracks[0]];
	if (kept.length === source.tracks.length) return [];
	return [{ kind: 'set-tracks', tracks: kept }];
}

function apply(operations: readonly EditOp[]): boolean {
	if (operations.length === 0) return false;
	commit(operations);
	reconcileSelection();
	return true;
}

function hasNotes(): boolean {
	return flatNotes(song.value).length > 0;
}

function scaleAll(): void {
	if (!hasNotes()) {
		toast(t('toast.noneToScale'), 'info');
		return;
	}
	if (apply(scalePrecision(song.value))) toast(t('cmd.processingComplete'), 'success');
}

function foldAll(): void {
	if (apply(foldToOctaveRange(song.value))) toast(t('cmd.processingComplete'), 'success');
	else toast(t('toast.noneToProcess'), 'info');
}

function processAllRanges(): void {
	if (apply(processRange(song.value))) toast(t('cmd.processingComplete'), 'success');
	else toast(t('toast.noneToProcess'), 'info');
}

function snapAll(): void {
	if (!hasNotes()) {
		toast(t('toast.noNotes'), 'info');
		return;
	}
	if (apply(snapNotes(song.value))) toast(t('cmd.processingComplete'), 'success');
	else toast(t('toast.noneToSnap'), 'info');
}

function removeEmpty(): void {
	if (apply(removeEmptyTracks(song.value))) toast(t('cmd.processingComplete'), 'success');
	else toast(t('toast.noneToRemove'), 'info');
}

export function registerTool2Commands(): void {
	defineCommands([
		{ id: 'tools.scalePrecision', labelKey: 'cmd.scalePrecision', run: scaleAll },
		{ id: 'tools.foldOctave', labelKey: 'cmd.foldTo2Octaves', run: foldAll },
		{ id: 'tools.rangeProcess', labelKey: 'cmd.pitchRange', run: processAllRanges },
		{ id: 'tools.snapNotes', labelKey: 'cmd.noteSnap', run: snapAll },
		{ id: 'tools.removeEmptyTracks', labelKey: 'cmd.removeEmptyTracks', run: removeEmpty },
	]);
}
