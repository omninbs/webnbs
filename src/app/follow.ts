/**
 * Programmatic camera moves: framing a document when it arrives, and keeping the playhead in view.
 *
 * The camera belongs to the viewport store, but only this module decides when something other than
 * the pointer moves it — a freshly loaded document is framed once on whichever surface is mounted,
 * and the roll's view pages forward when the playhead leaves the visible tick span. Any hand-made
 * pan, zoom or seek suspends following for a moment, so the view never fights the pointer.
 *
 * `holdFollow` is the only way to suspend following, and `setRollViewport` is the only report of
 * the roll's extent: both the follow window and a fit measure against it.
 */

import { effect } from '@preact/signals';
import { contentLength } from '@/core/song/song';
import { KEY_MAX, KEY_MIN, type Song } from '@/core/song/types';
import { fitCamera, contentRect, type ContentBounds, type Size } from '@/engine/roll';
import { song } from './store/document';
import { followPlayhead, playing, position } from './store/transport';
import { camera, frameGrid, rollViewport, setCamera } from './store/viewport';
import { viewMode } from './store/viewmode';

/** How long a hand-made camera move or seek suspends following, in milliseconds. */
const HOLD_MS = 1500;

/** Share of the visible span the playhead is placed at when the view pages forward. */
const LEAD_SHARE = 0.1;

/** Key range an empty document frames: two octaves around C4, so a new song still reads as pitch. */
const EMPTY_KEY_RANGE = { bottomKey: 27, topKey: 51 } as const;

let holdUntil = 0;
let framed = false;

/** Suspends following for a moment; every pan, zoom and seek by hand calls this. */
export function holdFollow(): void {
	holdUntil = performance.now() + HOLD_MS;
}

/**
 * Frames the surface on screen: its length across, its used pitch or layer range down.
 *
 * Every load path calls this once the new song is in the document, and the first size report calls
 * it for the document already open at boot. It does nothing before that surface has a size, so the
 * caller may fire it in any order.
 */
export function frameSong(): void {
	if (viewMode.value === 'piano') frameRoll();
	else frameGrid();
}

/** Frames the roll on the key range its notes use, centred, so an empty song still reads as pitch. */
function frameRoll(): void {
	const size = rollViewport.value;
	if (size.width <= 0 || size.height <= 0) return;
	setCamera(fitCamera(size, contentBounds(song.value)));
}

/** Records the surface extent the follow window and the fit command measure against. */
export function setRollViewport(size: Size): void {
	rollViewport.value = size;
	if (framed || size.width <= 0 || size.height <= 0) return;
	framed = true;
	frameSong();
}

/** Starts following the playhead; returns the disposer for the component that mounted the surface. */
export function startCameraFollow(): () => void {
	return effect(() => {
		const tick = position.value;
		if (!playing.value || !followPlayhead.value || performance.now() < holdUntil) return;
		const view = camera.value;
		const span = contentRect(rollViewport.value).width / view.pxPerTick;
		if (span <= 0) return;
		if (tick >= view.leftTick && tick < view.leftTick + span) return;
		const left = clampLeft(tick - span * LEAD_SHARE, span);
		if (left !== view.leftTick) setCamera({ leftTick: left });
	});
}

/** Pins a left tick to the document, so following stops at the last screenful instead of the end. */
function clampLeft(left: number, span: number): number {
	const last = Math.max(0, contentLength(song.value) - span);
	return Math.max(0, Math.min(left, last));
}

/** The extent a fit frames: the document length and the key range its notes use, with a fallback. */
function contentBounds(song: Song): ContentBounds {
	let bottomKey = KEY_MAX;
	let topKey = KEY_MIN;
	for (const note of song.notes) {
		bottomKey = Math.min(bottomKey, note.key);
		topKey = Math.max(topKey, note.key);
	}
	const empty = song.notes.length === 0;
	return {
		ticks: Math.max(1, contentLength(song)),
		bottomKey: empty ? EMPTY_KEY_RANGE.bottomKey : bottomKey,
		topKey: empty ? EMPTY_KEY_RANGE.topKey : topKey,
	};
}
