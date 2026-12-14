/**
 * The marquee rectangle: its grid shape, how pointer positions build it, and how it selects notes.
 *
 * A marquee is anchored in grid coordinates (tick/layer) so scrolling or edge auto-scroll cannot
 * make it drift. This module is the only writer of the roll's `_selectionRect` field and the only
 * place that clamps a screen pointer into the grid.
 *
 * The rectangle is applied to the selection through `selectByRect`; an unchanged selection reports
 * nothing, so an edge auto-scroll recomputation does not spam the application every frame.
 */

import { notifySelection } from './interaction-notes';
import type { Roll } from './roll';

/** Marquee: grid coordinates (tick/layer), anchored to cells so scrolling cannot shift the selection. */
export interface MarqueeRect {
	tick1: number;
	layer1: number;
	tick2: number;
	layer2: number;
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

/** Builds a selection rect from two screen positions: only grid coordinates (tick/layer) are stored. */
export function makeSelectionRect(roll: Roll, x1: number, y1: number, x2: number, y2: number): MarqueeRect {
	return {
		tick1: clampSelTick(roll._screenToTick(x1)),
		layer1: clampSelLayer(roll, roll._screenToLayer(y1), y1),
		tick2: clampSelTick(roll._screenToTick(x2)),
		layer2: clampSelLayer(roll, roll._screenToLayer(y2), y2),
	};
}

/** Builds the selection rect from the fixed grid anchor and the current pointer, so scrolling cannot move the anchor. */
export function selectionRectTo(roll: Roll, x2: number, y2: number): MarqueeRect {
	return {
		tick1: roll._selectStartTick,
		layer1: roll._selectStartLayer,
		tick2: clampSelTick(roll._screenToTick(x2)),
		layer2: clampSelLayer(roll, roll._screenToLayer(y2), y2),
	};
}

/** Clamps marquee coordinates to the valid grid: a pointer over the track panel, timeline or outside the canvas sticks to the edge. */
function clampSelTick(tick: number): number {
	return Number.isFinite(tick) ? tick : 0;
}

function clampSelLayer(roll: Roll, layer: number, y: number): number {
	const maxLayer = Math.max(0, (roll.trackCount | 0) - 1);
	if (!Number.isFinite(layer) || layer < 0) {
		// Not mappable to a track row: stick to the edge by vertical position
		if (roll.trackCount > 0) {
			const lastRow = roll._rowIndexOfTrack(roll.trackCount - 1);
			if (lastRow >= 0 && y >= roll._rowScreenY(lastRow) + roll._cfg.cellH * roll._zoomY()) {
				return maxLayer;
			}
		}
		return 0;
	}
	return Math.min(maxLayer, layer);
}

/** Rect marquee: clears first when additive is false, then selects every covered note (nothing is reported when the selection did not change). */
export function selectByRect(
	roll: Roll,
	tick1: number,
	layer1: number,
	tick2: number,
	layer2: number,
	additive: boolean,
): void {
	const tickStart = Math.min(tick1, tick2);
	const tickEnd = Math.max(tick1, tick2);
	const layerStart = Math.min(layer1, layer2);
	const layerEnd = Math.max(layer1, layer2);
	const next: Record<string, boolean> = additive ? { ...roll.selectedNotes } : {};
	for (const note of roll.notes) {
		if (!note.id) continue;
		if (note.tick >= tickStart && note.tick <= tickEnd && note.layer >= layerStart && note.layer <= layerEnd) {
			next[note.id] = true;
		}
	}
	const changed = !sameSelection(roll.selectedNotes, next);
	roll.selectedNotes = next;
	// Edge auto-scroll recomputes the marquee every frame, so an unchanged selection must not notify the app layer every frame
	if (changed) notifySelection(roll, additive);
}

function sameSelection(left: Record<string, boolean>, right: Record<string, boolean>): boolean {
	const leftKeys = Object.keys(left);
	if (leftKeys.length !== Object.keys(right).length) return false;
	for (const key of leftKeys) {
		if (!right[key]) return false;
	}
	return true;
}
