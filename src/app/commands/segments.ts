/**
 * Segment commands: name the passages of a long song and jump between them.
 *
 * A window is made from the selection or from the playhead to the song end, and the row under the
 * playhead is the target of rename, delete and the two jumps — an arranger parks the playhead in a
 * passage and works from there. Renaming itself is an inline field in the panel, so the command only
 * opens that row and the text never travels through a dialog.
 *
 * The thin helpers below are the panel's door to the same behaviour; a row action and a menu entry
 * therefore run one implementation, never two.
 */

import type { Segment } from '@/core/segments';
import { contentLength } from '@/core/song/song';
import { TICKS_PER_BEAT } from '@/core/song/time';
import { holdFollow } from '../follow';
import { t } from '../i18n';
import { seekTo } from '../playback';
import { song } from '../store/document';
import { selectedNotes } from '../store/selection';
import {
	activeSegment,
	appendSegment,
	dropSegment,
	requestSegmentRename,
	segments,
	updateSegmentName,
} from '../store/segments';
import { position } from '../store/transport';
import { defineCommands } from './index';

/** One bar of the open song; a window with no room to grow still gets this much. */
function barTicks(): number {
	return Math.max(1, song.value.timeSignature) * TICKS_PER_BEAT;
}

/** The tick window the selection covers, or `null` when nothing is selected. */
function selectionRange(): { startTick: number; endTick: number } | null {
	const ids = selectedNotes.value;
	let first = Number.POSITIVE_INFINITY;
	let last = Number.NEGATIVE_INFINITY;
	for (const note of song.value.notes) {
		if (!ids.has(note.id)) continue;
		first = Math.min(first, note.tick);
		last = Math.max(last, note.tick);
	}
	return first <= last ? { startTick: first, endTick: last + 1 } : null;
}

/** Last tick of the song, or one bar past the playhead when the playhead already sits at the end. */
function songEnd(): number {
	return Math.max(contentLength(song.value), position.value + barTicks());
}

/** Adds a window from a tick range, named after the list so two rows never read alike. */
function addSegment(startTick: number, endTick: number): void {
	appendSegment({ name: t('segment.defaultName', { index: segments.value.length + 1 }), startTick, endTick });
}

/** Parks the playhead on one tick, suspending follow like every other hand-made seek. */
function seekTick(tick: number): void {
	holdFollow();
	seekTo(tick);
}

/** A seek that follows the camera no further than its own tick, used by a row click. */
export function seekToSegment(id: number): void {
	const segment = segments.value.find((item) => item.id === id);
	if (segment) seekTick(segment.startTick);
}

/** Opens the inline rename of one row; `null` withdraws the request without storing anything. */
export function openSegmentRename(id: number | null): void {
	requestSegmentRename(id);
}

/** Stores a finished rename and closes the entry; an unchanged name is not a document edit. */
export function renameSegmentTo(id: number, name: string): void {
	const segment = segments.value.find((item) => item.id === id);
	if (segment && name.trim() !== segment.name) updateSegmentName(id, name);
	openSegmentRename(null);
}

/** Drops one row, whether the request came from the row itself or from the menu. */
export function deleteSegmentById(id: number): void {
	dropSegment(id);
}

/** The window under the playhead, the target every command here acts on. */
function segmentAtPlayhead(): Segment | null {
	return activeSegment.value;
}

export function registerSegmentCommands(): void {
	defineCommands([
		{
			id: 'segment.createFromSelection',
			labelKey: 'segment.createFromSelection',
			run() {
				const range = selectionRange();
				if (range) addSegment(range.startTick, range.endTick);
			},
			enabled: () => selectionRange() !== null,
		},
		{
			id: 'segment.createToEnd',
			labelKey: 'segment.createToEnd',
			run: () => addSegment(position.value, songEnd()),
		},
		{
			id: 'segment.rename',
			labelKey: 'segment.rename',
			run() {
				const segment = segmentAtPlayhead();
				if (segment) openSegmentRename(segment.id);
			},
			enabled: () => segmentAtPlayhead() !== null,
		},
		{
			id: 'segment.delete',
			labelKey: 'segment.delete',
			run() {
				const segment = segmentAtPlayhead();
				if (segment) deleteSegmentById(segment.id);
			},
			enabled: () => segmentAtPlayhead() !== null,
		},
		{
			id: 'segment.jumpStart',
			labelKey: 'segment.jumpStart',
			run() {
				const segment = segmentAtPlayhead();
				if (segment) seekTick(segment.startTick);
			},
			enabled: () => segmentAtPlayhead() !== null,
		},
		{
			id: 'segment.jumpEnd',
			labelKey: 'segment.jumpEnd',
			run() {
				const segment = segmentAtPlayhead();
				if (segment) seekTick(segment.endTick);
			},
			enabled: () => segmentAtPlayhead() !== null,
		},
	]);
}
