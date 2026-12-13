/**
 * The 片段 view's scene: lanes and clips derived from the song, edited in place, and composed back.
 *
 * A segment scene is a projection of the notes, not a second document: entering the view builds one,
 * every drag edits it through the pure segment ops, and leaving writes the result back as one undo
 * step. The scene therefore never outlives the mode, and nothing else in the app has to know about
 * it.
 *
 * The store owns the scene signal, and one function pushes it into the canvas, so the surface can
 * never show a scene the app does not hold.
 */

import { signal } from '@preact/signals';
import {
	addLane,
	buildSceneFromSong,
	compose,
	laneLayerIndexes,
	moveClip,
	pasteClip,
	removeClips,
	splitClip,
	trimClip,
	type SegmentClipboard,
	type SegmentEdge,
	type SegmentScene,
} from '@/core/segments';
import { commit, song } from './store/document';
import { openPianoWindowForRange } from './commands/piano-window';
import type { Roll } from '@/engine/roll/roll';
import { installSegmentEditor, setSegmentIntents, setSegmentScene } from '@/engine/roll/segment-editor';

export const segmentScene = signal<SegmentScene | null>(null);

/** Body class the legacy editor used to hide NBS-only canvas chrome (tool bar, panel toggle). */
const SEGMENT_BODY_CLASS = 'segment-edit-mode';

let surface: Roll | null = null;

/** Binds the one canvas that draws the scene and pushes the current value into it. */
export function attachSegmentSurface(roll: Roll | null): void {
	surface = roll;
	if (!roll) return;
	installSegmentEditor(roll);
	setSegmentIntents(roll, segmentIntents());
	setSegmentScene(roll, segmentScene.value);
}

/** Builds a scene from the open song; entering the view twice keeps the first one. */
export function enterSegments(): SegmentScene {
	if (typeof document !== 'undefined') document.body.classList.add(SEGMENT_BODY_CLASS);
	applyTimelineLayout('segment');
	const current = segmentScene.value;
	if (current) return current;
	const scene = withLegacyNames(buildSceneFromSong(song.value));
	show(scene);
	return scene;
}

/** Composes the scene back into the song as one undo step and leaves the view. */
export function exitSegments(): void {
	const scene = segmentScene.value;
	show(null);
	if (typeof document !== 'undefined') document.body.classList.remove(SEGMENT_BODY_CLASS);
	applyTimelineLayout('nbs');
	if (!scene) return;
	const composed = compose(scene, song.value);
	if (composed.song.notes === song.value.notes && composed.song.layers === song.value.layers) return;
	// Compose mints fresh note ids, so this is a wholesale replacement rather than a by-id patch:
	// `replace-notes` would keep the old notes and append the composed ones (doubling the song).
	commit([
		{ kind: 'remove-notes', ids: song.value.notes.map((note) => note.id) },
		{ kind: 'add-notes', notes: composed.song.notes },
		{ kind: 'set-layers', layers: composed.song.layers },
	]);
}

/** The scene intents the canvas reports while the 片段 view is showing. */
export function segmentIntents(): Parameters<typeof setSegmentIntents>[1] {
	return {
		onSegmentMove(move) {
			const scene = segmentScene.value;
			if (scene) show(moveClip(scene, move.id, { start: move.start, lane: move.lane }).value);
		},
		onSegmentTrim(id, edge, at) {
			const scene = segmentScene.value;
			if (scene) show(trimClip(scene, id, edge, at).value);
		},
		onSegmentOpen(id, range) {
			// 一个段落是某条轨道上的一块素材: 所有 clip 可能占同一段时间, 只有层能区分它们.
			const scene = segmentScene.value;
			const clip = scene?.clips.find((item) => item.id === id);
			const layers = scene && clip ? laneLayerIndexes(scene, clip.lane, song.value) : [];
			openPianoWindowForRange(range, clip?.name ?? '', id, layers);
		},
		onSegmentSplit(id, at) {
			const scene = segmentScene.value;
			if (scene) show(splitClip(scene, id, at).value);
		},
		onSegmentDelete(ids) {
			const scene = segmentScene.value;
			if (scene) show(removeClips(scene, ids).value);
		},
		onSegmentPaste(clipboard: SegmentClipboard) {
			const scene = segmentScene.value;
			if (scene) show(pasteClip(scene, clipboard).value);
		},
		onSegmentLaneAdd() {
			const scene = segmentScene.value;
			if (scene) show(addLane(scene).value);
		},
		onSegmentLaneDelete(lane: number) {
			const scene = segmentScene.value;
			if (scene) show({ ...scene, lanes: scene.lanes.filter((_, index) => index !== lane) });
		},
		onSegmentLaneRename(lane: number, name: string) {
			const scene = segmentScene.value;
			if (!scene) return;
			show({ ...scene, lanes: scene.lanes.map((row, index) => (index === lane ? { ...row, name } : row)) });
		},
		onSegmentLaneToggleMute(lane: number) {
			const scene = segmentScene.value;
			if (!scene) return;
			show({
				...scene,
				lanes: scene.lanes.map((row, index) => (index === lane ? { ...row, muted: !row.muted } : row)),
			});
		},
		onSegmentLaneToggleSolo(lane: number) {
			const scene = segmentScene.value;
			if (!scene) return;
			show({
				...scene,
				lanes: scene.lanes.map((row, index) => (index === lane ? { ...row, solo: !row.solo } : row)),
			});
		},
	} satisfies NonNullable<Parameters<typeof setSegmentIntents>[1]>;
}

/**
 * The legacy editor's default labels: a row is `轨道 N` and a clip is `片段 N`.
 *
 * The scene builder names both after the song layers they came from (`Layer 1 · Lead`), which the
 * old side panel and clip chips never showed — they fell back to these generic names. Renaming still
 * lives in the scene, so a later rename is not overwritten until the view is entered again.
 */
function withLegacyNames(scene: SegmentScene): SegmentScene {
	return {
		...scene,
		lanes: scene.lanes.map((lane, index) => ({ ...lane, name: `轨道 ${index + 1}` })),
		clips: scene.clips.map((clip, index) => ({ ...clip, name: `片段 ${index + 1}` })),
	};
}

/**
 * Applies the timeline layout the current view remembers, with the legacy defaults for each mode.
 *
 * The 片段 view defaults to the tall strip at the bottom of the roll (the segment settings persist
 * under `timeline_pos_segment`), while the NBS grid keeps its own top/bottom choice.
 */
function applyTimelineLayout(mode: 'segment' | 'nbs'): void {
	if (!surface) return;
	const level = readStored('timeline_view_height');
	if (level === 'small' || level === 'medium' || level === 'large') {
		surface.setTimelineBarHeight(level);
	}
	const stored = readStored(mode === 'segment' ? 'timeline_pos_segment' : 'timeline_pos_nbs');
	const fallback = mode === 'segment' ? 'bottom' : 'top';
	surface.setTimelinePosition(stored === 'top' || stored === 'bottom' ? stored : fallback);
}

function readStored(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

/** One writer for the scene signal and the canvas that projects it. */
function show(scene: SegmentScene | null): void {
	segmentScene.value = scene;
	if (surface) setSegmentScene(surface, scene);
}

export type { SegmentEdge };
