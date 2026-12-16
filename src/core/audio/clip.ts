/**
 * Audio clips: imported sound placed on an extra lane of the roll.
 *
 * An audio clip is not a note and not a lyric: it names a decoded buffer the session holds, starts
 * on a tick and lasts for its own length, so trimming and moving one never touches the song. This
 * module is the value layer for that model, and every clip operation returns the new list together
 * with the list it replaced, which is the inverse a history step stores.
 *
 * Nothing here reaches a store, an `AudioBuffer`, a DOM or a file. Lanes are definitions only; a
 * clip names its lane by index, exactly as the roll's row layout does, so a caller remaps clips
 * when a lane moves or disappears.
 */

import { takeId } from '../song/song';

/** How many audio lanes a document may hold, matching the reference editor's ceiling. */
export const AUDIO_LANE_LIMIT = 16;

/** Gain a clip takes when its draft names none; `1` plays the file as recorded. */
export const AUDIO_DEFAULT_GAIN = 1;

/** Loudest a clip may be; the reference editor's ceiling for a gain edit. */
export const MAX_AUDIO_GAIN = 2;

/** Longest a clip may last, so a hand-edited file cannot hold one sound forever. */
export const MAX_AUDIO_LENGTH = 1_000_000;

/** One decoded sound placed on an audio lane. */
export interface AudioClip {
	/** Session identity; a file re-mints it when the document loads. */
	id: number;
	/** Zero-based audio lane index. */
	lane: number;
	/** First tick the clip sounds at. */
	startTick: number;
	/** Ticks the clip lasts, always at least one. */
	lengthTicks: number;
	/** Key into the session's decoded buffers. */
	bufferId: string;
	/** Name shown inside the block, normally the imported file's name. */
	name: string;
	/** Linear playback trim, `0`–`2` with `1` unchanged; the editor's volume control maps sensory level through `gainFromVolumeLevel`. */
	gain: number;
	/** Whether this one clip is silenced independently of its lane. */
	muted: boolean;
}

/** One extra row that holds audio clips. */
export interface AudioLane {
	/** Stable identity while the document is open. */
	id: string;
	/** Name shown in the track panel. */
	name: string;
	/** NBS layer this row sits under, `null` for the default placement at the bottom. */
	after: number | null;
	/** Linear lane gain, `0`–`2` with `1` unchanged; mirrors the clip trim range. */
	gain: number;
	/** Whether every clip on the lane is silenced. */
	muted: boolean;
}

/** What a caller supplies to build a clip; identity and bounds are settled here. */
export interface AudioClipDraft {
	lane: number;
	startTick: number;
	lengthTicks?: number;
	bufferId: string;
	name?: string;
	gain?: number;
	muted?: boolean;
}

/** A pure edit: the new list and the list it replaced, ready to become one history step. */
export interface AudioEdit<T> {
	value: readonly T[];
	inverse: readonly T[];
}

export type AudioClipEdit = AudioEdit<AudioClip>;
export type AudioLaneEdit = AudioEdit<AudioLane>;

let nextLaneId = 1;

/** Builds a lane definition, naming the row and placing it under a layer. */
export function createAudioLane(name: string, after: number | null = null): AudioLane {
	nextLaneId += 1;
	return { id: `audio-lane-${nextLaneId}`, name, after, gain: AUDIO_DEFAULT_GAIN, muted: false };
}

/** Builds one clip, minting its id and settling its position, length, gain and mute. */
export function createAudioClip(draft: AudioClipDraft): AudioClip {
	return {
		id: takeId(),
		lane: settleLane(draft.lane),
		startTick: settleTick(draft.startTick),
		lengthTicks: settleLength(draft.lengthTicks),
		bufferId: draft.bufferId,
		name: oneLine(draft.name ?? ''),
		gain: settleGain(draft.gain),
		muted: draft.muted === true,
	};
}

/** Brings a value from an older shape up to the clip shape without changing its identity. */
export function settleAudioClip(clip: {
	id: number;
	bufferId?: string;
	lane?: number;
	startTick?: number;
	lengthTicks?: number;
	name?: string;
	gain?: number;
	muted?: boolean;
}): AudioClip {
	return {
		id: clip.id,
		lane: settleLane(clip.lane),
		startTick: settleTick(clip.startTick),
		lengthTicks: settleLength(clip.lengthTicks),
		bufferId: clip.bufferId ?? '',
		name: oneLine(clip.name ?? ''),
		gain: settleGain(clip.gain),
		muted: clip.muted === true,
	};
}

/** The clip list in the order the roll and a file expect: start, then lane, then identity. */
export function sortAudioClips(clips: readonly AudioClip[]): AudioClip[] {
	return [...clips].sort((first, second) => {
		if (first.startTick !== second.startTick) return first.startTick - second.startTick;
		if (first.lane !== second.lane) return first.lane - second.lane;
		return first.id - second.id;
	});
}

/** Adds one fresh clip as one edit. */
export function addAudioClip(
	clips: readonly AudioClip[],
	draft: AudioClipDraft,
): AudioClipEdit {
	return insertAudioClip(clips, createAudioClip(draft));
}

/** Adds a clip the caller already built, e.g. one whose identity it needs to select. */
export function insertAudioClip(
	clips: readonly AudioClip[],
	clip: AudioClip,
): AudioClipEdit {
	return { value: sortAudioClips([...clips, clip]), inverse: clips };
}

/** Moves one clip in time, and to another lane when one is named. */
export function moveAudioClip(
	clips: readonly AudioClip[],
	id: number,
	startTick: number,
	lane?: number,
): AudioClipEdit {
	const clip = clips.find((candidate) => candidate.id === id);
	if (!clip) return { value: clips, inverse: clips };
	const nextLane = lane === undefined ? clip.lane : settleLane(lane);
	const nextTick = settleTick(startTick);
	if (nextLane === clip.lane && nextTick === clip.startTick) {
		return { value: clips, inverse: clips };
	}
	const moved = { ...clip, startTick: nextTick, lane: nextLane };
	return {
		value: sortAudioClips(clips.map((candidate) => (candidate.id === id ? moved : candidate))),
		inverse: clips,
	};
}

/** Trims one edge of a clip to a tick, keeping at least one tick of sound on screen. */
export function trimAudioClip(
	clips: readonly AudioClip[],
	id: number,
	edge: 'start' | 'end',
	tick: number,
): AudioClipEdit {
	const clip = clips.find((candidate) => candidate.id === id);
	if (!clip) return { value: clips, inverse: clips };
	const end = clip.startTick + clip.lengthTicks;
	const at = settleTick(tick);
	const nextStart = Math.max(clip.startTick, Math.min(at, end - 1));
	const next =
		edge === 'start'
			? { ...clip, startTick: nextStart, lengthTicks: end - nextStart }
			: { ...clip, lengthTicks: Math.max(at, clip.startTick + 1) - clip.startTick };
	if (next.startTick === clip.startTick && next.lengthTicks === clip.lengthTicks) {
		return { value: clips, inverse: clips };
	}
	return {
		value: sortAudioClips(clips.map((candidate) => (candidate.id === id ? next : candidate))),
		inverse: clips,
	};
}

/** Replaces the gain of one clip, clamped to the range a file can carry. */
export function setAudioClipGain(
	clips: readonly AudioClip[],
	id: number,
	gain: number,
): AudioClipEdit {
	const clip = clips.find((candidate) => candidate.id === id);
	if (!clip) return { value: clips, inverse: clips };
	const next = settleGain(gain);
	if (next === clip.gain) return { value: clips, inverse: clips };
	return {
		value: clips.map((candidate) => (candidate.id === id ? { ...candidate, gain: next } : candidate)),
		inverse: clips,
	};
}

/** Silences or restores one clip without touching its lane. */
export function setAudioClipMuted(
	clips: readonly AudioClip[],
	id: number,
	muted: boolean,
): AudioClipEdit {
	const clip = clips.find((candidate) => candidate.id === id);
	if (!clip) return { value: clips, inverse: clips };
	if (clip.muted === muted) return { value: clips, inverse: clips };
	return {
		value: clips.map((candidate) =>
			candidate.id === id ? { ...candidate, muted } : candidate,
		),
		inverse: clips,
	};
}

/** Drops one clip; an id no clip holds leaves the list as it was. */
export function deleteAudioClip(clips: readonly AudioClip[], id: number): AudioClipEdit {
	const kept = clips.filter((clip) => clip.id !== id);
	if (kept.length === clips.length) return { value: clips, inverse: clips };
	return { value: kept, inverse: clips };
}

/** Drops every clip on one lane, which is what removing the lane itself does. */
export function deleteAudioClipsOnLane(
	clips: readonly AudioClip[],
	lane: number,
): AudioClipEdit {
	const kept = clips.filter((clip) => clip.lane !== lane);
	if (kept.length === clips.length) return { value: clips, inverse: clips };
	return { value: kept, inverse: clips };
}

/** Shifts clips after a lane is inserted (`delta` positive) or removed (negative). */
export function shiftAudioClipLanes(
	clips: readonly AudioClip[],
	fromLane: number,
	delta: number,
): AudioClipEdit {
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
	clips: readonly AudioClip[],
	tick: number,
	lane: number,
): AudioClip | undefined {
	let found: AudioClip | undefined;
	for (const clip of clips) {
		if (clip.lane !== lane) continue;
		if (clip.startTick > tick || clip.startTick + clip.lengthTicks <= tick) continue;
		if (!found || clip.startTick >= found.startTick) found = clip;
	}
	return found;
}

/** A whole tick, positive or negative; anything else lands on the nearest one. */
function settleTick(tick: number | undefined): number {
	return tick !== undefined && Number.isFinite(tick) ? Math.round(tick) : 0;
}

/** A length of at least one tick, capped so a bad file cannot hold a sound forever. */
function settleLength(length: number | undefined): number {
	if (length === undefined || !Number.isFinite(length) || length < 1) return 1;
	return Math.min(MAX_AUDIO_LENGTH, Math.round(length));
}

/** A lane index is a whole number and never negative. */
function settleLane(lane: number | undefined): number {
	return lane !== undefined && Number.isFinite(lane) ? Math.max(0, Math.round(lane)) : 0;
}

/** A gain stays inside the file range; a missing value means unchanged. */
function settleGain(gain: number | undefined): number {
	if (gain === undefined || !Number.isFinite(gain)) return AUDIO_DEFAULT_GAIN;
	return Math.max(0, Math.min(MAX_AUDIO_GAIN, gain));
}

/** A clip name is one row of text; a pasted break becomes a space rather than a second line. */
function oneLine(name: string): string {
	return name.replace(/\s+/g, ' ').trim();
}
