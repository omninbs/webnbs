/**
 * Automatic scene building: one clip per voice, then a cut wherever a block of a lane repeats.
 *
 * This is the pure half of the legacy split command. It groups a song's notes into lanes — by MIDI
 * channel when the import kept a channel map, by layer otherwise — merges lanes whose material is
 * the same apart from its instrument, and cuts each lane along the blocks `repeat.ts` found; a lane
 * with nothing repeated keeps one clip covering the part it plays.
 *
 * Everything the legacy read off the open document arrives as a parameter: the song, the channel and
 * voice maps a MIDI import keeps beside it, and the granularity the user picked. The song is never
 * touched, and the answer carries the inverse of the scene it replaced.
 */

import type { Note, Song } from '../song/types';
import {
	analyseRepeats,
	type RepeatAnalysis,
	type RepeatGranularity,
	type RepeatLane,
	type RepeatRange,
} from './repeat';
import {
	MIN_SCENE_TICKS,
	createLane,
	emptyScene,
	type SegmentChange,
} from './segments';
import type { SegmentClip, SegmentLane, SegmentNote, SegmentScene } from './types';

/** What a split reads about a song besides its notes. */
export interface SegmentSplitOptions {
	/** Song layer → MIDI channel; without it the notes are grouped by layer. */
	channelOf?: Readonly<Record<number, number>>;
	/** Song layer → voice inside its channel, when two lanes share one channel. */
	voiceOf?: Readonly<Record<number, number>>;
	/** How finely a lane may be cut; `'medium'` keeps blocks of two bars and up. */
	granularity?: RepeatGranularity;
	/** Merge lanes whose material is identical before the repeat cuts. */
	mergeIdentical?: boolean;
}

/** A scene and its inverse, with the duplicate lanes the merge removed. */
export interface SegmentLaneMerge extends SegmentChange {
	/** Lanes merged away by the duplicate pass. */
	merged: number;
}

/** What the split produced: the scene, its inverse and the analysis behind the cuts. */
export interface SegmentSplitResult extends SegmentChange {
	merged: number;
	repeats: RepeatAnalysis;
}

/** One group of notes that becomes a lane: the voice they belong to and its label. */
interface NoteGroup {
	name: string;
	channel?: number;
	voice?: number;
	isDrum: boolean;
	layerKey?: number;
	notes: Note[];
}

/** One channel group while it is still being filled; the first layer names the lane. */
interface ChannelGroup extends NoteGroup {
	firstLayer: number;
}

/**
 * One lane per voice, each holding a single clip over everything it plays.
 *
 * A song imported from MIDI carries a channel map, and then each channel becomes a lane — its
 * voices separated, percussion in one lane at the end, notes no channel claims in an "Other" lane so
 * none are lost. A song without one is grouped by layer, which is all the format can tell.
 */
export function buildSceneFromSong(song: Song, options: SegmentSplitOptions = {}): SegmentScene {
	const channels = options.channelOf;
	const groups =
		channels === undefined || Object.keys(channels).length === 0
			? groupsByLayer(song)
			: groupsByChannel(song, options);
	if (groups.length === 0) return emptyScene();
	const end = Math.max(MIN_SCENE_TICKS, lastNoteTick(song) + 1);
	const lanes: SegmentLane[] = [];
	const clips: SegmentClip[] = [];
	for (const group of groups) {
		const index = lanes.length;
		lanes.push(laneFor(group, index));
		clips.push({
			id: index + 1,
			lane: index,
			name: group.name,
			start: 0,
			length: end,
			notes: group.notes.map((note) => segmentNote(note)),
		});
	}
	return { lanes, clips, nextId: clips.length + 1, edited: true };
}

/**
 * Merges lanes whose material is the same apart from its instrument.
 *
 * Two lanes merge when each holds one clip of the same length and the same sounding sequence —
 * offset, pitch, velocity, pan and detune, with instrument left free — so a doubled part played by
 * two instruments becomes one row that keeps both timbres.
 *
 * The first lane of a group keeps its position and its name, gains the other lanes' layers, and every
 * lane and clip id is renumbered afterwards; a scene that has already been cut is left untouched.
 */
export function mergeIdenticalLanes(scene: SegmentScene): SegmentLaneMerge {
	const clips = scene.clips.map((clip) => ({
		...clip,
		notes: clip.notes.map((note) => ({ ...note })),
	}));
	const lanes = scene.lanes.map((lane) => ({ ...lane }));
	const byLane = new Map<number, SegmentClip>();
	for (const clip of clips) {
		if (byLane.has(clip.lane)) return noMerge(scene);
		byLane.set(clip.lane, clip);
	}
	const removed = new Set<number>();
	let merged = 0;
	for (let a = 0; a < lanes.length; a += 1) {
		const left = byLane.get(a);
		if (removed.has(a) || left === undefined) continue;
		const signature = clipSignature(left);
		for (let b = a + 1; b < lanes.length; b += 1) {
			const right = byLane.get(b);
			if (removed.has(b) || right === undefined || clipSignature(right) !== signature) continue;
			absorbClip(left, right, lanes[a], lanes[b]);
			removed.add(b);
			merged += 1;
		}
	}
	if (merged === 0) return noMerge(scene);
	const laneMap = new Map<number, number>();
	const keptLanes: SegmentLane[] = [];
	for (let index = 0; index < lanes.length; index += 1) {
		if (removed.has(index)) continue;
		laneMap.set(index, keptLanes.length);
		keptLanes.push({ ...lanes[index], id: keptLanes.length + 1 });
	}
	const keptClips: SegmentClip[] = [];
	for (const clip of clips) {
		if (removed.has(clip.lane)) continue;
		keptClips.push({
			...clip,
			lane: laneMap.get(clip.lane) ?? 0,
			id: keptClips.length + 1,
		});
	}
	return {
		value: { lanes: keptLanes, clips: keptClips, nextId: keptClips.length + 1, edited: scene.edited },
		inverse: { kind: 'set-scene', scene },
		merged,
	};
}

/** Cuts one clip into the blocks of `ranges`; a block that holds no material is dropped. */
export function splitClipByRanges(
	clip: SegmentClip,
	ranges: readonly RepeatRange[],
): SegmentClip[] {
	const notes = [...clip.notes].sort((a, b) => a.offset - b.offset);
	const out: SegmentClip[] = [];
	let pointer = 0;
	for (const range of ranges) {
		if (range.end <= range.start) continue;
		while (pointer < notes.length && clip.start + notes[pointer].offset < range.start) {
			pointer += 1;
		}
		const block: SegmentNote[] = [];
		let scan = pointer;
		while (scan < notes.length) {
			const absolute = clip.start + notes[scan].offset;
			if (absolute >= range.end) break;
			block.push({ ...notes[scan], offset: absolute - range.start });
			scan += 1;
		}
		pointer = scan;
		if (block.length === 0) continue;
		out.push({
			id: 0,
			lane: clip.lane,
			name: range.name === '' ? clip.name : range.name,
			start: range.start,
			length: range.end - range.start,
			notes: block,
		});
	}
	return out.length > 0 ? out : [clip];
}

/** Replaces each lane's clip with the blocks the analysis found; a lane without blocks keeps its. */
export function applyRepeatRanges(
	scene: SegmentScene,
	rangesByLane: Readonly<Record<number, readonly RepeatRange[]>>,
): SegmentChange {
	const replaced = new Set<number>();
	const clips: SegmentClip[] = [];
	for (const clip of scene.clips) {
		const ranges = rangesByLane[clip.lane];
		if (ranges === undefined || ranges.length < 2 || replaced.has(clip.lane)) {
			clips.push(clip);
			continue;
		}
		replaced.add(clip.lane);
		clips.push(...splitClipByRanges(clip, ranges));
	}
	const numbered = clips.map((clip, index) => ({ ...clip, id: index + 1 }));
	return {
		value: { ...scene, clips: numbered, nextId: numbered.length + 1, edited: true },
		inverse: { kind: 'set-scene', scene },
	};
}

/** One entry per lane that holds a clip, read the way the repeat analysis wants it. */
export function collectSplitLanes(scene: SegmentScene): RepeatLane[] {
	const lanes: RepeatLane[] = [];
	const seen = new Set<number>();
	for (const clip of scene.clips) {
		if (seen.has(clip.lane)) continue;
		seen.add(clip.lane);
		const lane = scene.lanes[clip.lane];
		if (lane === undefined) continue;
		lanes.push({
			lane: clip.lane,
			channel: lane.channel ?? null,
			isDrum: lane.isDrum === true,
			start: clip.start,
			end: clip.start + clip.length,
		});
	}
	return lanes;
}

/**
 * Builds a scene from the whole song, merges duplicate lanes when asked, and cuts the repeats.
 *
 * The run is repeatable: it rebuilds the lanes from the song each time instead of cutting the
 * fragments of an earlier run, so pressing split twice with the same options gives the same scene.
 *
 * The analysis is returned beside the scene, so a caller can report how many blocks it found.
 */
export function splitSongIntoScenes(
	song: Song,
	options: SegmentSplitOptions = {},
): SegmentSplitResult {
	const built = buildSceneFromSong(song, options);
	const merged = options.mergeIdentical === true ? mergeIdenticalLanes(built) : noMerge(built);
	const repeats = analyseRepeats({
		notes: song.notes,
		channelOf: options.channelOf,
		lanes: collectSplitLanes(merged.value),
		granularity: options.granularity,
	});
	const applied = applyRepeatRanges(merged.value, repeats.rangesByLane);
	return { value: applied.value, inverse: applied.inverse, merged: merged.merged, repeats };
}

/** Notes grouped by the layer they sit on, the grouping a song without channel maps allows. */
function groupsByLayer(song: Song): NoteGroup[] {
	const byLayer = new Map<number, Note[]>();
	for (const note of song.notes) {
		const layer = whole(note.layer);
		const list = byLayer.get(layer);
		if (list === undefined) byLayer.set(layer, [note]);
		else list.push(note);
	}
	const groups: NoteGroup[] = [];
	for (const layer of [...byLayer.keys()].sort((a, b) => a - b)) {
		const name = song.layers[layer]?.name ?? '';
		groups.push({
			name: name === '' ? `Layer ${layer + 1}` : `Layer ${layer + 1} · ${name}`,
			channel: layer,
			isDrum: false,
			layerKey: layer,
			notes: byLayer.get(layer) ?? [],
		});
	}
	return groups;
}

/** Notes grouped by MIDI channel and voice, the grouping a MIDI import remembers. */
function groupsByChannel(song: Song, options: SegmentSplitOptions): NoteGroup[] {
	const channelOf = options.channelOf ?? {};
	const voiceOf = options.voiceOf ?? {};
	const byKey = new Map<string, ChannelGroup>();
	for (const note of song.notes) {
		const layer = whole(note.layer);
		const channel = channelOf[layer];
		const voice = channel === undefined || channel === 9 ? undefined : voiceOf[layer];
		const key = channelKey(channel, voice);
		const group = byKey.get(key);
		if (group === undefined) {
			byKey.set(key, {
				name: '',
				channel,
				voice,
				isDrum: channel === 9,
				firstLayer: layer,
				notes: [note],
			});
			continue;
		}
		group.notes.push(note);
		group.firstLayer = Math.min(group.firstLayer, layer);
	}
	const groups = [...byKey.values()].sort(compareGroups);
	for (const group of groups) group.name = groupName(song, group);
	return groups;
}

/** Melodic channels ascending with the high voice first, then percussion, then unmapped notes. */
function compareGroups(a: ChannelGroup, b: ChannelGroup): number {
	if (a.channel === undefined) return 1;
	if (b.channel === undefined) return -1;
	if (a.channel !== b.channel) {
		if (a.channel === 9) return 1;
		if (b.channel === 9) return -1;
		return a.channel - b.channel;
	}
	return voiceRank(a.voice) - voiceRank(b.voice);
}

/** Where a voice sorts inside its channel: the high voice, then no split, then the low one. */
function voiceRank(voice: number | undefined): number {
	if (voice === 1) return 0;
	return voice === undefined ? 1 : 2;
}

/** The grouping key of a channel and its voice; an unmapped layer gets a key of its own. */
function channelKey(channel: number | undefined, voice: number | undefined): string {
	if (channel === undefined) return 'x';
	if (voice === undefined) return `${channel}`;
	return `${channel}v${voice}`;
}

/** The lane label a channel group takes: its drum kit, its layer name, or its channel number. */
function groupName(song: Song, group: ChannelGroup): string {
	if (group.channel === 9) return 'Drums';
	if (group.channel === undefined) return 'Other';
	const layerName = song.layers[group.firstLayer]?.name ?? '';
	if (layerName !== '') return layerName;
	return `Channel ${group.channel + 1}`;
}

/** A lane row for one group, carrying every field a later capture needs to re-home its notes. */
function laneFor(group: NoteGroup, index: number): SegmentLane {
	const lane = createLane(index, { name: group.name, isDrum: group.isDrum });
	if (group.channel !== undefined) lane.channel = group.channel;
	if (group.voice !== undefined) lane.voice = group.voice;
	if (group.layerKey !== undefined) lane.layerKey = group.layerKey;
	return lane;
}

/** One song note as clip material of a clip that starts at tick zero. */
function segmentNote(note: Note): SegmentNote {
	return {
		offset: Math.max(0, whole(note.tick)),
		layer: whole(note.layer),
		instrument: note.instrument,
		key: note.key,
		velocity: note.velocity,
		pan: note.pan,
		detune: note.detune,
	};
}

/** The content of one clip: its length plus every note's offset, pitch, velocity, pan and detune. */
function clipSignature(clip: SegmentClip): string {
	const notes = [...clip.notes].sort((a, b) => a.offset - b.offset || b.key - a.key);
	const parts = [String(clip.length)];
	for (const note of notes) {
		parts.push(
			`${whole(note.offset)}:${whole(note.key)}:${note.velocity}:${note.pan}:${note.detune}`,
		);
	}
	return parts.join(',');
}

/** Folds one lane's material into another and records every layer the merged row now owns. */
function absorbClip(
	left: SegmentClip,
	right: SegmentClip,
	leftLane: SegmentLane,
	rightLane: SegmentLane,
): void {
	left.notes.push(...right.notes.map((note) => ({ ...note })));
	const keys = new Set<number>([
		...(leftLane.layerKeys ?? []),
		...(rightLane.layerKeys ?? []),
	]);
	for (const note of left.notes) keys.add(whole(note.layer));
	leftLane.layerKeys = [...keys].sort((a, b) => a - b);
	delete leftLane.layerKey;
}

/** The answer of a pass that changed nothing: the same scene, so a caller can skip the commit. */
function noMerge(scene: SegmentScene): SegmentLaneMerge {
	return { value: scene, inverse: { kind: 'set-scene', scene }, merged: 0 };
}

/** The highest tick a song's notes reach; `-1` when it has none. */
function lastNoteTick(song: Song): number {
	let highest = -1;
	for (const note of song.notes) highest = Math.max(highest, whole(note.tick));
	return highest;
}

/** Rounds a tick or a layer to a whole number; a value that is not a number lands on zero. */
function whole(value: number): number {
	return Number.isFinite(value) ? Math.round(value) : 0;
}
