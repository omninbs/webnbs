/**
 * The slice of a song a piano view edits, hears and draws.
 *
 * A view is pointed at the whole song or at one instrument, never at a tick window or a set of
 * layers: clips may share ticks, and no layer window survives as a view mode. One value answers
 * every membership question, so a note that is dimmed is also unselectable and silent.
 */

/** What the view is pointed at: the only instrument it focuses on, or `null` for every instrument. */
export interface PianoScope {
	readonly instrument: number | null;
}

/** The minimum a note has to expose to be placed in a scope. */
export interface ScopedNote {
	readonly instrument: number;
}

/** Whether a note passes the instrument filter. */
export function focuses(scope: PianoScope, note: ScopedNote): boolean {
	return scope.instrument === null || note.instrument === scope.instrument;
}

/** The view fields that decide which slice a piano view points at. */
export interface PianoScopeFields {
	readonly onlyCurrent: boolean;
	readonly activeInstrument: number;
}

/** Reads the scope out of a live view, so no snapshot ever carries a stale slice of its own. */
export function scopeOf(fields: PianoScopeFields): PianoScope {
	return { instrument: fields.onlyCurrent ? fields.activeInstrument : null };
}
