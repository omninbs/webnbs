/**
 * The open document's lyric lanes and clips: the roll's extra rows and the panel's timed lines.
 *
 * Clips are document data. They live in the document's existing lyrics extras, one value per lyric
 * clip, so adding a word, moving a block or trimming its end commits one revision and undoes with
 * the same Ctrl+Z as a note. The value carries `lane` and `duration` beside the line's tick and
 * text, which is why the line-shaped helpers in `core/lyrics` keep working on it.
 *
 * Lane definitions are the row layout around those clips: this store keeps them, names them and
 * remaps clip indices when a lane moves. They are session layout rather than clip data, so adding
 * or renaming a lane does not enter the clip history.
 */

import { computed, effect, signal } from '@preact/signals';
import {
	addLyricClip as addClipOp,
	clipAt,
	createLyricClip,
	createLyricLane,
	deleteLyricClip as deleteClipOp,
	moveLyricClip as moveClipOp,
	setLyricClipText as setClipTextOp,
	settleLyricClip,
	sortLyricClips,
	splitLyricClip as splitClipOp,
	trimLyricClip as trimClipOp,
	LYRIC_DEFAULT_DURATION,
	LYRIC_LANE_LIMIT,
	type LyricClip,
	type LyricClipDraft,
	type LyricClipEdit,
	type LyricLane,
} from '@/core/lyrics/clips';
import { settledText, type LyricLine } from '@/core/lyrics';
import type { LyricLine as ProjectLyricLine } from '@/core/project/format';
import { commit, lyrics } from './document';
import { position } from './transport';
import { t } from '../i18n';

export { lyrics };

/** Row definitions in roll order; a clip names its row by this array's index. */
export const lyricLanes = signal<readonly LyricLane[]>([]);

/** Id of the clip the panel acts on, or `null` when no clip is picked. */
export const selectedLyric = signal<number | null>(null);

/** Lane a new clip lands on when the command does not name one. */
export const selectedLyricLane = signal(0);

/** The document's lyrics read as clips; a line saved by an older build settles to lane 0. */
export const lyricClips = computed<readonly LyricClip[]>(() =>
	(lyrics.value as readonly LyricClip[]).map(settleLyricClip),
);

/** The picked clip, or `null` after an undo removed it. */
export const selectedLyricClip = computed<LyricClip | null>(() => {
	const id = selectedLyric.value;
	if (id === null) return null;
	return lyricClips.value.find((clip) => clip.id === id) ?? null;
});

/** One line the playback overlay shows, one per lane that has words under the playhead. */
export interface OverlayLyricLine {
	key: string;
	lane: number;
	text: string;
}

/** The words that are up at the playhead, one per lane, in lane order. */
export const activeLyricLines = computed<readonly OverlayLyricLine[]>(() => {
	const tick = position.value;
	const byLane = new Map<number, LyricClip>();
	for (const clip of lyricClips.value) {
		if (clip.text.trim() === '') continue;
		if (clip.tick > tick || clip.tick + clip.duration <= tick) continue;
		const current = byLane.get(clip.lane);
		if (!current || clip.tick >= current.tick) byLane.set(clip.lane, clip);
	}
	return [...byLane.values()]
		.sort((first, second) => first.lane - second.lane)
		.map((clip) => ({ key: `${clip.lane}:${clip.id}`, lane: clip.lane, text: clip.text }));
});

/** The clip under the playhead on the selected lane, the target of a playhead delete. */
export const lyricClipAtPlayhead = computed<LyricClip | null>(() =>
	clipAt(lyricClips.value, position.value, selectedLyricLane.value) ?? null,
);

/** A clip in the shape the roll's canvas keeps, whose ids are strings like a note's. */
export interface RollLyricClip {
	id: string;
	lane: number;
	tick: number;
	duration: number;
	text: string;
}

/** The clips the surface draws, with string ids; the canvas never sees the session's numeric id. */
export const rollLyricClips = computed<readonly RollLyricClip[]>(() =>
	lyricClips.value.map((clip) => ({
		id: String(clip.id),
		lane: clip.lane,
		tick: clip.tick,
		duration: clip.duration,
		text: clip.text,
	})),
);

/** The id the surface should show selected, or `null` when no clip is picked. */
export const rollSelectedLyricId = computed<string | null>(() =>
	selectedLyricClip.value === null ? null : String(selectedLyricClip.value.id),
);

// A pick the current list no longer holds is dropped, so undo never leaves the panel acting on a
// clip the document has not got.
effect(() => {
	const picked = selectedLyric.value;
	if (picked === null || lyricClips.value.some((clip) => clip.id === picked)) return;
	selectedLyric.value = null;
});

// A clip may name a lane a freshly loaded document has no row for; grow the row list to cover it.
effect(() => {
	const needed = lyricClips.value.reduce((count, clip) => Math.max(count, clip.lane + 1), 0);
	if (needed === 0 || lyricLanes.value.length >= needed) return;
	appendLaneDefinitions(needed);
});

/** Replaces the whole clip list as one undo step, e.g. after a text or JSON import. */
export function setLyrics(next: readonly LyricLine[]): void {
	const clips = next.map((line) => {
		const shaped = line as LyricLine & { lane?: number; duration?: number };
		return createLyricClip({
			lane: shaped.lane ?? 0,
			tick: shaped.tick,
			text: shaped.text,
			duration: shaped.duration,
		});
	});
	commitClips({ value: sortLyricClips(clips), inverse: lyricClips.value });
	selectedLane(0);
}

/** Picks the clip the panel acts on; `null` clears the pick. */
export function selectLyric(id: number | null): void {
	selectedLyric.value = id;
	const clip = id === null ? null : lyricClips.value.find((candidate) => candidate.id === id);
	if (clip) selectedLyricLane.value = clip.lane;
}

/** Picks the lane a new clip lands on. */
export function selectLyricLane(lane: number): void {
	selectedLyricLane.value = clampLane(lane);
}

/** Adds an empty line at a tick on the picked lane and selects it. */
export function addLyricAt(tick: number): LyricClip {
	const created = addLyricClipAt(tick);
	if (created) return created;
	const clip = createLyricClip({ lane: 0, tick, text: '', duration: LYRIC_DEFAULT_DURATION });
	commitClips(addClipOp(lyricClips.value, clip));
	selectLyric(clip.id);
	return clip;
}

/** Drops the picked clip; nothing picked leaves the list as it was. */
export function deleteSelectedLyric(): void {
	const id = selectedLyric.value ?? lyricClipAtPlayhead.value?.id ?? null;
	if (id === null) return;
	deleteLyricClipById(id);
}

/** Moves the picked clip to a tick, keeping its lane and words. */
export function retimeSelectedLyric(tick: number): void {
	const id = selectedLyric.value;
	if (id === null) return;
	moveLyricClipById(id, tick);
}

/** Writes the words of one clip as they are typed; a file trims them when it is written. */
export function setLyricText(id: number, text: string): void {
	commitClips(setClipTextOp(lyricClips.value, id, text));
}

/** Adds a lane at the end of the row list and returns its index, or `-1` at the limit. */
export function addLyricLane(after: number | null = null): number {
	if (lyricLanes.value.length >= LYRIC_LANE_LIMIT) return -1;
	const lane = createLyricLane(defaultLaneName(lyricLanes.value.length), after);
	lyricLanes.value = [...lyricLanes.value, lane];
	const index = lyricLanes.value.length - 1;
	selectedLyricLane.value = index;
	return index;
}

/** Drops a lane and its clips, shifting the rows below it up one. */
export function removeLyricLane(lane: number): void {
	const index = clampLane(lane);
	if (lyricLanes.value.length === 0) return;
	const clips = lyricClips.value;
	const kept = clips
		.filter((clip) => clip.lane !== index)
		.map((clip) => (clip.lane > index ? { ...clip, lane: clip.lane - 1 } : clip));
	commitClips({ value: kept, inverse: clips });
	lyricLanes.value = lyricLanes.value.filter((_, at) => at !== index);
	selectedLyricLane.value = clampLane(Math.min(selectedLyricLane.value, index));
}

/** Renames one lane; the rows keep their indices, so clips stay where they are. */
export function renameLyricLane(lane: number, name: string): void {
	const index = clampLane(lane);
	if (!lyricLanes.value[index]) return;
	const label = name.trim();
	if (!label || lyricLanes.value[index]?.name === label) return;
	lyricLanes.value = lyricLanes.value.map((row, at) =>
		at === index ? { ...row, name: label } : row,
	);
}

/** Places one lane under another NBS layer, reordering the row list and remapping its clips. */
export function moveLyricLane(lane: number, after: number | null): void {
	const index = clampLane(lane);
	const lanes = [...lyricLanes.value];
	const moved = lanes[index];
	if (!moved) return;
	const oldIds = lanes.map((row) => row.id);
	const target = Math.max(-1, after === null ? -1 : Math.round(after));
	const placed = { ...moved, after: target };
	lanes.splice(index, 1);
	const insertAt = laneInsertIndex(lanes, target);
	lanes.splice(insertAt, 0, placed);
	const positions = new Map(lanes.map((row, at) => [row.id, at]));
	const clips = lyricClips.value.map((clip) => {
		const id = oldIds[clip.lane];
		const next = id === undefined ? undefined : positions.get(id);
		return next === undefined || next === clip.lane ? clip : { ...clip, lane: next };
	});
	commitClips({ value: clips, inverse: lyricClips.value });
	lyricLanes.value = lanes;
	selectedLyricLane.value = insertAt;
}

/** Adds a clip at a tick on a lane (the picked one by default) and selects it. */
export function addLyricClipAt(tick: number, lane?: number): LyricClip | null {
	const target = targetLane(lane);
	if (target < 0) return null;
	const existing = clipAt(lyricClips.value, tick, target);
	if (existing) {
		selectLyric(existing.id);
		return existing;
	}
	const clip = createLyricClip({
		lane: target,
		tick,
		text: '',
		duration: LYRIC_DEFAULT_DURATION,
	});
	commitClips(addClipOp(lyricClips.value, clip));
	selectLyric(clip.id);
	return clip;
}

/** Moves one clip; a clip that is gone leaves the list untouched. */
export function moveLyricClipById(id: number, tick: number, lane?: number): void {
	commitClips(moveClipOp(lyricClips.value, id, tick, lane));
}

/** Trims one edge of a clip to a tick. */
export function trimLyricClipById(id: number, edge: 'start' | 'end', tick: number): void {
	commitClips(trimClipOp(lyricClips.value, id, edge, tick));
}

/** Splits one clip at a tick inside it; both halves keep the words. */
export function splitLyricClipAt(id: number, tick: number): void {
	commitClips(splitClipOp(lyricClips.value, id, tick));
}

/** Drops one clip by id, whether the request came from a gesture or the panel. */
export function deleteLyricClipById(id: number): void {
	commitClips(deleteClipOp(lyricClips.value, id));
	if (selectedLyric.value === id) selectedLyric.value = null;
}

/**
 * Writes a quick-add batch as one revision.
 *
 * Append removes only the clips it would cover on the same lane; replace starts from an empty
 * lyric list, which is the choice the legacy dialog offered. Returns the clips it wrote.
 */
export function writeQuickLyrics(
	drafts: readonly LyricClipDraft[],
	mode: 'append' | 'replace',
): readonly LyricClip[] {
	const incoming = drafts
		.filter((draft) => (draft.text ?? '').trim() !== '')
		.map((draft) => createLyricClip(draft));
	if (incoming.length === 0) return [];
	const needed = incoming.reduce((count, clip) => Math.max(count, clip.lane + 1), 0);
	if (lyricLanes.value.length < needed) appendLaneDefinitions(needed);

	const existing = lyricClips.value;
	const kept =
		mode === 'replace'
			? []
			: existing.filter(
					(clip) =>
						!incoming.some(
							(fresh) =>
								fresh.lane === clip.lane &&
								Math.min(fresh.tick + fresh.duration, clip.tick + clip.duration) >
									Math.max(fresh.tick, clip.tick),
						),
				);
	commitClips({ value: sortLyricClips([...kept, ...incoming]), inverse: existing });
	selectLyric(incoming[0]?.id ?? null);
	return incoming;
}

/** Takes the rows and clips a `lyrics.json` read produced, as one undo step. */
export function adoptLyricsJson(
	entries: readonly { tick: number; lane: number; text: string; duration: number }[],
	lanes: readonly unknown[] | null,
): readonly LyricClip[] {
	const highest = entries.reduce((count, entry) => Math.max(count, entry.lane + 1), 0);
	const wanted = Math.max(1, lanes?.length ?? 0, highest);
	const definitions = lanes?.length
		? lanes.slice(0, LYRIC_LANE_LIMIT).map((lane, index) => laneFromJson(lane, index))
		: defaultLaneDefinitions(wanted);
	lyricLanes.value = definitions;
	appendLaneDefinitions(wanted);
	const clips = entries.map((entry) =>
		createLyricClip({
			lane: Math.min(LYRIC_LANE_LIMIT - 1, Math.max(0, entry.lane)),
			tick: entry.tick,
			text: entry.text,
			duration: entry.duration,
		}),
	);
	commitClips({ value: sortLyricClips(clips), inverse: lyricClips.value });
	selectLyric(clips[0]?.id ?? null);
	return clips;
}

/** Takes the lines a project load brought, minting this session's clip identities for them. */
export function adoptProjectLines(lines: readonly ProjectLyricLine[]): readonly LyricClip[] {
	const clips = lines.map((line) =>
		createLyricClip({ lane: 0, tick: line.tick, text: line.text, duration: line.duration }),
	);
	if (clips.length > 0 && lyricLanes.value.length === 0) appendLaneDefinitions(1);
	return clips;
}

/** The lines the project file writes: trimmed words and their length, with no identity or lane. */
export function toProjectLyrics(): ProjectLyricLine[] {
	return lyricClips.value.map((clip) => ({
		tick: clip.tick,
		text: settledText(clip.text),
		duration: clip.duration,
	}));
}

/** The lane definitions a lyrics file carries beside its clips. */
export function lyricLanesForFile(): readonly { name: string; after: number | null }[] {
	return lyricLanes.value.map((lane) => ({ name: lane.name, after: lane.after }));
}

/** Commits one clip edit as a document revision; a no-op edit adds no history step. */
function commitClips(edit: LyricClipEdit): void {
	if (edit.value === edit.inverse) return;
	commit({ kind: 'set-lyrics', lines: edit.value });
}

/** The lane a new clip lands on, adding the first lane when the document has none. */
function targetLane(lane?: number): number {
	if (lyricLanes.value.length === 0) {
		const created = addLyricLane();
		return created < 0 ? -1 : created;
	}
	return clampLane(lane ?? selectedLyricLane.value);
}

/** Appends default rows until the list is long enough, keeping existing names and positions. */
function appendLaneDefinitions(count: number): void {
	const lanes = [...lyricLanes.value];
	if (lanes.length >= count || lanes.length >= LYRIC_LANE_LIMIT) return;
	while (lanes.length < count && lanes.length < LYRIC_LANE_LIMIT) {
		lanes.push(createLyricLane(defaultLaneName(lanes.length)));
	}
	lyricLanes.value = lanes;
}

/** A fresh list of default named rows. */
function defaultLaneDefinitions(count: number): LyricLane[] {
	return Array.from({ length: Math.min(count, LYRIC_LANE_LIMIT) }, (_, index) =>
		createLyricLane(defaultLaneName(index)),
	);
}

/** One row read from a lyrics file, keeping a name and placement the file named. */
function laneFromJson(value: unknown, index: number): LyricLane {
	const record =
		typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
	const rawName = record['name'];
	const name =
		typeof rawName === 'string' && rawName.trim() ? rawName.trim() : defaultLaneName(index);
	const rawAfter = record['after'];
	const after =
		typeof rawAfter === 'number' && Number.isFinite(rawAfter) ? Math.round(rawAfter) : null;
	return createLyricLane(name, after);
}

/** The row a lane lands on inside one `after` bucket, at the end of the existing group. */
function laneInsertIndex(lanes: readonly LyricLane[], after: number): number {
	for (let index = lanes.length - 1; index >= 0; index -= 1) {
		const rowAfter = lanes[index]?.after ?? null;
		if ((rowAfter ?? -1) === after) return index + 1;
	}
	return lanes.length;
}

/** A lane index inside the current row list. */
function clampLane(lane: number): number {
	const last = lyricLanes.value.length - 1;
	if (last < 0) return 0;
	return Math.max(0, Math.min(last, Math.round(Number.isFinite(lane) ? lane : 0)));
}

/** A row's fallback name: the translated word and its one-based number. */
function defaultLaneName(index: number): string {
	return `${t('store.lyrics')} ${index + 1}`;
}

/** Keeps the picked lane beside the picked clip when a caller rewrites both. */
function selectedLane(lane: number): void {
	selectedLyricLane.value = clampLane(lane);
}

