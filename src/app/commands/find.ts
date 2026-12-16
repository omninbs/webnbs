/**
 * Find and replace over the open song, and the commands that step through a result set.
 *
 * The query is a value and the search is a pure filter, so the dialog, `find.next` and any future
 * caller agree on what a match is; only the cursor and the replace commit touch a store.
 *
 * Selecting a match also parks the transport on its tick and rings the note on the mounted roll.
 * The ring is the legacy find highlight, not the selection: closing the panel leaves the selection
 * alone while the yellow cursor disappears.
 */

import { signal } from '@preact/signals';
import type { EditOp, NotePatch } from '@/core/edit/ops';
import { findNote, flatNotes, trackOfNote } from '@/core/song/song';
import { gainFromVolumeLevel, volumeLevelFromGain } from '@/core/music/gain';
import { KEY_MAX, KEY_MIN, type Note, type Song } from '@/core/song/types';
import { Roll } from '@/engine/roll/roll';
import { revealPlayhead } from '../follow';
import { seekTo } from '../playback';
import { commit, song } from '../store/document';
import { selectOnly, setSelection } from '../store/selection';
import { nbsView, setTrackView, trackInScope } from '../store/nbsView';
import { openDialog } from '../store/ui';
import { defineCommands } from './index';

/** How the key condition reads: one exact pitch, or a closed range of pitches. */
export type FindKeyMode = 'single' | 'range';

/** How the sensory volume condition reads: one exact percent, or a closed range. */
export type FindVolumeMode = 'single' | 'range';

/** One complete search. Empty lists and `null` bounds mean "any" on that field. */
export interface FindQuery {
	/** Instrument ids to accept; empty accepts every instrument. */
	instruments: readonly number[];
	keyMode: FindKeyMode;
	key: number | null;
	keyFrom: number | null;
	keyTo: number | null;
	/** Track id to accept, or `null` for every track. */
	track: number | null;
	/** First and last tick accepted, or `null` for no bound on that side. */
	tickFrom: number | null;
	tickTo: number | null;
	/** Volume condition in sensory percent, 0..100. */
	volumeMode: FindVolumeMode;
	volumePercent: number | null;
	volumeFromPercent: number;
	volumeToPercent: number;
}

/** What a replace writes; `null` leaves that field of every matched note untouched. */
export interface ReplaceValues {
	instrument: number | null;
	key: number | null;
	volumePercent: number | null;
}

/** The query a fresh session searches with: every note. */
export const DEFAULT_FIND_QUERY: FindQuery = {
	instruments: [],
	keyMode: 'single',
	key: null,
	keyFrom: null,
	keyTo: null,
	track: null,
	tickFrom: null,
	tickTo: null,
	volumeMode: 'single',
	volumePercent: null,
	volumeFromPercent: 0,
	volumeToPercent: 100,
};

/** The conditions the panel currently applies; shared so the stepping commands see them. */
export const findQuery = signal<FindQuery>(DEFAULT_FIND_QUERY);

/** The replacement fields; a `null` field means "unchanged". */
export const replaceValues = signal<ReplaceValues>({ instrument: null, key: null, volumePercent: null });

/** Note ids the current query matched, in document order. */
export const findResults = signal<readonly number[]>([]);

/** Index into `findResults`; `-1` means no match is current. */
export const findIndex = signal(-1);

/** The note the roll rings, mirrored for any surface that wants to describe the current match. */
export const findHighlight = signal<number | null>(null);

/** The mounted editor roll, captured only so a match can be ringed on its canvas. */
let mountedRoll: Roll | null = null;
let rollBridgeInstalled = false;

/**
 * Records the roll `createRoll` initialises, then delegates to the original lifecycle method.
 *
 * The engine has no public find-highlight writer and the app may not edit engine modules, so this
 * bridge is the seam: it observes the instance without changing any engine field or behaviour.
 */
function captureRoll(): void {
	if (rollBridgeInstalled) return;
	rollBridgeInstalled = true;
	const originalInit = Roll.prototype.init;
	Roll.prototype.init = function init(this: Roll): void {
		mountedRoll = this;
		originalInit.call(this);
	};
}

captureRoll();

/** Maps this module's numeric note id to the roll's string id and repaints when it changes. */
function ringCanvas(id: number | null): void {
	if (!mountedRoll) return;
	const text = id === null ? null : String(id);
	if (mountedRoll._findHighlightId === text) return;
	mountedRoll._findHighlightId = text;
	mountedRoll.requestRender();
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/** The note ids of a song that satisfy every field of a query; the one pure search. */
export function matchingNoteIds(source: Song, query: FindQuery): number[] {
	const instruments = new Set(query.instruments);
	const firstKey = query.keyFrom === null ? null : query.keyFrom;
	const lastKey = query.keyTo === null ? null : query.keyTo;
	const firstTick = query.tickFrom;
	const lastTick = query.tickTo;
	const firstVolumePercent = Math.min(query.volumeFromPercent, query.volumeToPercent);
	const lastVolumePercent = Math.max(query.volumeFromPercent, query.volumeToPercent);
	const matched: number[] = [];
	source.tracks.forEach((track) => {
		if (query.track !== null && track.id !== query.track) return;
		for (const note of track.notes) {
			if (instruments.size > 0 && !instruments.has(note.instrument)) continue;
			if (query.keyMode === 'single') {
				if (query.key !== null && note.key !== query.key) continue;
			} else {
				if (firstKey !== null && note.key < firstKey) continue;
				if (lastKey !== null && note.key > lastKey) continue;
			}
			if (firstTick !== null && note.tick < firstTick) continue;
			if (lastTick !== null && note.tick > lastTick) continue;
			const volumePercent = Math.round(volumeLevelFromGain(note.gain) * 100);
			if (query.volumeMode === 'single') {
				if (query.volumePercent !== null && volumePercent !== query.volumePercent) continue;
			} else if (volumePercent < firstVolumePercent || volumePercent > lastVolumePercent) continue;
			matched.push(note.id);
		}
	});
	return matched;
}

function currentMatchId(): number | null {
	const index = findIndex.value;
	const ids = findResults.value;
	return index >= 0 && index < ids.length ? ids[index] : null;
}

function noteWithId(id: number): Note | undefined {
	return findNote(song.value, id)?.note;
}

/** Parks the transport on the current match, selects it and rings it on the canvas. */
function revealCurrent(): void {
	const id = currentMatchId();
	findHighlight.value = id;
	ringCanvas(id);
	if (id === null) return;
	const note = noteWithId(id);
	if (!note) return;
	const owner = trackOfNote(song.value, id);
	if (owner) {
		const state = nbsView.value;
		if (!owner.exposed || (state.mode === 'track' && state.trackId !== owner.id)) setTrackView(owner.id);
	}
	seekTo(note.tick);
	revealPlayhead();
	selectOnly(id);
}

/** Re-runs the query, puts the cursor on the first match and reveals it. */
export function runFind(): readonly number[] {
	const ids = matchingNoteIds(song.value, findQuery.value);
	findResults.value = ids;
	findIndex.value = ids.length > 0 ? 0 : -1;
	revealCurrent();
	return ids;
}

/** Replaces the query fields given and runs the search again. */
export function setFindQuery(patch: Partial<FindQuery>): void {
	findQuery.value = { ...findQuery.value, ...patch };
	runFind();
}

/** Replaces the replacement fields given; the search result set does not change. */
export function setReplaceValues(patch: Partial<ReplaceValues>): void {
	replaceValues.value = { ...replaceValues.value, ...patch };
}

/** Advances or rewinds through the fresh result set, wrapping at either end. */
export function stepFind(delta: -1 | 1): void {
	const previous = currentMatchId();
	const ids = matchingNoteIds(song.value, findQuery.value);
	findResults.value = ids;
	if (ids.length === 0) {
		findIndex.value = -1;
		revealCurrent();
		return;
	}
	const at = previous === null ? -1 : ids.indexOf(previous);
	const next = at < 0 ? (delta > 0 ? 0 : ids.length - 1) : (at + delta + ids.length) % ids.length;
	findIndex.value = next;
	revealCurrent();
}

/** Makes every match in the current view scope the selection. */
export function selectAllMatches(): void {
	const ids = matchingNoteIds(song.value, findQuery.value).filter((id) => {
		const owner = trackOfNote(song.value, id);
		return owner !== undefined && trackInScope(owner.id);
	});
	setSelection(ids);
}

/** Restores the whole query to its defaults and searches again. */
export function resetFind(): void {
	findQuery.value = { ...DEFAULT_FIND_QUERY };
	runFind();
}

/** Clears the conditions but keeps the chosen key and volume modes. */
export function clearFindCriteria(): void {
	const current = findQuery.value;
	findQuery.value = {
		...current,
		instruments: [],
		key: null,
		keyFrom: null,
		keyTo: null,
		track: null,
		tickFrom: null,
		tickTo: null,
		volumePercent: null,
		volumeFromPercent: 0,
		volumeToPercent: 100,
	};
	runFind();
}

function replacePatch(values: ReplaceValues): NotePatch | null {
	const patch: NotePatch = {};
	if (values.instrument !== null) patch.instrument = Math.max(0, Math.round(values.instrument));
	if (values.key !== null) patch.key = clamp(Math.round(values.key), KEY_MIN, KEY_MAX);
	if (values.volumePercent !== null) patch.gain = gainFromVolumeLevel(clamp(Math.round(values.volumePercent), 0, 100) / 100);
	return Object.keys(patch).length > 0 ? patch : null;
}

/** Replaces the current match in one undo step, then searches again so the count stays true. */
export function replaceCurrentMatch(): boolean {
	const id = currentMatchId();
	const patch = replacePatch(replaceValues.value);
	if (id === null || patch === null) return false;
	const operation: EditOp = { kind: 'update-notes', ids: [id], patch };
	commit(operation);
	runFind();
	return true;
}

/** Replaces every match as one undo step and answers how many notes were written. */
export function replaceAllMatches(): number {
	const patch = replacePatch(replaceValues.value);
	if (patch === null) return 0;
	const ids = matchingNoteIds(song.value, findQuery.value);
	if (ids.length === 0) return 0;
	const operation: EditOp = { kind: 'update-notes', ids, patch };
	commit(operation);
	runFind();
	return ids.length;
}

/** Drops the canvas ring without disturbing the selection a match may have made. */
export function clearFindHighlight(): void {
	findHighlight.value = null;
	ringCanvas(null);
}

/** Opens the panel; the mode is the tab it starts on, not a separate command. */
export function openFindDialog(mode: 'find' | 'replace' = 'find'): void {
	openDialog('find', { mode });
}

export function registerFindCommands(): void {
	defineCommands([
		{
			id: 'find.open',
			labelKey: 'dialog.find.title',
			run: () => openFindDialog(),
		},
		{
			id: 'find.next',
			labelKey: 'find.next',
			run: () => stepFind(1),
			enabled: () => flatNotes(song.value).length > 0,
			subject: 'focus',
		},
		{
			id: 'find.previous',
			labelKey: 'find.previous',
			run: () => stepFind(-1),
			enabled: () => flatNotes(song.value).length > 0,
			subject: 'focus',
		},
	]);
}
