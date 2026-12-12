/**
 * Lyric clips: the sung words as timed blocks on an extra lane of the roll.
 *
 * A lyric is not a note and not a plain line of text: it occupies one lane, starts on a tick and
 * lasts until its own length runs out, so two lanes can show different lines at one instant. This
 * module is the value layer for that model, and every operation returns the new clip list together
 * with the list it replaced, which is the inverse a history step stores.
 *
 * Nothing here reaches a store, a DOM or a file. Lanes are definitions only; a clip names its lane
 * by index, exactly as the roll's row layout does, so dropping or reordering a lane remaps clips in
 * the caller rather than leaving them pointing at a different row.
 */

import { takeId } from '../song/song';

/** How many lyric lanes a document may hold, matching the reference editor's ceiling. */
export const LYRIC_LANE_LIMIT = 16;

/** Length a clip takes when its draft names none; the reference editor's default. */
export const LYRIC_DEFAULT_DURATION = 4;

/** Longest a clip may last, so a hand-edited file cannot hold one line forever. */
export const MAX_LYRIC_DURATION = 1_000_000;

/** One timed lyric block on a lane. */
export interface LyricClip {
	/** Session identity; a file re-mints it when the document loads. */
	id: number;
	/** Zero-based lyric lane index. */
	lane: number;
	/** First tick the line is up. */
	tick: number;
	/** Ticks the line stays up, always at least one. */
	duration: number;
	/** The words of this line, kept on one row of text. */
	text: string;
}

/** One extra row that holds lyric clips. */
export interface LyricLane {
	/** Stable identity while the document is open. */
	id: string;
	/** Name shown in the track panel. */
	name: string;
	/** NBS layer this row sits under, `null` for the default placement at the bottom. */
	after: number | null;
}

/** What a caller supplies to build a clip; identity and bounds are settled here. */
export interface LyricClipDraft {
	lane: number;
	tick: number;
	text?: string;
	duration?: number;
}

/** A pure edit: the new list and the list it replaced, ready to become one history step. */
export interface LyricEdit<T> {
	value: readonly T[];
	inverse: readonly T[];
}

export type LyricClipEdit = LyricEdit<LyricClip>;
export type LyricLaneEdit = LyricEdit<LyricLane>;

let nextLaneId = 1;

/** Builds a lane definition, naming the row and placing it under a layer. */
export function createLyricLane(name: string, after: number | null = null): LyricLane {
	nextLaneId += 1;
	return { id: `lyric-lane-${nextLaneId}`, name, after };
}

/** Builds one clip, minting its id and settling its position, length and words. */
export function createLyricClip(draft: LyricClipDraft): LyricClip {
	return {
		id: takeId(),
		lane: settleLane(draft.lane),
		tick: settleTick(draft.tick),
		duration: settleDuration(draft.duration),
		text: oneLine(draft.text ?? ''),
	};
}

/** Brings an older line-shaped value up to the clip shape without changing its identity. */
export function settleLyricClip(line: {
	id: number;
	tick: number;
	text: string;
	lane?: number;
	duration?: number;
}): LyricClip {
	return {
		id: line.id,
		lane: settleLane(line.lane),
		tick: settleTick(line.tick),
		duration: settleDuration(line.duration),
		text: oneLine(line.text),
	};
}

/** The clip list in the order the roll and a file expect: tick, then lane, then identity. */
export function sortLyricClips(clips: readonly LyricClip[]): LyricClip[] {
	return [...clips].sort((first, second) => {
		if (first.tick !== second.tick) return first.tick - second.tick;
		if (first.lane !== second.lane) return first.lane - second.lane;
		return first.id - second.id;
	});
}

/** Adds one clip as one edit; a draft on an occupied tick is still added, so callers own collisions. */
export function addLyricClip(clips: readonly LyricClip[], draft: LyricClipDraft): LyricClipEdit {
	return { value: sortLyricClips([...clips, createLyricClip(draft)]), inverse: clips };
}

/** Moves one clip in time, and to another lane when one is named. */
export function moveLyricClip(
	clips: readonly LyricClip[],
	id: number,
	tick: number,
	lane?: number,
): LyricClipEdit {
	const clip = clips.find((candidate) => candidate.id === id);
	if (!clip) return { value: clips, inverse: clips };
	const nextLane = lane === undefined ? clip.lane : settleLane(lane);
	const nextTick = settleTick(tick);
	if (nextLane === clip.lane && nextTick === clip.tick) return { value: clips, inverse: clips };
	const moved = { ...clip, tick: nextTick, lane: nextLane };
	return {
		value: sortLyricClips(clips.map((candidate) => (candidate.id === id ? moved : candidate))),
		inverse: clips,
	};
}

/** Trims one edge of a clip to a tick, keeping at least one tick of text on screen. */
export function trimLyricClip(
	clips: readonly LyricClip[],
	id: number,
	edge: 'start' | 'end',
	tick: number,
): LyricClipEdit {
	const clip = clips.find((candidate) => candidate.id === id);
	if (!clip) return { value: clips, inverse: clips };
	const end = clip.tick + clip.duration;
	const at = settleTick(tick);
	const next =
		edge === 'start'
			? { ...clip, tick: Math.min(at, end - 1), duration: end - Math.min(at, end - 1) }
			: { ...clip, duration: Math.max(at, clip.tick + 1) - clip.tick };
	if (next.tick === clip.tick && next.duration === clip.duration) {
		return { value: clips, inverse: clips };
	}
	return {
		value: sortLyricClips(clips.map((candidate) => (candidate.id === id ? next : candidate))),
		inverse: clips,
	};
}

/**
 * Splits one clip at a tick inside it; both halves keep the words, so a trim never loses a line.
 *
 * A tick on either edge changes nothing: a clip is already the smallest unit the model holds.
 */
export function splitLyricClip(
	clips: readonly LyricClip[],
	id: number,
	tick: number,
): LyricClipEdit {
	const clip = clips.find((candidate) => candidate.id === id);
	if (!clip) return { value: clips, inverse: clips };
	const at = settleTick(tick);
	const end = clip.tick + clip.duration;
	if (at <= clip.tick || at >= end) return { value: clips, inverse: clips };
	const first = { ...clip, duration: at - clip.tick };
	const second = { ...clip, id: takeId(), tick: at, duration: end - at };
	return {
		value: sortLyricClips(
			clips.flatMap((candidate) => (candidate.id === id ? [first, second] : [candidate])),
		),
		inverse: clips,
	};
}

/** Replaces the words of one clip; they stay on one row and are settled when a file is written. */
export function setLyricClipText(
	clips: readonly LyricClip[],
	id: number,
	text: string,
): LyricClipEdit {
	const clip = clips.find((candidate) => candidate.id === id);
	if (!clip) return { value: clips, inverse: clips };
	const words = oneLine(text);
	if (words === clip.text) return { value: clips, inverse: clips };
	return {
		value: clips.map((candidate) => (candidate.id === id ? { ...candidate, text: words } : candidate)),
		inverse: clips,
	};
}

/** Drops one clip; an id no clip holds leaves the list as it was. */
export function deleteLyricClip(clips: readonly LyricClip[], id: number): LyricClipEdit {
	const kept = clips.filter((clip) => clip.id !== id);
	if (kept.length === clips.length) return { value: clips, inverse: clips };
	return { value: kept, inverse: clips };
}

/** Drops every clip on one lane, which is what removing the lane itself does. */
export function deleteLyricClipsOnLane(
	clips: readonly LyricClip[],
	lane: number,
): LyricClipEdit {
	const kept = clips.filter((clip) => clip.lane !== lane);
	if (kept.length === clips.length) return { value: clips, inverse: clips };
	return { value: kept, inverse: clips };
}

/** Shifts clips after a lane is inserted (`delta` positive) or removed (negative). */
export function shiftLyricClipLanes(
	clips: readonly LyricClip[],
	fromLane: number,
	delta: number,
): LyricClipEdit {
	if (delta === 0) return { value: clips, inverse: clips };
	return {
		value: clips.map((clip) =>
			clip.lane >= fromLane ? { ...clip, lane: Math.max(0, clip.lane + delta) } : clip,
		),
		inverse: clips,
	};
}

/** The clip on one lane at a tick, preferring the one that started latest. */
export function clipAt(
	clips: readonly LyricClip[],
	tick: number,
	lane: number,
): LyricClip | undefined {
	let found: LyricClip | undefined;
	for (const clip of clips) {
		if (clip.lane !== lane) continue;
		if (clip.tick > tick || clip.tick + clip.duration <= tick) continue;
		if (!found || clip.tick >= found.tick) found = clip;
	}
	return found;
}

/** The text one lane shows at a tick, or an empty string when the line is silent there. */
export function lyricTextAt(clips: readonly LyricClip[], tick: number, lane: number): string {
	return clipAt(clips, tick, lane)?.text ?? '';
}

/** A whole tick from the song start; anything else lands on the nearest one. */
function settleTick(tick: number): number {
	return Number.isFinite(tick) ? Math.max(0, Math.round(tick)) : 0;
}

/** A length of at least one tick, capped so a bad file cannot hold a line forever. */
function settleDuration(duration: number | undefined): number {
	if (duration === undefined || !Number.isFinite(duration) || duration < 1) {
		return LYRIC_DEFAULT_DURATION;
	}
	return Math.min(MAX_LYRIC_DURATION, Math.round(duration));
}

/** A lane index is a whole number and never negative. */
function settleLane(lane: number | undefined): number {
	return lane !== undefined && Number.isFinite(lane) ? Math.max(0, Math.round(lane)) : 0;
}

/** A lyric line is one row of text; a pasted break becomes a space rather than a second line. */
function oneLine(text: string): string {
	return text.replace(/\s+/g, ' ');
}
