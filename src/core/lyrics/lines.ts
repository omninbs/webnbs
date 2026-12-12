/**
 * Timed lyric lines: the sung words of a song, each pinned to a tick.
 *
 * Lyrics belong to the project document rather than to `Song`, because a `.nbs` file has no field for
 * them; this is the shape the session edits, while `core/project/format.ts` owns the one a project
 * file carries, which holds no `id` — identity is session state, exactly as a note id is re-minted
 * when a document loads, so the two shapes are a boundary rather than a duplicate.
 *
 * Every operation is a pure transform returning a new list ordered by tick, so a caller may treat the
 * list as a value: a line keeps its id across a reorder, and two lists holding the same lines are
 * interchangeable.
 */

/** One sung line. */
export interface LyricLine {
	/** Session identity; a project file never carries it. */
	id: number;
	/** Absolute position in ticks, never negative. */
	tick: number;
	/** The words of this line, on one line of text. */
	text: string;
}

let nextId = 1;

/** Builds one line, minting its id and settling the position and the words it is given. */
export function createLyricLine(tick: number, text: string): LyricLine {
	return { id: nextId++, tick: settleTick(tick), text: oneLine(text) };
}

/** Inserts a line in tick order; of two lines on one tick the newer one comes second. */
export function addLine(lines: readonly LyricLine[], line: LyricLine): LyricLine[] {
	const firstAfter = lines.findIndex((other) => other.tick > line.tick);
	const at = firstAfter < 0 ? lines.length : firstAfter;
	return [...lines.slice(0, at), line, ...lines.slice(at)];
}

/** Drops one line; an id no line holds leaves the list as it was. */
export function removeLine(lines: readonly LyricLine[], id: number): LyricLine[] {
	return lines.filter((line) => line.id !== id);
}

/** Moves one line to a tick, keeping its id and its place in tick order. */
export function moveLine(lines: readonly LyricLine[], id: number, tick: number): LyricLine[] {
	const line = lines.find((candidate) => candidate.id === id);
	if (!line) return [...lines];
	return addLine(
		lines.filter((candidate) => candidate.id !== id),
		{ ...line, tick: settleTick(tick) },
	);
}

/** Replaces the words of one line; they are kept as typed and settled when the project is written. */
export function setLineText(lines: readonly LyricLine[], id: number, text: string): LyricLine[] {
	return lines.map((line) => (line.id === id ? { ...line, text: oneLine(text) } : line));
}

/** Index of the line in effect at a tick: the last one at or before it, `-1` before the first. */
export function lineAt(lines: readonly LyricLine[], tick: number): number {
	let found = -1;
	for (let index = 0; index < lines.length; index += 1) {
		if (lines[index].tick > tick) break;
		found = index;
	}
	return found;
}

/** The words as a file carries them: no surrounding space, and an empty line stays empty. */
export function settledText(text: string): string {
	return oneLine(text).trim();
}

/** A lyric line is one line of text; a pasted break becomes a space rather than a second line. */
function oneLine(text: string): string {
	return text.replace(/\s+/g, ' ');
}

/** A position is a whole tick from the song start; anything else lands on the nearest one. */
function settleTick(tick: number): number {
	return Number.isFinite(tick) ? Math.max(0, Math.round(tick)) : 0;
}
