/**
 * The marquee selection model: one grid-cell rectangle, one Blender-style selection rule.
 *
 * A marquee is anchored in grid coordinates (tick/row cells) so scrolling or edge auto-scroll cannot
 * make it drift, and its rectangle always spans whole cells: the painter draws the same inclusive
 * cell range that the selection reads, so a box aligns exactly with the notes it covers. The model
 * owns the single selection rule: plain drag replaces, Shift adds and Ctrl/Alt subtracts; add and
 * subtract apply against the selection snapshot taken at press, so moving the box back and forth
 * cannot strand a note selected by an earlier frame. `_selectionRect`, the mode and the snapshot are
 * written only here.
 */

import { notifySelection } from './interaction-notes';
import type { Roll } from './roll';

/** How a gesture combines the notes it covers with the selection that existed at press. */
export type SelectionMode = 'replace' | 'add' | 'subtract';

/** Marquee: grid cell coordinates (tick/row) for the two corners; both are integers. */
export interface MarqueeRect {
	tick1: number;
	layer1: number;
	tick2: number;
	layer2: number;
}

/** Normalized inclusive cell range of a marquee. */
export interface MarqueeCells {
	firstTick: number;
	lastTick: number;
	firstRow: number;
	lastRow: number;
}

/** The modifier rule: Shift adds, Ctrl/Alt/Meta subtracts, no modifier replaces. */
export function selectionModeOf(event: { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }): SelectionMode {
	if (event.ctrlKey || event.altKey || event.metaKey) return 'subtract';
	if (event.shiftKey) return 'add';
	return 'replace';
}

/** Applies one selection mode to a set of covered ids against the press-time base snapshot. */
export function selectionWithMode(
	base: Readonly<Record<string, boolean>>,
	covered: Iterable<string>,
	mode: SelectionMode,
): Record<string, boolean> {
	const next: Record<string, boolean> = mode === 'replace' ? {} : { ...base };
	if (mode === 'subtract') {
		for (const id of covered) delete next[id];
	} else {
		for (const id of covered) next[id] = true;
	}
	return next;
}

/** Reads the active marquee, or null when none is set or a coordinate is not finite. */
export function marqueeOf(roll: Roll): MarqueeRect | null {
	const rect = roll._selectionRect;
	if (!rect) return null;
	if (!Number.isFinite(rect.tick1) || !Number.isFinite(rect.layer1)
		|| !Number.isFinite(rect.tick2) || !Number.isFinite(rect.layer2)) return null;
	return rect;
}

/** Writes the active marquee; the anchor in `_selectStartTick`/`_selectStartLayer` is fixed by the press. */
export function setMarquee(roll: Roll, rect: MarqueeRect | null): void {
	roll._selectionRect = rect;
}

/** Normalized inclusive cell range; the stored corners are cells, so the range covers whole cells. */
export function marqueeCellsOf(rect: MarqueeRect): MarqueeCells {
	const tick1 = Math.floor(rect.tick1);
	const tick2 = Math.floor(rect.tick2);
	const layer1 = Math.floor(rect.layer1);
	const layer2 = Math.floor(rect.layer2);
	return {
		firstTick: Math.min(tick1, tick2),
		lastTick: Math.max(tick1, tick2),
		firstRow: Math.min(layer1, layer2),
		lastRow: Math.max(layer1, layer2),
	};
}

/** Pointer cell for a screen point: tick floor and the normalized track row under y. */
function cellAt(roll: Roll, x: number, y: number): { tick: number; row: number } {
	return { tick: roll._screenToTick(x), row: cellRowAt(roll, y) };
}

/** Track row under y, clamped to the view's row band; separators and growth rows are ordinary rows. */
function cellRowAt(roll: Roll, y: number): number {
	const lastRow = Math.max(0, (roll.trackCount | 0) - 1);
	const row = roll._screenToLayer(y);
	if (row >= 0) return Math.min(lastRow, row);
	return y < roll._cfg.timelineHeight ? 0 : lastRow;
}

/** Builds a selection rect from two screen positions; only whole grid cells are stored. */
export function makeSelectionRect(roll: Roll, x1: number, y1: number, x2: number, y2: number): MarqueeRect {
	const first = cellAt(roll, x1, y1);
	const second = cellAt(roll, x2, y2);
	return { tick1: first.tick, layer1: first.row, tick2: second.tick, layer2: second.row };
}

/** Builds the selection rect from the fixed cell anchor and the current pointer, so scrolling cannot move the anchor. */
export function selectionRectTo(roll: Roll, x2: number, y2: number): MarqueeRect {
	const second = cellAt(roll, x2, y2);
	return {
		tick1: roll._selectStartTick,
		layer1: roll._selectStartLayer,
		tick2: second.tick,
		layer2: second.row,
	};
}

/** Starts a marquee gesture: fixes the cell anchor, the selection rule and the press-time selection snapshot. */
export function beginMarqueeSelection(roll: Roll, x: number, y: number, mode: SelectionMode): MarqueeRect {
	const cell = cellAt(roll, x, y);
	roll._selectStartTick = cell.tick;
	roll._selectStartLayer = cell.row;
	roll._selectMode = mode;
	roll._selectBase = { ...roll.selectedNotes };
	const rect: MarqueeRect = { tick1: cell.tick, layer1: cell.row, tick2: cell.tick, layer2: cell.row };
	setMarquee(roll, rect);
	return rect;
}

/** Notes whose cell lies inside the normalized inclusive cell range; the cell is the note's display cell. */
function notesInCells(roll: Roll, cells: MarqueeCells): string[] {
	const ids: string[] = [];
	for (const note of roll.notes) {
		if (!note.id) continue;
		if (note.layer < cells.firstRow || note.layer > cells.lastRow) continue;
		if (note.tick < cells.firstTick || note.tick > cells.lastTick) continue;
		ids.push(note.id);
	}
	return ids;
}

/** Applies the marquee's cell range to the selection using one mode and the gesture's press-time snapshot. */
export function applyMarqueeSelection(
	roll: Roll,
	rect: MarqueeRect,
	mode: SelectionMode = roll._selectMode,
	base: Readonly<Record<string, boolean>> = roll._selectBase,
): void {
	const covered = notesInCells(roll, marqueeCellsOf(rect));
	const next = selectionWithMode(base, covered, mode);
	const changed = !sameSelection(roll.selectedNotes, next);
	roll.selectedNotes = next;
	// Edge auto-scroll recomputes the marquee every frame, so an unchanged selection must not notify the app layer every frame.
	if (changed) notifySelection(roll, mode === 'add');
}

/** Ends the marquee gesture's transient record: the selection stays, the rectangle and snapshot clear. */
export function endMarqueeSelection(roll: Roll): void {
	setMarquee(roll, null);
	roll._selectBase = {};
}

/** Rect marquee compatibility entry: clears first when additive is false, then selects every covered note. */
export function selectByRect(
	roll: Roll,
	tick1: number,
	layer1: number,
	tick2: number,
	layer2: number,
	additive: boolean,
): void {
	const rect: MarqueeRect = { tick1, layer1, tick2, layer2 };
	applyMarqueeSelection(roll, rect, additive ? 'add' : 'replace', roll.selectedNotes);
}

function sameSelection(left: Record<string, boolean>, right: Record<string, boolean>): boolean {
	const leftKeys = Object.keys(left);
	if (leftKeys.length !== Object.keys(right).length) return false;
	for (const key of leftKeys) {
		if (!right[key]) return false;
	}
	return true;
}
