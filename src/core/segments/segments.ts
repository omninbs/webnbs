/**
 * The segment scene: lanes of clips, and the round trip between a scene and a song.
 *
 * A scene is replaced, never edited in place: every mutator takes the scene it saw and answers with
 * the new scene plus the operation that restores the one it replaced, so one gesture becomes one
 * history step. Capture turns a song's notes into clip material and compose turns material back into
 * notes; a note keeps its offset from the clip start across a move, a split and a trim, and material
 * past the clip end is clipped rather than kept alive by the clip.
 *
 * Clips on one lane may overlap and may leave gaps: a later clip covers an earlier one on the same
 * tick and layer, and a gap simply plays nothing. The window operations at the end of the file are
 * the lighter, persisted shape a project file stores.
 */

import { contentLength, lastTick, takeId } from '../song/song';
import { PAN_CENTER, VELOCITY_MAX, type Layer, type Note, type Song } from '../song/types';
import type {
	Segment,
	SegmentClip,
	SegmentClipboard,
	SegmentDraft,
	SegmentLane,
	SegmentNote,
	SegmentRange,
	SegmentScene,
} from './types';

/** Preset lane colours, cycled by lane index when a lane carries none. */
export const LANE_COLORS = [
	'#e94b5a',
	'#f0a03c',
	'#e8d44d',
	'#7ac74f',
	'#38c9b0',
	'#4fc3f7',
	'#5b8def',
	'#a06be0',
	'#e06bd2',
	'#8d9aa5',
];

/** Row height a new lane starts at, in pixels. */
export const DEFAULT_LANE_HEIGHT = 52;
/** Shortest and tallest a lane row may be dragged, in pixels. */
export const MIN_LANE_HEIGHT = 24;
export const MAX_LANE_HEIGHT = 180;
/** Length a scene shows at least, so an empty song still leaves room to drop a clip. */
export const MIN_SCENE_TICKS = 64;

/** Shortest window a segment or a clip keeps; a shorter request becomes this wide. */
const MIN_SEGMENT_TICKS = 1;
/** Gap that breaks captured orphans into separate clips, in ticks. */
const ORPHAN_GAP_TICKS = 32;
/** Lane volume runs `0`–`100`, the scale a song layer uses. */
const MAX_VOLUME = 100;
/** A colour a canvas can paint as given: six hex digits behind a hash. */
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** What one edge of a clip a trim moves. */
export type SegmentEdge = 'start' | 'end';

/** One change to a scene: the half it replaces, so applying it can describe the half before. */
export type SegmentOp =
	| { kind: 'set-lanes'; lanes: readonly SegmentLane[] }
	| { kind: 'set-scene'; scene: SegmentScene };

/** What a scene mutator answers: the new value and the operation that restores the one it replaced. */
export interface SegmentChange {
	value: SegmentScene;
	inverse: SegmentOp;
}

/** Applies one scene operation; a lane edit inverts to the lane list it saw and so on. */
export function applySegmentOp(scene: SegmentScene, op: SegmentOp): SegmentChange {
	if (op.kind === 'set-lanes') {
		if (op.lanes === scene.lanes) return { value: scene, inverse: op };
		const lanes = [...op.lanes];
		return { value: { ...scene, lanes }, inverse: { kind: 'set-lanes', lanes: scene.lanes } };
	}
	if (op.scene === scene) return { value: scene, inverse: op };
	return { value: op.scene, inverse: { kind: 'set-scene', scene } };
}

/** A scene with one empty lane and no clips, the state the 片段 view opens in. */
export function emptyScene(): SegmentScene {
	return { lanes: [createLane(0)], clips: [], nextId: 1, edited: false };
}

/** A new lane with the id and colour its position implies, before any field a caller overrides. */
export function createLane(index: number, init: Partial<SegmentLane> = {}): SegmentLane {
	return {
		id: index + 1,
		name: '',
		muted: false,
		solo: false,
		volume: MAX_VOLUME,
		height: DEFAULT_LANE_HEIGHT,
		color: laneColorAt(undefined, index),
		...init,
	};
}

/** The colour a lane draws with: its own when it is a valid hex, else the preset for its row. */
export function laneColorAt(lane: SegmentLane | undefined, index: number): string {
	const color = lane?.color;
	if (color !== undefined && HEX_COLOR.test(color)) return color;
	return LANE_COLORS[Math.abs(index) % LANE_COLORS.length];
}

/** Adds a row at the bottom; a row grows only when the user asks for one. */
export function addLane(
	scene: SegmentScene,
	init: Partial<SegmentLane> = {},
): SegmentChange {
	const index = scene.lanes.length;
	const lane = createLane(index, { id: nextLaneId(scene), ...init });
	return sceneChange(scene, { ...scene, lanes: [...scene.lanes, lane], edited: true });
}

/**
 * Repairs a scene read from a file or built by a caller: ids, names, bounds and one default clip.
 *
 * Every value the view reads is settled here — a lane keeps a legal colour and row height, a clip
 * keeps a positive length inside a lane that exists, and a scene with no clips gets the one clip
 * covering the song.
 *
 * The repair is idempotent, so a caller may run it on every open and on every load.
 */
export function normaliseScene(scene: SegmentScene, song: Song): SegmentScene {
	const lanes =
		scene.lanes.length > 0
			? scene.lanes.map((lane, index) => normaliseLane(lane, index))
			: [createLane(0)];
	let nextId = Math.max(1, whole(scene.nextId));
	const clips: SegmentClip[] = [];
	for (const clip of scene.clips) {
		const id = clip.id > 0 && Number.isFinite(clip.id) ? clip.id : nextId++;
		const fallback = `Segment ${clips.length + 1}`;
		const name = typeof clip.name === 'string' && clip.name !== '' ? clip.name : fallback;
		clips.push({
			id,
			lane: clip.lane >= 0 && clip.lane < lanes.length ? Math.floor(clip.lane) : 0,
			name,
			start: Math.max(0, whole(clip.start)),
			length: Math.max(MIN_SEGMENT_TICKS, whole(clip.length)),
			notes: Array.isArray(clip.notes) ? clip.notes.map((note) => ({ ...note })) : [],
		});
	}
	if (clips.length === 0) {
		const room = sceneEnd({ ...scene, lanes, clips }, song);
		clips.push({ id: nextId++, lane: 0, name: 'Segment 1', start: 0, length: room, notes: [] });
	}
	nextId = Math.max(nextId, highestClipId(clips) + 1);
	const repaired: SegmentScene = { lanes, clips, nextId, edited: scene.edited === true };
	return followSongEnd(repaired, sceneEnd(repaired, song));
}

/** A lone clip the user has not reshaped keeps covering the song, from tick zero to its end. */
export function followSongEnd(scene: SegmentScene, end: number): SegmentScene {
	if (scene.clips.length !== 1 || scene.edited) return scene;
	const clip = scene.clips[0];
	const length = Math.max(clip.length, whole(end), MIN_SEGMENT_TICKS);
	if (clip.start === 0 && clip.length === length) return scene;
	return { ...scene, clips: [{ ...clip, start: 0, length }] };
}

/** The tick a scene shows at least: its last clip, the song behind it, or the minimum room. */
export function sceneEnd(scene: SegmentScene, song: Song): number {
	let end = 0;
	for (const clip of scene.clips) end = Math.max(end, clipEnd(clip));
	end = Math.max(end, lastTick(song) + 4, contentLength(song));
	return Math.max(MIN_SCENE_TICKS, end);
}

/** The tick just past a clip, excluded. */
export function clipEnd(clip: SegmentClip): number {
	return clip.start + clip.length;
}

/** The tick a note of a clip sounds on in the song. */
export function noteTick(clip: SegmentClip, note: SegmentNote): number {
	return clip.start + note.offset;
}

/** The material a clip shows: notes from offset zero up to its length, clipped at the end. */
export function visibleNotes(clip: SegmentClip): SegmentNote[] {
	return clip.notes.filter((note) => note.offset >= 0 && note.offset < clip.length);
}

/** One clip by id, or `undefined` when the scene no longer holds it. */
export function clipById(scene: SegmentScene, id: number): SegmentClip | undefined {
	return scene.clips.find((clip) => clip.id === id);
}

/** The clip a tick falls in, or `null` between clips; of two overlaps the later start wins. */
export function clipAt(scene: SegmentScene, tick: number): SegmentClip | null {
	let found: SegmentClip | null = null;
	for (const clip of scene.clips) {
		if (tick < clip.start || tick >= clipEnd(clip)) continue;
		if (found === null || clip.start >= found.start) found = clip;
	}
	return found;
}

/** Clips in start order, ties broken by lane and id, so one list always sorts the same way. */
export function sortClips(clips: readonly SegmentClip[]): SegmentClip[] {
	return [...clips].sort((a, b) => a.start - b.start || a.lane - b.lane || a.id - b.id);
}

/** The clips of one lane in start order. */
export function clipsInLane(scene: SegmentScene, lane: number): SegmentClip[] {
	return sortClips(scene.clips.filter((clip) => clip.lane === lane));
}

/** Whether a window overlaps a clip of one lane, so a drop or a paste can look for free room. */
export function laneOverlaps(
	scene: SegmentScene,
	lane: number,
	start: number,
	end: number,
	excludeId = -1,
): boolean {
	return scene.clips.some(
		(clip) =>
			clip.lane === lane &&
			clip.id !== excludeId &&
			start < clipEnd(clip) &&
			end > clip.start,
	);
}

/** Whether a row mirrors another feature, and so can neither hold nor receive clips. */
export function laneIsSpecial(scene: SegmentScene, lane: number): boolean {
	return scene.lanes[lane]?.special !== undefined;
}

/** Whether a window on a lane can receive a clip: the row is editable and nothing covers it. */
function laneFree(scene: SegmentScene, lane: number, start: number, end: number): boolean {
	return !laneIsSpecial(scene, lane) && !laneOverlaps(scene, lane, start, end);
}

/**
 * The song layers a lane owns today, by stable identity first and by layer number after.
 *
 * A reorder moves the layers under a lane without changing which ones it owns, so the stable ids a
 * compose recorded are asked first.
 *
 * A lane that has never been composed falls back to the numbers its material or its split recorded.
 */
export function laneLayerIndexes(scene: SegmentScene, lane: number, song: Song): number[] {
	const config = scene.lanes[lane];
	if (config === undefined) return [];
	const owned = new Set<number>();
	const ids = config.layerIds ?? [];
	for (let index = 0; index < song.layers.length; index += 1) {
		if (ids.includes(song.layers[index].id)) owned.add(index);
	}
	if (owned.size === 0) {
		const keys = config.layerKeys ?? (config.layerKey === undefined ? [] : [config.layerKey]);
		for (const key of keys) if (key >= 0 && key < song.layers.length) owned.add(key);
	}
	return [...owned].sort((a, b) => a - b);
}

/** Sets the name of one lane; the text is trimmed and an empty name is kept as asked. */
export function renameLane(
	scene: SegmentScene,
	index: number,
	name: string,
): SegmentChange {
	const lane = scene.lanes[index];
	if (lane === undefined) return unchanged(scene);
	const lanes = replaceLane(scene.lanes, index, { ...lane, name: name.trim() });
	return laneChange(scene, lanes);
}

/** Sets the volume of one lane, `0`–`100`; an explicit change clears a partial reading. */
export function setLaneVolume(
	scene: SegmentScene,
	index: number,
	volume: number,
): SegmentChange {
	const lane = scene.lanes[index];
	if (lane === undefined) return unchanged(scene);
	const next = clampVolume(volume);
	if (next === lane.volume && lane.partialVolume !== true) return unchanged(scene);
	const lanes = replaceLane(scene.lanes, index, { ...lane, volume: next, partialVolume: false });
	return laneChange(scene, lanes);
}

/** Sets the height of one lane row, clamped to the range a drag may reach. */
export function setLaneHeight(
	scene: SegmentScene,
	index: number,
	height: number,
): SegmentChange {
	const lane = scene.lanes[index];
	if (lane === undefined) return unchanged(scene);
	const next = Math.min(MAX_LANE_HEIGHT, Math.max(MIN_LANE_HEIGHT, whole(height)));
	if (next === lane.height) return unchanged(scene);
	return laneChange(scene, replaceLane(scene.lanes, index, { ...lane, height: next }));
}

/** Sets the colour of one lane; a value that is not a hex colour leaves the lane as it was. */
export function setLaneColor(
	scene: SegmentScene,
	index: number,
	color: string,
): SegmentChange {
	const lane = scene.lanes[index];
	if (lane === undefined || !HEX_COLOR.test(color)) return unchanged(scene);
	if (color === lane.color) return unchanged(scene);
	return laneChange(scene, replaceLane(scene.lanes, index, { ...lane, color }));
}

/** Flips one lane's mute; a lane muted in part clears the mute instead of refreshing it. */
export function toggleLaneMute(scene: SegmentScene, index: number): SegmentChange {
	const lane = scene.lanes[index];
	if (lane === undefined || lane.special !== undefined) return unchanged(scene);
	const muted = lane.partialMute === true ? false : !lane.muted;
	return laneChange(scene, replaceLane(scene.lanes, index, { ...lane, muted, partialMute: false }));
}

/**
 * Solos one lane, or restores the others when it was already the last lane sounding.
 *
 * A lane that is muted or one of two or more sounding lanes isolates itself; a lane that is already
 * the only one sounding restores every lane, which is how the row's one switch cycles.
 */
export function toggleLaneSolo(scene: SegmentScene, index: number): SegmentChange {
	const target = scene.lanes[index];
	if (target === undefined || target.special !== undefined) return unchanged(scene);
	const sounding = scene.lanes.filter((lane) => lane.special === undefined && !lane.muted).length;
	const isolate = target.muted || sounding >= 2;
	const lanes = scene.lanes.map((lane) => {
		if (lane.special !== undefined) return lane;
		if (!isolate) return { ...lane, muted: false, partialMute: false, solo: false };
		if (lane === target) return { ...lane, muted: false, solo: false };
		return { ...lane, muted: true, partialMute: false, solo: false };
	});
	return laneChange(scene, lanes);
}

/** Moves a clip on the timeline, and across lanes when the patch names another row. */
export function moveClip(
	scene: SegmentScene,
	id: number,
	patch: { start?: number; length?: number; lane?: number },
): SegmentChange {
	const clip = clipById(scene, id);
	if (clip === undefined) return unchanged(scene);
	const lane = patch.lane === undefined ? clip.lane : clampLane(scene, patch.lane);
	if (laneIsSpecial(scene, lane)) return unchanged(scene);
	const start = patch.start === undefined ? clip.start : Math.max(0, whole(patch.start));
	const length =
		patch.length === undefined ? clip.length : Math.max(MIN_SEGMENT_TICKS, whole(patch.length));
	if (start === clip.start && length === clip.length && lane === clip.lane) return unchanged(scene);
	const notes = lane === clip.lane ? clip.notes : retargetNotes(scene, clip, lane);
	const moved: SegmentClip = { ...clip, start, length, lane, notes };
	return replaceClip(scene, moved);
}

/**
 * Drags one edge of a clip to a tick, leaving the other edge where it is.
 *
 * Moving the start forward drops the material left behind and re-bases what survives, so a surviving
 * note keeps the tick it sounded on; moving the end clips the material past it. Extending an edge
 * slides the whole material with it, exactly as the legacy timeline did.
 */
export function trimClip(
	scene: SegmentScene,
	id: number,
	edge: SegmentEdge,
	at: number,
): SegmentChange {
	const clip = clipById(scene, id);
	if (clip === undefined || laneIsSpecial(scene, clip.lane)) return unchanged(scene);
	const tick = Math.max(0, whole(at));
	const end = clipEnd(clip);
	if (edge === 'start') {
		const start = tick;
		const length = Math.max(MIN_SEGMENT_TICKS, end - start);
		const cut = start - clip.start;
		const notes = cut > 0 ? shiftNotes(clip.notes, cut) : clip.notes.map((note) => ({ ...note }));
		if (start === clip.start && length === clip.length) return unchanged(scene);
		return replaceClip(scene, { ...clip, start, length, notes });
	}
	const length = Math.max(MIN_SEGMENT_TICKS, tick - clip.start);
	if (length === clip.length) return unchanged(scene);
	const notes = clip.notes.filter((note) => note.offset < length);
	return replaceClip(scene, { ...clip, length, notes });
}

/** Splits one clip at a tick inside it; the right half gets a fresh id and a `·2` name. */
export function splitClip(
	scene: SegmentScene,
	id: number,
	at: number,
): SegmentChange {
	const clip = clipById(scene, id);
	if (clip === undefined || laneIsSpecial(scene, clip.lane)) return unchanged(scene);
	const tick = Math.max(0, whole(at));
	const cut = tick - clip.start;
	if (cut <= 0 || cut >= clip.length) return unchanged(scene);
	const left: SegmentClip = {
		...clip,
		length: cut,
		notes: clip.notes.filter((note) => note.offset < cut),
	};
	const right: SegmentClip = {
		id: scene.nextId,
		lane: clip.lane,
		name: `${clip.name}·2`,
		start: tick,
		length: clip.length - cut,
		notes: shiftNotes(clip.notes.filter((note) => note.offset >= cut), cut),
	};
	const clips = scene.clips.map((other) => (other.id === id ? left : other));
	return sceneChange(scene, {
		...scene,
		clips: [...clips, right],
		nextId: scene.nextId + 1,
		edited: true,
	});
}

/** Joins two clips of one lane that touch end to start, the right one re-based onto the left. */
export function mergeClips(
	scene: SegmentScene,
	ids: readonly number[],
): SegmentChange {
	if (ids.length !== 2) return unchanged(scene);
	const first = clipById(scene, ids[0]);
	const second = clipById(scene, ids[1]);
	if (first === undefined || second === undefined || first.lane !== second.lane) {
		return unchanged(scene);
	}
	if (laneIsSpecial(scene, first.lane)) return unchanged(scene);
	const left = first.start <= second.start ? first : second;
	const right = left === first ? second : first;
	if (clipEnd(left) !== right.start) return unchanged(scene);
	const shift = right.start - left.start;
	const merged: SegmentClip = {
		...left,
		length: clipEnd(right) - left.start,
		notes: [...left.notes, ...shiftNotes(right.notes, -shift)],
	};
	const clips = scene.clips
		.filter((clip) => clip.id !== right.id)
		.map((clip) => (clip.id === left.id ? merged : clip));
	return sceneChange(scene, { ...scene, clips, edited: true });
}

/** Joins every clip into one lane, laid out in start order end to end from tick zero. */
export function mergeAllClips(scene: SegmentScene): SegmentChange {
	if (scene.clips.length <= 1) return unchanged(scene);
	let position = 0;
	const notes: SegmentNote[] = [];
	for (const clip of sortClips(scene.clips)) {
		for (const note of clip.notes) notes.push({ ...note, offset: position + note.offset });
		position += Math.max(MIN_SEGMENT_TICKS, clip.length);
	}
	const clip: SegmentClip = {
		id: scene.nextId,
		lane: 0,
		name: 'Segment 1',
		start: 0,
		length: Math.max(position, MIN_SEGMENT_TICKS),
		notes,
	};
	return sceneChange(scene, {
		lanes: [createLane(0)],
		clips: [clip],
		nextId: scene.nextId + 1,
		edited: false,
	});
}

/** Removes the clips named by id; ids of the others are kept, so nothing on screen relabels. */
export function removeClips(
	scene: SegmentScene,
	ids: readonly number[],
): SegmentChange {
	const doomed = new Set(ids);
	if (!scene.clips.some((clip) => doomed.has(clip.id))) return unchanged(scene);
	const clips = scene.clips.filter((clip) => !doomed.has(clip.id));
	return sceneChange(scene, { ...scene, clips, edited: true });
}

/** The material of one clip as a clipboard value, or `null` when the clip cannot be copied. */
export function copyClip(scene: SegmentScene, id: number): SegmentClipboard | null {
	const clip = clipById(scene, id);
	if (clip === undefined || laneIsSpecial(scene, clip.lane)) return null;
	return {
		name: clip.name,
		length: clip.length,
		lane: clip.lane,
		start: clip.start,
		notes: clip.notes.map((note) => ({ ...note })),
	};
}

/**
 * Pastes a copied clip one row below the lane it came from, at the tick it was copied from.
 *
 * The first lane below that row with room at the window and that is not a special row receives it;
 * when no row qualifies, a new one is added at the bottom. The copy keeps its name plus a suffix,
 * so two rows carrying the same passage stay tellable apart.
 */
export function pasteClip(
	scene: SegmentScene,
	clipboard: SegmentClipboard,
): SegmentChange {
	const start = Math.max(0, whole(clipboard.start));
	const length = Math.max(MIN_SEGMENT_TICKS, whole(clipboard.length));
	const lanes = [...scene.lanes];
	let lane = Math.max(0, Math.min(lanes.length - 1, clipboard.lane + 1));
	while (lane < lanes.length && !laneFree(scene, lane, start, start + length)) lane += 1;
	if (lane >= lanes.length) lanes.push(createLane(lanes.length, { id: nextLaneId(scene) }));
	const clip: SegmentClip = {
		id: scene.nextId,
		lane,
		name: `${clipboard.name === '' ? 'Segment' : clipboard.name} copy`,
		start,
		length,
		notes: clipboard.notes.map((note) => ({ ...note })),
	};
	return sceneChange(scene, {
		...scene,
		lanes,
		clips: [...scene.clips, clip],
		nextId: scene.nextId + 1,
		edited: true,
	});
}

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

/** A change that replaces the whole scene, with the scene it saw as the inverse. */
function sceneChange(scene: SegmentScene, next: SegmentScene): SegmentChange {
	return { value: next, inverse: { kind: 'set-scene', scene } };
}

/** A change that touches lanes only, so its inverse restores just that half. */
function laneChange(scene: SegmentScene, lanes: SegmentLane[]): SegmentChange {
	return { value: { ...scene, lanes }, inverse: { kind: 'set-lanes', lanes: scene.lanes } };
}

/** A change that did not happen: the same scene in and out, so a caller can skip the commit. */
function unchanged(scene: SegmentScene): SegmentChange {
	return { value: scene, inverse: { kind: 'set-scene', scene } };
}

/** The scene with one clip replaced by id; the edit count and the history step move with it. */
function replaceClip(scene: SegmentScene, clip: SegmentClip): SegmentChange {
	const clips = scene.clips.map((other) => (other.id === clip.id ? clip : other));
	return sceneChange(scene, { ...scene, clips, edited: true });
}

/** The lane list with one row replaced; a lane's position never moves here. */
function replaceLane(
	lanes: readonly SegmentLane[],
	index: number,
	lane: SegmentLane,
): SegmentLane[] {
	return lanes.map((other, at) => (at === index ? lane : other));
}

/** A lane repaired to the values the view reads, keeping every field a caller set. */
function normaliseLane(lane: SegmentLane, index: number): SegmentLane {
	return {
		...lane,
		id: Number.isFinite(lane.id) && lane.id > 0 ? lane.id : index + 1,
		name: typeof lane.name === 'string' ? lane.name : '',
		muted: lane.muted === true,
		solo: lane.solo === true,
		volume: clampVolume(lane.volume),
		height:
			Number.isFinite(lane.height) && lane.height >= MIN_LANE_HEIGHT
				? Math.round(lane.height)
				: DEFAULT_LANE_HEIGHT,
		color: laneColorAt(lane, index),
	};
}

/** The next lane id: one past the highest in use, so a removed row's id is never reused. */
function nextLaneId(scene: SegmentScene): number {
	let highest = 0;
	for (const lane of scene.lanes) highest = Math.max(highest, lane.id);
	return highest + 1;
}

/** The highest clip id a list holds, so a scene repaired from a file reseeds its sequence. */
function highestClipId(clips: readonly SegmentClip[]): number {
	let highest = 0;
	for (const clip of clips) highest = Math.max(highest, clip.id);
	return highest;
}

/** A tick snapped to the lane list a scene actually has. */
function clampLane(scene: SegmentScene, lane: number): number {
	if (scene.lanes.length === 0) return 0;
	return Math.min(scene.lanes.length - 1, Math.max(0, Math.floor(lane)));
}

/** A lane volume settled to `0`–`100`; a value that is not a number lands on full. */
function clampVolume(volume: number): number {
	if (!Number.isFinite(volume)) return MAX_VOLUME;
	return Math.min(MAX_VOLUME, Math.max(0, Math.round(volume)));
}

/** The clip's material with every offset moved by `cut`; a positive cut drops what falls behind. */
function shiftNotes(notes: readonly SegmentNote[], cut: number): SegmentNote[] {
	if (cut === 0) return notes.map((note) => ({ ...note }));
	return notes
		.filter((note) => note.offset >= cut)
		.map((note) => ({ ...note, offset: note.offset - cut }));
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

/** The note layers of a clip rebased onto the layers the target lane already holds. */
function retargetNotes(
	scene: SegmentScene,
	clip: SegmentClip,
	lane: number,
): SegmentNote[] {
	const target = new Set<number>();
	for (const other of scene.clips) {
		if (other.lane !== lane || other.id === clip.id) continue;
		for (const note of other.notes) target.add(whole(note.layer));
	}
	if (target.size === 0) {
		const config = scene.lanes[lane];
		const keys =
			config?.layerKeys ?? (config?.layerKey === undefined ? [] : [config.layerKey]);
		for (const key of keys) target.add(whole(key));
	}
	const targetLayers = [...target].sort((a, b) => a - b);
	if (targetLayers.length === 0) return clip.notes.map((note) => ({ ...note }));
	const source = [...new Set(clip.notes.map((note) => whole(note.layer)))].sort((a, b) => a - b);
	const map = new Map(
		source.map((layer, index) => [
			layer,
			targetLayers[Math.min(index, targetLayers.length - 1)],
		]),
	);
	return clip.notes.map((note) => {
		const layer = whole(note.layer);
		return { ...note, layer: map.get(layer) ?? layer };
	});
}

function startsLater(candidate: Segment, current: Segment): boolean {
	if (candidate.startTick !== current.startTick) return candidate.startTick > current.startTick;
	return candidate.endTick < current.endTick;
}

/** Rounds a tick to a whole number; a value that is not a number at all lands on zero. */
function whole(value: number): number {
	return Number.isFinite(value) ? Math.round(value) : 0;
}
