/**
 * Public entry of the segment model: the song round trip and the persisted window list.
 *
 * The scene itself — its lanes, clips, the queries over them and every edit — lives in `scene.ts`.
 * This file owns what crosses the model's boundary: capture and compose between a scene and a song,
 * and the lighter `Segment` windows a project file stores. Every public scene name is re-exported
 * here, so callers keep one entry to import from.
 *
 * Everything is pure and DOM-free: a surface may paint a scene, a file may store one and a probe may
 * exercise one without a store or a canvas existing.
 */

import { takeId } from '../song/song';
import { PAN_CENTER, VELOCITY_MAX, type Layer, type Note, type Song } from '../song/types';
import {
	MAX_VOLUME,
	MIN_SEGMENT_TICKS,
	clampVolume,
	clipEnd,
	clipsInLane,
	createLane,
	nextLaneId,
	sceneChange,
	sortClips,
	visibleNotes,
	whole,
	type SegmentChange,
} from './scene';
import type {
	Segment,
	SegmentClip,
	SegmentDraft,
	SegmentLane,
	SegmentNote,
	SegmentRange,
	SegmentScene,
} from './types';

/** Gap that breaks captured orphans into separate clips, in ticks. */
const ORPHAN_GAP_TICKS = 32;

/** What capture needs from outside the song: the channel and voice a layer was imported on. */
export interface SegmentCaptureContext {
	/** Song layer → MIDI channel, when the song was split by channel rather than by layer. */
	channelOf?: Readonly<Record<number, number>>;
	/** Song layer → voice inside its channel, when two lanes share one channel. */
	voiceOf?: Readonly<Record<number, number>>;
}

/**
 * Re-homes every note of the song into the clip that owns its tick and lane.
 *
 * A note lands on the lane its song layer belongs to — by layer set first, then by single layer, then
 * by channel and voice — so a merged lane keeps several layers and a channel-split song keeps its
 * voices apart.
 *
 * A note no clip covers becomes material of its own: a lone untouched clip grows to take it,
 * otherwise it joins nearby orphans in a new clip on a lane with room.
 */
export function capture(
	scene: SegmentScene,
	song: Song,
	context: SegmentCaptureContext = {},
): SegmentChange {
	const homes = new Map<number, SegmentNote[]>();
	for (const clip of scene.clips) homes.set(clip.id, []);
	const orphans: Note[] = [];
	for (const note of song.notes) {
		const home = homeClip(scene, note, context);
		if (home === null) {
			orphans.push(note);
			continue;
		}
		homes.get(home.id)?.push(capturedNote(note, home.start));
	}
	const clips = scene.clips.map((clip) => ({ ...clip, notes: homes.get(clip.id) ?? [] }));
	return sceneChange(scene, placeOrphans(scene, clips, orphans));
}

/** What compose answers: the song it wrote, the scene with its lane bookkeeping synced, and the
 * ownership maps a caller needs to keep lanes attached to layers across a re-entry. */
export interface SegmentComposition {
	/** The song with the composed notes, the layers it needed and the lane mute applied. */
	song: Song;
	/** The scene with every lane's layer references synced to the layers the song now has. */
	scene: SegmentScene;
	/** Song layers each lane owns, by lane index; empty for a lane with no material. */
	laneLayers: number[][];
	/** Song layer → MIDI channel, for the lanes that carry one. */
	channels: Record<number, number>;
	/** Song layers the soloed lanes own, in lane order. */
	soloLayers: number[];
	/** `lane:relativeLayer` keys of the material a partially muted lane silences. */
	mutedLayers: Record<string, true>;
}

/**
 * Writes the scene's clips back into the song as notes, layers and lane state.
 *
 * Each lane owns a block of song layers, taken in lane order and sized by the distinct layers its
 * material uses, so the same scene always composes the same way. A note sounds at `start + offset`,
 * material past the clip end is clipped, and a slot two overlapping clips claim keeps the later
 * clip's note.
 *
 * Mute and solo reach the song as the owned layers' lock, the lane volume as their volume, and a
 * partially muted lane keeps the per-layer locks it found. The input song is never mutated; the
 * answer is the document the caller commits.
 */
export function compose(scene: SegmentScene, song: Song): SegmentComposition {
	const layers = song.layers.map((layer) => ({ ...layer }));
	const anySolo = scene.lanes.some((lane) => lane.solo && lane.special === undefined);
	const laneLayers: number[][] = [];
	const laneMaps: Record<number, number>[] = [];
	const owners: number[] = [];
	const slots = new Map<string, Note>();
	const channels: Record<number, number> = {};
	let base = 0;
	for (let index = 0; index < scene.lanes.length; index += 1) {
		const lane = scene.lanes[index];
		laneLayers[index] = [];
		laneMaps[index] = {};
		if (lane.special !== undefined) continue;
		const relative = relativeLayers(scene, index);
		const rangeStart = base;
		relative.forEach((layer, offset) => {
			laneMaps[index][layer] = rangeStart + offset;
			owners[rangeStart + offset] = index;
		});
		laneLayers[index] = relative.map((_, offset) => rangeStart + offset);
		const channel = lane.channel;
		if (channel !== undefined) {
			for (const layerIndex of laneLayers[index]) channels[layerIndex] = channel;
		}
		writeLaneNotes(scene, index, laneMaps[index], rangeStart, slots);
		base += relative.length;
	}
	while (layers.length < Math.max(1, base)) {
		const index = layers.length;
		const owner = owners[index];
		const lane = owner === undefined ? undefined : scene.lanes[owner];
		layers.push({
			id: takeId(),
			name: lane !== undefined && lane.name !== '' ? lane.name : `Layer ${index + 1}`,
			volume: clampVolume(lane?.volume ?? MAX_VOLUME),
			pan: PAN_CENTER,
			locked: false,
		});
	}
	const lanes = scene.lanes.map((lane, index) =>
		lane.special === undefined
			? syncedLane(lane, laneMaps[index], laneLayers[index], layers)
			: lane,
	);
	const soloLayers = applyLaneState(lanes, laneLayers, anySolo, base, layers);
	const mutedLayers = relativeMutes(lanes, laneMaps, layers);
	return {
		song: { ...song, notes: [...slots.values()], layers },
		scene: { ...scene, lanes },
		laneLayers,
		channels,
		soloLayers,
		mutedLayers,
	};
}

/** The distinct layers a lane's material uses, ascending, in the numbers compose maps. */
function relativeLayers(scene: SegmentScene, lane: number): number[] {
	const used = new Set<number>();
	for (const clip of scene.clips) {
		if (clip.lane !== lane) continue;
		for (const note of clip.notes) used.add(whole(note.layer));
	}
	return [...used].sort((a, b) => a - b);
}

/** Writes the notes a lane's clips show into the composed slots, later clips covering earlier. */
function writeLaneNotes(
	scene: SegmentScene,
	lane: number,
	map: Record<number, number>,
	rangeStart: number,
	slots: Map<string, Note>,
): void {
	for (const clip of clipsInLane(scene, lane)) {
		for (const note of visibleNotes(clip)) {
			const tick = Math.max(0, Math.floor(clip.start + note.offset));
			const layer = map[whole(note.layer)] ?? rangeStart;
			slots.set(`${tick}:${layer}`, composedNote(note, tick, layer));
		}
	}
}

/** One clip note as the song's note, minting the identity the document model asks for. */
function composedNote(note: SegmentNote, tick: number, layer: number): Note {
	return {
		id: takeId(),
		tick,
		layer,
		instrument: note.instrument,
		key: note.key,
		velocity: Number.isFinite(note.velocity) ? note.velocity : VELOCITY_MAX,
		pan: Number.isFinite(note.pan) ? note.pan : PAN_CENTER,
		detune: Number.isFinite(note.detune) ? note.detune : 0,
	};
}

/** A lane with its layer references moved onto the layer block compose just gave it. */
function syncedLane(
	lane: SegmentLane,
	map: Record<number, number>,
	range: readonly number[],
	layers: readonly Layer[],
): SegmentLane {
	const next: SegmentLane = { ...lane };
	if (lane.layerKey !== undefined) {
		const key = map[lane.layerKey];
		if (key !== undefined) next.layerKey = key;
	}
	if (lane.layerKeys !== undefined) {
		next.layerKeys = lane.layerKeys
			.map((key) => map[key])
			.filter((key): key is number => key !== undefined);
	}
	const ids = range
		.map((index) => layers[index]?.id)
		.filter((id): id is number => id !== undefined);
	if (ids.length > 0) next.layerIds = ids;
	else delete next.layerIds;
	return next;
}

/** Writes lane mute, solo and volume onto the layers each lane owns, and answers the solo set. */
function applyLaneState(
	lanes: readonly SegmentLane[],
	laneLayers: readonly number[][],
	anySolo: boolean,
	base: number,
	layers: Layer[],
): number[] {
	const soloLayers: number[] = [];
	for (let index = 0; index < lanes.length; index += 1) {
		const lane = lanes[index];
		if (lane.special !== undefined) continue;
		const keepLocks = lane.partialMute === true && !lane.muted;
		const keepVolume = lane.partialVolume === true;
		const locked = lane.muted || (anySolo && !lane.solo);
		const volume = clampVolume(lane.volume);
		for (const layerIndex of laneLayers[index]) {
			const layer = layers[layerIndex];
			if (layer === undefined) continue;
			if (!keepLocks) layer.locked = locked;
			if (!keepVolume) layer.volume = volume;
			if (lane.solo) soloLayers.push(layerIndex);
		}
	}
	for (let index = base; index < layers.length; index += 1) layers[index].locked = false;
	return soloLayers;
}

/** The relative layers a partially muted lane found silenced in the song, keyed `lane:layer`. */
function relativeMutes(
	lanes: readonly SegmentLane[],
	laneMaps: readonly Record<number, number>[],
	layers: readonly Layer[],
): Record<string, true> {
	const muted: Record<string, true> = {};
	for (let index = 0; index < lanes.length; index += 1) {
		const lane = lanes[index];
		if (lane.partialMute !== true || lane.muted) continue;
		const map = laneMaps[index];
		for (const key of Object.keys(map)) {
			const layer = layers[map[Number(key)]];
			if (layer !== undefined && layer.locked) muted[`${index}:${key}`] = true;
		}
	}
	return muted;
}

/** The clip whose window covers a note and whose lane owns the note's layer. */
function homeClip(
	scene: SegmentScene,
	note: Note,
	context: SegmentCaptureContext,
): SegmentClip | null {
	const layer = whole(note.layer);
	const channel = context.channelOf?.[layer];
	const voice = context.voiceOf?.[layer];
	let fallback: SegmentClip | null = null;
	let channelFallback: SegmentClip | null = null;
	for (const clip of sortClips(scene.clips)) {
		if (note.tick < clip.start || note.tick >= clipEnd(clip)) continue;
		const lane = scene.lanes[clip.lane];
		if (lane === undefined || lane.special !== undefined) continue;
		if (fallback === null && voicesAgree(lane.voice, voice)) fallback = clip;
		if (lane.layerKeys !== undefined) {
			if (lane.layerKeys.includes(layer)) return clip;
			continue;
		}
		if (lane.layerKey !== undefined) {
			if (lane.layerKey === layer) return clip;
			continue;
		}
		if (channel === undefined || lane.channel !== channel) continue;
		if (!voicesAgree(lane.voice, voice)) {
			channelFallback ??= clip;
			continue;
		}
		return clip;
	}
	return channelFallback ?? fallback;
}

/** Whether a lane and a note can belong together on voice evidence; missing evidence agrees. */
function voicesAgree(laneVoice: number | undefined, noteVoice: number | undefined): boolean {
	return laneVoice === undefined || noteVoice === undefined || laneVoice === noteVoice;
}

/** One song note as clip material positioned from a clip start. */
function capturedNote(note: Note, start: number): SegmentNote {
	return {
		offset: note.tick - start,
		layer: whole(note.layer),
		instrument: note.instrument,
		key: note.key,
		velocity: Number.isFinite(note.velocity) ? note.velocity : VELOCITY_MAX,
		pan: Number.isFinite(note.pan) ? note.pan : PAN_CENTER,
		detune: Number.isFinite(note.detune) ? note.detune : 0,
	};
}

/** Notes no clip covered: a lone untouched clip takes them, otherwise they become new clips. */
function placeOrphans(
	scene: SegmentScene,
	clips: SegmentClip[],
	orphans: readonly Note[],
): SegmentScene {
	if (orphans.length === 0) return { ...scene, clips };
	if (clips.length === 1 && !scene.edited) return growLoneClip(scene, clips[0], orphans);
	return clusterOrphans(scene, clips, orphans);
}

/** Extends the single default clip to cover the orphans and takes their material. */
function growLoneClip(
	scene: SegmentScene,
	clip: SegmentClip,
	orphans: readonly Note[],
): SegmentScene {
	let end = clipEnd(clip);
	for (const note of orphans) end = Math.max(end, note.tick + 1);
	const length = Math.max(MIN_SEGMENT_TICKS, end - clip.start);
	const notes = [...clip.notes, ...orphans.map((note) => capturedNote(note, clip.start))];
	return { ...scene, clips: [{ ...clip, length, notes }] };
}

/** Groups orphans closer than the gap into clips, each on the first lane with room. */
function clusterOrphans(
	scene: SegmentScene,
	clips: SegmentClip[],
	orphans: readonly Note[],
): SegmentScene {
	const lanes = [...scene.lanes];
	const nextClips = [...clips];
	let nextId = scene.nextId;
	let nextLane = nextLaneId(scene);
	for (const cluster of orphanClusters(orphans)) {
		const start = cluster.start;
		const length = Math.max(MIN_SEGMENT_TICKS, cluster.end - start);
		let lane = 0;
		while (lane < lanes.length && laneTaken(nextClips, lanes, lane, start, start + length)) lane += 1;
		if (lane >= lanes.length) lanes.push(createLane(lanes.length, { id: nextLane++ }));
		const clip: SegmentClip = {
			id: nextId++,
			lane,
			name: `Segment ${nextClips.length + 1}`,
			start,
			length,
			notes: cluster.notes.map((note) => capturedNote(note, start)),
		};
		nextClips.push(clip);
	}
	return { ...scene, lanes, clips: nextClips, nextId };
}

/** Runs of orphans separated by less than the gap, in tick order, each with its span. */
function orphanClusters(
	orphans: readonly Note[],
): { start: number; end: number; notes: Note[] }[] {
	const groups: { start: number; end: number; notes: Note[] }[] = [];
	for (const note of [...orphans].sort((a, b) => a.tick - b.tick)) {
		const last = groups[groups.length - 1];
		if (last !== undefined && note.tick - last.end <= ORPHAN_GAP_TICKS) {
			last.notes.push(note);
			last.end = Math.max(last.end, note.tick + 1);
			continue;
		}
		groups.push({ start: note.tick, end: note.tick + 1, notes: [note] });
	}
	return groups;
}

/** Whether a window on a lane would land on a clip already there, or on a special row. */
function laneTaken(
	clips: readonly SegmentClip[],
	lanes: readonly SegmentLane[],
	lane: number,
	start: number,
	end: number,
): boolean {
	if (lanes[lane]?.special !== undefined) return true;
	return clips.some(
		(clip) => clip.lane === lane && start < clipEnd(clip) && end > clip.start,
	);
}

/** A new list plus the window that was added to it. */
export interface SegmentCreation {
	segments: Segment[];
	segment: Segment;
}

/** Turns any requested range into a legal window: whole ticks, no negative start, start < end. */
export function clampSegmentRange(range: SegmentRange): SegmentRange {
	const startTick = Math.max(0, whole(range.startTick));
	return { startTick, endTick: Math.max(startTick + MIN_SEGMENT_TICKS, whole(range.endTick)) };
}

/** In start order, ties broken by length and then id, so one list always sorts the same way. */
export function sortSegments(segments: readonly Segment[]): Segment[] {
	return [...segments].sort(
		(a, b) => a.startTick - b.startTick || a.endTick - b.endTick || a.id - b.id,
	);
}

/** Highest id in use plus one, so a window loaded from a file never collides with a new one. */
export function nextSegmentId(segments: readonly Segment[]): number {
	let highest = 0;
	for (const segment of segments) if (segment.id > highest) highest = segment.id;
	return highest + 1;
}

/** Adds a clamped, identified window and returns the new list together with it. */
export function createSegment(segments: readonly Segment[], draft: SegmentDraft): SegmentCreation {
	const range = clampSegmentRange(draft);
	const segment: Segment = {
		id: nextSegmentId(segments),
		name: draft.name?.trim() ?? '',
		startTick: range.startTick,
		endTick: range.endTick,
	};
	if (draft.color !== undefined) segment.color = draft.color;
	return { segments: sortSegments([...segments, segment]), segment };
}

/** Sets the name of one window; the text is trimmed and an empty name is kept as asked. */
export function renameSegment(segments: readonly Segment[], id: number, name: string): Segment[] {
	return segments.map((segment) => (segment.id === id ? { ...segment, name: name.trim() } : segment));
}

/** Moves one window's bounds, clamped, and leaves every other window and every note untouched. */
export function retimeSegment(
	segments: readonly Segment[],
	id: number,
	range: SegmentRange,
): Segment[] {
	const clamped = clampSegmentRange(range);
	return sortSegments(
		segments.map((segment) =>
			segment.id === id ? { ...segment, startTick: clamped.startTick, endTick: clamped.endTick } : segment,
		),
	);
}

/** Drops one window; ids of the others are kept, so nothing already on screen has to be relabelled. */
export function removeSegment(segments: readonly Segment[], id: number): Segment[] {
	return segments.filter((segment) => segment.id !== id);
}

/**
 * The window a tick falls in, or `null` between windows.
 *
 * Overlapping windows resolve the same way everywhere: the one that starts latest wins, and between
 * two windows with one start the shorter one does, so a nested window stays addressable.
 */
export function segmentAt(segments: readonly Segment[], tick: number): Segment | null {
	let found: Segment | null = null;
	for (const segment of segments) {
		if (tick < segment.startTick || tick >= segment.endTick) continue;
		if (found === null || startsLater(segment, found)) found = segment;
	}
	return found;
}

/**
 * The windows an inclusive tick span shows, in start order and clipped to it.
 *
 * A caller that paints or lists a viewport thus receives windows that all overlap it and none that
 * runs past it; the returned windows are copies when they were clipped, so the caller's own list
 * keeps its true bounds.
 */
export function segmentsInRange(
	segments: readonly Segment[],
	firstTick: number,
	lastTick: number,
): Segment[] {
	const first = Math.min(firstTick, lastTick);
	const last = Math.max(firstTick, lastTick) + 1;
	const visible: Segment[] = [];
	for (const segment of sortSegments(segments)) {
		const startTick = Math.max(segment.startTick, first);
		const endTick = Math.min(segment.endTick, last);
		if (endTick <= startTick) continue;
		const clipped = startTick !== segment.startTick || endTick !== segment.endTick;
		visible.push(clipped ? { ...segment, startTick, endTick } : segment);
	}
	return visible;
}

/** Whether one window starts after the other, the shorter winning when both start together. */
function startsLater(candidate: Segment, current: Segment): boolean {
	if (candidate.startTick !== current.startTick) return candidate.startTick > current.startTick;
	return candidate.endTick < current.endTick;
}

export {
	LANE_COLORS,
	DEFAULT_LANE_HEIGHT,
	MIN_LANE_HEIGHT,
	MAX_LANE_HEIGHT,
	MIN_SCENE_TICKS,
	applySegmentOp,
	emptyScene,
	createLane,
	laneColorAt,
	addLane,
	normaliseScene,
	followSongEnd,
	sceneEnd,
	clipEnd,
	noteTick,
	visibleNotes,
	clipById,
	clipAt,
	sortClips,
	clipsInLane,
	laneOverlaps,
	laneIsSpecial,
	laneLayerIndexes,
	renameLane,
	setLaneVolume,
	setLaneHeight,
	setLaneColor,
	toggleLaneMute,
	toggleLaneSolo,
	moveClip,
	trimClip,
	splitClip,
	mergeClips,
	mergeAllClips,
	removeClips,
	copyClip,
	pasteClip,
} from './scene';
export type { SegmentEdge, SegmentOp, SegmentChange } from './scene';
