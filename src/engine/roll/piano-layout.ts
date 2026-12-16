/**
 * Layout of the piano window: where a tick and a key land on the canvas.
 *
 * The camera is the only source of geometry; every painting routine and hit test asks this module.
 * Nothing here reads the document, the DOM or the audio clock, so the mapping stays testable by
 * arithmetic alone and two surfaces can never disagree about where a row sits.
 */

import type { VolumeLevel } from '@/core/music/gain';
import type { ViewNote as Note, ViewSong as Song } from '@/core/tracks/view';
import { KEY_MAX, KEY_MIN } from '@/core/song/types';
import { contentLength, contentStart } from '@/core/song/song';
import { registerOf } from '@/core/music/register';

/** Width of the keyboard gutter. */
export const KEYBOARD_WIDTH = 54;
/** Height of the bar ruler above the grid. */
export const RULER_HEIGHT = 26;
/** Row height the window opens at. */
export const DEFAULT_ROW_HEIGHT = 16;
export const MIN_ROW_HEIGHT = 8;
export const MAX_ROW_HEIGHT = 40;
export const MIN_TICK_WIDTH = 0.5;
export const MAX_TICK_WIDTH = 48;

/** Grid densities the snap selector offers. */
export const GRID_STEPS = [1, 8, 16] as const;
/** Pitch classes the piano draws as black keys. */
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);
/** White key index of each pitch class, `-1` where the pitch class is black. */
const WHITE_INDEX_PC = [0, -1, 1, -1, 2, 3, -1, 4, -1, 5, -1, 6] as const;
/** White key a black key bar straddles: the one below it in the same octave. */
const BLACK_LOWER_WHITE: Readonly<Record<number, number | undefined>> = { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 };

/** Camera of the keyboard grid: tick across, MIDI key down. */
export interface PianoCamera {
	leftTick: number;
	topKey: number;
	pxPerTick: number;
	pxPerKey: number;
}

/** Canvas extent in CSS pixels. */
export interface SurfaceSize {
	width: number;
	height: number;
}

/** A rectangle in CSS pixels, screen space. */
export interface SurfaceRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** The face one key draws in the gutter: its top edge and its height. */
export interface KeyFace {
	y: number;
	h: number;
}

/** Notes bucketed by tick, plus the sorted ticks that hold any, for visible-range walks. */
export interface NoteIndex {
	byTick: Map<number, readonly Note[]>;
	ticks: readonly number[];
}

/** A vertical slice of the axis: the rows a register covers. */
export interface AxisSpan {
	readonly low: number;
	readonly high: number;
}

/** Buckets the song's notes by tick and keeps the ordered tick list the painters walk. */
export function buildIndex(song: Song): NoteIndex {
	const byTick = new Map<number, Note[]>();
	for (const note of song.notes) {
		const bucket = byTick.get(note.tick);
		if (bucket) bucket.push(note);
		else byTick.set(note.tick, [note]);
	}
	return { byTick, ticks: [...byTick.keys()].sort((a, b) => a - b) };
}

/** Walks only the indexed ticks inside a range, in ascending order. */
export function* visibleTicks(index: NoteIndex, first: number, last: number): Generator<number> {
	for (const tick of index.ticks) {
		if (tick < first) continue;
		if (tick > last) return;
		yield tick;
	}
}

/** A camera that frames the song — every note row, the negative region and the 5% side padding included. */
export function fitCamera(size: SurfaceSize, song: Song, bounds: AxisSpan): PianoCamera {
	const width = Math.max(1, size.width - KEYBOARD_WIDTH);
	const height = Math.max(1, size.height - RULER_HEIGHT);
	const startTick = Math.min(0, contentStart(song));
	const endTick = Math.max(startTick + 1, contentLength(song));
	const span = rowExtent(song, bounds);
	const rows = Math.max(1, span.high - span.low + 1);
	// The default row height applies while the song stays inside the register band; a song that
	// reaches further zooms out just enough to hold every note, readable floor or not.
	const pxPerKey = clamp(Math.min(DEFAULT_ROW_HEIGHT, height / rows), Math.min(MIN_ROW_HEIGHT, height / rows), MAX_ROW_HEIGHT);
	const topKey = span.high + (height - rows * pxPerKey) / (2 * pxPerKey);
	const ticks = Math.max(1, endTick - startTick);
	const padX = Math.max(8, width * 0.05);
	const pxPerTick = clamp((width - 2 * padX) / ticks, MIN_TICK_WIDTH, MAX_TICK_WIDTH);
	const leftTick = startTick - padX / pxPerTick;
	// A fit is already inside every limit, and the camera must hold the whole song even when that
	// means rows thinner than the interactive floor.
	return { leftTick, topKey, pxPerTick, pxPerKey };
}

/** Rows the song occupies: the register band widened by every note's own register. */
function rowExtent(song: Song, bounds: AxisSpan): AxisSpan {
	let low = bounds.low;
	let high = bounds.high;
	for (const note of song.notes) {
		const row = registerOf(song, note.instrument).rowOf(note);
		if (row < low) low = row;
		if (row > high) high = row;
	}
	return { low, high };
}

/** Holds the camera one viewport beyond the playable keys and the song's own extent, never further. */
export function clampCamera(camera: PianoCamera, size: SurfaceSize, song: Song): PianoCamera {
	const startTick = Math.min(0, contentStart(song));
	const contentEnd = Math.max(startTick + 1, contentLength(song));
	const width = Math.max(1, size.width - KEYBOARD_WIDTH);
	const height = Math.max(1, size.height - RULER_HEIGHT);
	const pxPerTick = clamp(camera.pxPerTick, MIN_TICK_WIDTH, MAX_TICK_WIDTH);
	const pxPerKey = clamp(camera.pxPerKey, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT);
	const tickSpan = width / pxPerTick;
	const keySpan = height / pxPerKey;
	// The view may travel one full window past each edge, so the content can be parked at the border
	// in any direction, and no further: an empty screen is the end of the range, not a new one.
	const firstTick = startTick - tickSpan;
	return {
		pxPerTick,
		pxPerKey,
		leftTick: clamp(camera.leftTick, firstTick, Math.max(firstTick, contentEnd)),
		topKey: clamp(camera.topKey, KEY_MIN, KEY_MAX + keySpan),
	};
}

/** Alpha a note block is filled at, read from its sensory volume level in three bands. */
export function volumeLevelAlpha(volumeLevel: VolumeLevel): number {
	if (volumeLevel < 0.5) return 0.55;
	if (volumeLevel < 0.85) return 0.78;
	return 1;
}

/** Pitch spelling: key 0 is MIDI A0, so the pitch class comes from key + 9. */
export function pitchClass(key: number): number {
	return (((key + 9) % 12) + 12) % 12;
}

export function isBlackKey(key: number): boolean {
	return BLACK_PITCH_CLASSES.has(pitchClass(key));
}

export function isCKey(key: number): boolean {
	return pitchClass(key) === 0;
}

export function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

export function rectBetween(x0: number, y0: number, x1: number, y1: number): SurfaceRect {
	return {
		x: Math.min(x0, x1),
		y: Math.min(y0, y1),
		width: Math.abs(x1 - x0),
		height: Math.abs(y1 - y0),
	};
}

/** Sets a canvas backbuffer to a CSS-pixel size at the current device ratio. */
export function sizeCanvas(canvas: HTMLCanvasElement, size: SurfaceSize, dpr: number): void {
	const pixelWidth = Math.max(1, Math.round(size.width * dpr));
	const pixelHeight = Math.max(1, Math.round(size.height * dpr));
	if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
	if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
	canvas.style.width = `${size.width}px`;
	canvas.style.height = `${size.height}px`;
}

/** Pointer position relative to one element's border box. */
export function pointOfElement(
	event: { clientX: number; clientY: number },
	element: HTMLElement,
): { x: number; y: number } {
	const bounds = element.getBoundingClientRect();
	return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

/** Width of the grid alone; the keyboard gutter is not part of it. */
export function gridWidth(size: SurfaceSize): number {
	return Math.max(1, size.width - KEYBOARD_WIDTH);
}

/** Height of the grid alone; the ruler is not part of it. */
export function gridHeight(size: SurfaceSize): number {
	return Math.max(1, size.height - RULER_HEIGHT);
}

/** Screen X of a tick. */
export function tickToX(camera: PianoCamera, tick: number): number {
	return KEYBOARD_WIDTH + (tick - camera.leftTick) * camera.pxPerTick;
}

/** Fractional tick under a screen X, the inverse of `tickToX`. */
export function xToTick(camera: PianoCamera, x: number): number {
	return camera.leftTick + (x - KEYBOARD_WIDTH) / camera.pxPerTick;
}

/** Screen Y of a key's top edge. */
export function keyToY(camera: PianoCamera, key: number): number {
	return RULER_HEIGHT + (camera.topKey - key) * camera.pxPerKey;
}

/** Fractional key under a screen Y, the inverse of `keyToY`. */
export function yToKey(camera: PianoCamera, y: number): number {
	return camera.topKey - (y - RULER_HEIGHT) / camera.pxPerKey;
}

/** One octave's seven white keys share a height, so the faces line up across octaves. */
export function whiteKeyHeight(camera: PianoCamera): number {
	return (12 * camera.pxPerKey) / 7;
}

/** Y of the C key's lower edge in the octave that contains `key`. */
export function octaveBottomY(camera: PianoCamera, key: number): number {
	return keyToY(camera, key - pitchClass(key)) + camera.pxPerKey;
}

/** The white key face containing `key`; black keys return their narrow bar. */
export function keyFaceRect(camera: PianoCamera, key: number): KeyFace {
	const index = WHITE_INDEX_PC[pitchClass(key)];
	const height = whiteKeyHeight(camera);
	if (index < 0) return keyBlackRect(camera, key);
	return { y: octaveBottomY(camera, key) - (index + 1) * height, h: height };
}

/** The black key bar straddling the boundary between two white keys. */
export function keyBlackRect(camera: PianoCamera, key: number): KeyFace {
	const height = whiteKeyHeight(camera) * 0.62;
	const lower = BLACK_LOWER_WHITE[pitchClass(key)];
	if (lower === undefined) {
		const center = keyToY(camera, key) + camera.pxPerKey / 2;
		return { y: center - height / 2, h: height };
	}
	const center = octaveBottomY(camera, key) - (lower + 1) * whiteKeyHeight(camera);
	return { y: center - height / 2, h: height };
}

/** Width the black key bars occupy in the gutter. */
export function blackKeyWidth(): number {
	return Math.round(KEYBOARD_WIDTH * 0.62);
}

/** Row-height zoom around a screen Y, keeping the pitch under the anchor fixed. */
export function zoomRowsAt(
	camera: PianoCamera,
	size: SurfaceSize,
	song: Song,
	next: number,
	anchorY: number,
): PianoCamera {
	const pxPerKey = clamp(next, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT);
	if (Math.abs(pxPerKey - camera.pxPerKey) < 0.0001) return camera;
	const key = yToKey(camera, anchorY);
	return clampCamera(
		{
			leftTick: camera.leftTick,
			pxPerTick: camera.pxPerTick,
			pxPerKey,
			topKey: key + (anchorY - RULER_HEIGHT) / pxPerKey,
		},
		size,
		song,
	);
}

/** Tick-density zoom around a screen X, keeping the tick under the anchor fixed. */
export function zoomTicksAt(
	camera: PianoCamera,
	size: SurfaceSize,
	song: Song,
	factor: number,
	anchorX: number,
): PianoCamera {
	const pxPerTick = clamp(camera.pxPerTick * factor, MIN_TICK_WIDTH, MAX_TICK_WIDTH);
	if (Math.abs(pxPerTick - camera.pxPerTick) < 0.0001) return camera;
	const tick = xToTick(camera, anchorX);
	return clampCamera(
		{
			topKey: camera.topKey,
			pxPerKey: camera.pxPerKey,
			pxPerTick,
			leftTick: tick - (anchorX - KEYBOARD_WIDTH) / pxPerTick,
		},
		size,
		song,
	);
}
