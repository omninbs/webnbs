/**
 * The slice of a song a piano view edits, hears and draws.
 *
 * A 片段 in this editor is one lane's material: every clip in the scene may span the same ticks, so a
 * tick window cannot tell two segments apart — the layers a clip owns can. One value answers every
 * membership question, so a note that is hidden is also unselectable and silent.
 */

import type { PianoWindowScope } from './piano-window';

/** What the view is pointed at: the layers of one clip, an instrument filter, or both. */
export interface PianoScope {
	/** Song layer indices the opened clip owns, or `null` for every layer. */
	readonly layers: ReadonlySet<number> | null;
	/** The only instrument the view focuses on, or `null` for every instrument. */
	readonly instrument: number | null;
}

/** The slice that covers everything: every layer, every instrument. */
export const WHOLE_SONG: PianoScope = { layers: null, instrument: null };

/** The minimum a note has to expose to be placed in a scope. */
export interface ScopedNote {
	readonly layer: number;
	readonly instrument: number;
}

/** Whether a note belongs to the layers of the open clip. */
export function contains(scope: PianoScope, note: ScopedNote): boolean {
	return scope.layers === null || scope.layers.has(note.layer);
}

/** Whether a note belongs to the clip and is focused by the instrument filter. */
export function focuses(scope: PianoScope, note: ScopedNote): boolean {
	return contains(scope, note) && (scope.instrument === null || note.instrument === scope.instrument);
}

/** The view fields that decide which slice a piano view points at. */
export interface PianoScopeFields {
	readonly scope: PianoWindowScope;
	readonly layers: ReadonlySet<number> | null;
	readonly onlyCurrent: boolean;
	readonly activeInstrument: number;
}

/** Reads the scope out of a live view, so no snapshot ever carries a stale slice of its own. */
export function scopeOf(fields: PianoScopeFields): PianoScope {
	return {
		layers: fields.scope === 'segment' ? fields.layers : null,
		instrument: fields.onlyCurrent ? fields.activeInstrument : null,
	};
}
