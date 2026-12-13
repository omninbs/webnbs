/**
 * The scene value and every operation on it: lanes, the clips they hold, and the queries over both.
 *
 * A scene is replaced, never edited in place, so one gesture becomes one history step: each mutator
 * takes the scene it saw and answers with the new scene plus the operation that restores the one it
 * replaced. Creation builds the empty scene and the row a surface opens with, `normaliseScene`
 * settles every value a view reads before it paints, and the queries derive their answers without
 * writing or caching anything.
 *
 * A scene with a single untouched clip follows the song end, and a scene that a caller shaped keeps
 * every clip exactly where it was put. Nothing here reads a store or touches the DOM.
 */

import { contentLength, lastTick } from '../song/song';
import type { Song } from '../song/types';
import type {
	SegmentClip,
	SegmentClipboard,
	SegmentLane,
	SegmentNote,
	SegmentScene,
} from './types';

/** Preset lane colours, cycled by lane index when a lane carries none. */
export const LANE_COLORS = [
	'#f04040',
	'#e8b34b',
	'#e8d44d',
	'#4da84d',
	'#00d4a3',
	'#71a8ff',
	'#6fa9e6',
	'#9c73e6',
	'#9c73e6',
	'#999999',
];

/** Row height a new lane starts at, in pixels. */
export const DEFAULT_LANE_HEIGHT = 52;
/** Shortest and tallest a lane row may be dragged, in pixels. */
export const MIN_LANE_HEIGHT = 24;
export const MAX_LANE_HEIGHT = 180;
/** Length a scene shows at least, so an empty song still leaves room to drop a clip. */
export const MIN_SCENE_TICKS = 64;

/** Shortest window a segment or a clip keeps; a shorter request becomes this wide. */
export const MIN_SEGMENT_TICKS = 1;
/** Lane volume runs `0`–`100`, the scale a song layer uses. */
export const MAX_VOLUME = 100;
/** A colour a canvas can paint as given: six hex digits behind a hash. */
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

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

/** A change that replaces the whole scene, with the scene it saw as the inverse. */
export function sceneChange(scene: SegmentScene, next: SegmentScene): SegmentChange {
	return { value: next, inverse: { kind: 'set-scene', scene } };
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
export function nextLaneId(scene: SegmentScene): number {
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
export function clampVolume(volume: number): number {
	if (!Number.isFinite(volume)) return MAX_VOLUME;
	return Math.min(MAX_VOLUME, Math.max(0, Math.round(volume)));
}

/** Rounds a tick to a whole number; a value that is not a number at all lands on zero. */
export function whole(value: number): number {
	return Number.isFinite(value) ? Math.round(value) : 0;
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

/** Whether a window on a lane can receive a clip: the row is editable and nothing covers it. */
function laneFree(scene: SegmentScene, lane: number, start: number, end: number): boolean {
	return !laneIsSpecial(scene, lane) && !laneOverlaps(scene, lane, start, end);
}

/** The clip's material with every offset moved by `cut`; a positive cut drops what falls behind. */
function shiftNotes(notes: readonly SegmentNote[], cut: number): SegmentNote[] {
	if (cut === 0) return notes.map((note) => ({ ...note }));
	return notes
		.filter((note) => note.offset >= cut)
		.map((note) => ({ ...note, offset: note.offset - cut }));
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
