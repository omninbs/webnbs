/**
 * The open document's audio lanes and clips: the roll's extra rows and the imported sounds on them.
 *
 * Clips are document data. They live in the document's existing extras, one value per audio clip, so
 * moving a block, trimming its edge or dropping a clip commits one revision and undoes with the same
 * Ctrl+Z as a note. Lane definitions are the row layout around those clips: this store keeps them,
 * names them and remaps clip indices when a lane moves. Decoded buffers are session data — an
 * `AudioBuffer` cannot enter a document — so the revision keeps a clip's placement, the session keeps
 * its sound, and a clip whose buffer is gone reads as missing rather than disappearing.
 */

import { computed, effect, signal } from '@preact/signals';
import {
	clipAt,
	createAudioClip,
	createAudioLane,
	deleteAudioClip as deleteClipOp,
	insertAudioClip,
	moveAudioClip as moveClipOp,
	setAudioClipGain as setClipGainOp,
	setAudioClipMuted as setClipMutedOp,
	trimAudioClip as trimClipOp,
	AUDIO_DEFAULT_GAIN,
	AUDIO_LANE_LIMIT,
	MAX_AUDIO_GAIN,
	type AudioClip,
	type AudioClipEdit,
	type AudioLane,
} from '@/core/audio/clip';
import type { Roll } from '@/engine/roll/roll';
import { audioClips, commit, song } from './document';
import { position } from './transport';
import { t } from '../i18n';

export { audioClips };

/** One decoded sound the session holds; the buffer is never written into the document. */
export interface AudioBufferEntry {
	/** Name the file was imported under. */
	name: string;
	/** Decoded samples, shared with the roll and any player that reads them. */
	buffer: AudioBuffer;
	/** Length in seconds, kept beside the buffer so a projection need not read it. */
	duration: number;
}

/** Where an imported file lands: the new lane's name, its linear clip gain, its mute and the playhead. */
export interface AudioImportPlacement {
	laneName: string;
	gain: number;
	muted: boolean;
	tick: number;
}

/** One clip as the roll's `audioClips` field carries it. */
export interface RollAudioClip {
	id: string;
	lane: number;
	tick: number;
	dur: number;
	offsetSec: number;
	bufferId: string;
	gain: number;
	name: string;
	muted: boolean;
	missing: boolean;
}

/** Row definitions in roll order; a clip names its row by this array's index. */
export const audioLanes = signal<readonly AudioLane[]>([]);

/** Decoded buffers keyed by the id a clip names; replaced as a whole when a file is imported. */
export const audioBuffers = signal<Record<string, AudioBufferEntry>>({});

/** Id of the clip the interface acts on, or `null` when no clip is picked. */
export const selectedAudioClip = signal<number | null>(null);

/** Lane a new clip lands on when the command does not name one. */
export const selectedAudioLane = signal(0);

/** Buffer a new clip borrows when its command names none: the file imported last. */
export const selectedAudioBuffer = signal<string | null>(null);

/** The clip under the playhead on the picked lane, the target of a playhead delete. */
export const audioClipAtPlayhead = computed<AudioClip | null>(() =>
	clipAt(audioClips.value, position.value, selectedAudioLane.value) ?? null,
);

/** Row definitions with the roll's own array shape, ready for its lane setter. */
export const rollAudioLanes = computed<AudioLane[]>(() => [...audioLanes.value]);

/** The buffer table the roll reads, or `null` while the session has no audio. */
export const rollAudioBuffers = computed<Record<string, AudioBufferEntry> | null>(() => {
	const map = audioBuffers.value;
	return Object.keys(map).length > 0 ? map : null;
});

/** The clip list as the roll paints it, buffer names and missing state included. */
export const rollAudioClips = computed<RollAudioClip[]>(() => {
	const buffers = audioBuffers.value;
	return audioClips.value.map((clip) => {
		const entry = buffers[clip.bufferId];
		return {
			id: String(clip.id),
			lane: clip.lane,
			tick: clip.startTick,
			dur: clip.lengthTicks,
			offsetSec: 0,
			bufferId: clip.bufferId,
			gain: clip.gain,
			name: clip.name || entry?.name || t('store.missingAudio'),
			muted: clip.muted,
			missing: !entry,
		};
	});
});

/** The id the surface should show selected, or `null` when no clip is picked. */
export const rollSelectedAudioClipId = computed<string | null>(() => {
	const id = selectedAudioClip.value;
	if (id === null) return null;
	return audioClips.value.some((clip) => clip.id === id) ? String(id) : null;
});

// A pick the current list no longer holds is dropped, so undo never leaves the panel acting on a
// clip the document has not got.
effect(() => {
	const picked = selectedAudioClip.value;
	if (picked === null || audioClips.value.some((clip) => clip.id === picked)) return;
	selectedAudioClip.value = null;
});

// A clip may name a lane a freshly loaded document has no row for; grow the row list to cover it.
effect(() => {
	const needed = audioClips.value.reduce((count, clip) => Math.max(count, clip.lane + 1), 0);
	if (needed === 0 || audioLanes.value.length >= needed) return;
	appendLaneDefinitions(needed);
});

// A lane deletion or a shorter row list must not leave the pick beyond the end.
effect(() => {
	const last = audioLanes.value.length - 1;
	if (selectedAudioLane.value <= last || last < 0) return;
	selectedAudioLane.value = last;
});

/** The single decode context: decoding needs one, and a silent context is enough to read samples. */
let decodeContext: AudioContext | null = null;

/** Decodes one user file, copying the bytes because `decodeAudioData` detaches what it is given. */
export async function decodeAudioFile(bytes: Uint8Array): Promise<AudioBuffer> {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return ensureDecodeContext().decodeAudioData(copy.buffer);
}

/** The shared context, created on first decode; it never produces sound of its own. */
function ensureDecodeContext(): AudioContext {
	decodeContext ??= new AudioContext();
	return decodeContext;
}

let nextBufferId = 1;

/** Registers a decoded sound for this session and returns the id a clip names. */
export function registerAudioBuffer(name: string, buffer: AudioBuffer): string {
	nextBufferId += 1;
	const id = `ab${nextBufferId}_${Date.now().toString(36)}`;
	const duration = Number.isFinite(buffer.duration) ? buffer.duration : 0;
	const label = name.trim() || `${t('store.audio')} ${nextBufferId}`;
	audioBuffers.value = { ...audioBuffers.value, [id]: { name: label, buffer, duration } };
	selectedAudioBuffer.value = id;
	return id;
}

/** Decodes and registers one file in one step, the path an import command takes. */
export async function importAudioBytes(name: string, bytes: Uint8Array): Promise<string> {
	const buffer = await decodeAudioFile(bytes);
	return registerAudioBuffer(name, buffer);
}

/** Ticks an audio duration covers at the song's current tempo, always at least one. */
export function secondsToTicks(seconds: number): number {
	const tempo = Number.isFinite(song.value.tempo) && song.value.tempo > 0 ? song.value.tempo : 20;
	const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
	return Math.max(1, Math.round(safe * tempo));
}

/** Picks the clip the interface acts on; `null` clears the pick. */
export function selectAudioClip(id: number | null): void {
	selectedAudioClip.value = id;
	const clip = id === null ? null : audioClips.value.find((candidate) => candidate.id === id);
	if (clip) selectedAudioLane.value = clip.lane;
}

/** Picks the lane a new clip lands on. */
export function selectAudioLane(lane: number): void {
	selectedAudioLane.value = clampLane(lane);
}

/** Adds a lane at the end of its `after` group and returns its index, or `-1` at the limit. */
export function addAudioLane(name?: string, after: number | null = null): number {
	if (audioLanes.value.length >= AUDIO_LANE_LIMIT) return -1;
	const target = clampAfter(after);
	const lane = createAudioLane(name?.trim() || defaultLaneName(audioLanes.value.length), target);
	const lanes = [...audioLanes.value];
	lanes.splice(laneInsertIndex(lanes, target), 0, lane);
	audioLanes.value = lanes;
	const index = lanes.findIndex((row) => row.id === lane.id);
	selectedAudioLane.value = index < 0 ? lanes.length - 1 : index;
	return selectedAudioLane.value;
}

/** Drops a lane and its clips, shifting the rows below it up one as one revision. */
export function removeAudioLane(lane: number): boolean {
	if (audioLanes.value.length === 0) return false;
	const index = clampLane(lane);
	const clips = audioClips.value;
	const removes = clips.some((clip) => clip.lane === index);
	const shifts = clips.some((clip) => clip.lane > index);
	if (removes || shifts) {
		const kept = clips
			.filter((clip) => clip.lane !== index)
			.map((clip) => (clip.lane > index ? { ...clip, lane: clip.lane - 1 } : clip));
		commitClips({ value: kept, inverse: clips });
	}
	audioLanes.value = audioLanes.value.filter((_, at) => at !== index);
	selectedAudioLane.value = clampLane(Math.min(selectedAudioLane.value, index));
	return true;
}

/** Renames one lane; the rows keep their indices, so clips stay where they are. */
export function renameAudioLane(lane: number, name: string): boolean {
	const index = clampLane(lane);
	const label = name.trim();
	const current = audioLanes.value[index];
	if (!current || !label || current.name === label) return false;
	audioLanes.value = audioLanes.value.map((row, at) =>
		at === index ? { ...row, name: label } : row,
	);
	return true;
}

/** Places one lane under another track row, reordering the row list and remapping its clips. */
export function moveAudioLane(lane: number, after: number | null): boolean {
	const index = clampLane(lane);
	const lanes = [...audioLanes.value];
	const current = lanes[index];
	if (!current) return false;
	const target = clampAfter(after);
	const alreadyLast = !lanes
		.slice(index + 1)
		.some((row) => (row.after ?? -1) === target);
	if ((current.after ?? -1) === target && alreadyLast) return false;
	const oldIds = lanes.map((row) => row.id);
	lanes.splice(index, 1);
	const moved = { ...current, after: target };
	lanes.splice(laneInsertIndex(lanes, target), 0, moved);
	const positions = new Map(lanes.map((row, at) => [row.id, at]));
	const clips = audioClips.value;
	let changed = false;
	const remapped = clips.map((clip) => {
		const id = oldIds[clip.lane];
		const next = id === undefined ? undefined : positions.get(id);
		if (next === undefined || next === clip.lane) return clip;
		changed = true;
		return { ...clip, lane: next };
	});
	if (changed) commitClips({ value: remapped, inverse: clips });
	audioLanes.value = lanes;
	selectedAudioLane.value = positions.get(moved.id) ?? index;
	return true;
}

/** Toggles one lane's mute, or sets it when `muted` is given. */
export function setAudioLaneMuted(lane: number, muted?: boolean): boolean {
	const index = clampLane(lane);
	const current = audioLanes.value[index];
	if (!current) return false;
	const next = muted === undefined ? !current.muted : muted;
	if (next === current.muted) return false;
	audioLanes.value = audioLanes.value.map((row, at) =>
		at === index ? { ...row, muted: next } : row,
	);
	return true;
}

/** Sets one lane's linear gain, clamped to `0`–`2`. */
export function setAudioLaneGain(lane: number, gain: number): boolean {
	const index = clampLane(lane);
	const current = audioLanes.value[index];
	if (!current) return false;
	const next = Number.isFinite(gain) ? Math.max(0, Math.min(MAX_AUDIO_GAIN, gain)) : AUDIO_DEFAULT_GAIN;
	if (next === current.gain) return false;
	audioLanes.value = audioLanes.value.map((row, at) =>
		at === index ? { ...row, gain: next } : row,
	);
	return true;
}

/** Adds a clip at a tick on a lane (the picked one by default) and selects it. */
export function addAudioClipAt(tick: number, lane?: number, bufferId?: string): AudioClip | null {
	const sound = resolveBuffer(bufferId, lane);
	if (!sound) return null;
	const target = targetLane(lane);
	const clip = createAudioClip({
		lane: target,
		startTick: tick,
		lengthTicks: secondsToTicks(sound.entry.duration),
		bufferId: sound.id,
		name: sound.entry.name,
		gain: AUDIO_DEFAULT_GAIN,
	});
	commitClips(insertAudioClip(audioClips.value, clip));
	selectAudioClip(clip.id);
	return clip;
}

/** Places a just-imported file on a new lane at the playhead; `null` when the buffer is gone. */
export function addAudioClipFromImport(
	bufferId: string,
	placement: AudioImportPlacement,
): AudioClip | null {
	const entry = audioBuffers.value[bufferId];
	if (!entry) return null;
	const lane = addAudioLane(placement.laneName || entry.name);
	if (lane < 0) return null;
	if (placement.muted) setAudioLaneMuted(lane, true);
	const clip = createAudioClip({
		lane,
		startTick: placement.tick,
		lengthTicks: secondsToTicks(entry.duration),
		bufferId,
		name: entry.name,
		gain: placement.gain,
	});
	commitClips(insertAudioClip(audioClips.value, clip));
	selectedAudioBuffer.value = bufferId;
	selectAudioClip(clip.id);
	return clip;
}

/** Moves one clip; a clip that is gone leaves the list untouched. */
export function moveAudioClipById(id: number, startTick: number, lane?: number): void {
	commitClips(moveClipOp(audioClips.value, id, startTick, lane));
}

/** Trims one edge of a clip to a tick. */
export function trimAudioClipById(id: number, edge: 'start' | 'end', tick: number): void {
	commitClips(trimClipOp(audioClips.value, id, edge, tick));
}

/** Sets one clip's gain, clamped to `0`–`2`. */
export function setAudioClipGainById(id: number, gain: number): void {
	commitClips(setClipGainOp(audioClips.value, id, gain));
}

/** Silences or restores one clip without touching its lane. */
export function setAudioClipMutedById(id: number, muted: boolean): void {
	commitClips(setClipMutedOp(audioClips.value, id, muted));
}

/** Drops one clip by id, whether the request came from a gesture or the panel. */
export function deleteAudioClipById(id: number): void {
	commitClips(deleteClipOp(audioClips.value, id));
	if (selectedAudioClip.value === id) selectedAudioClip.value = null;
}

/** Pushes every audio value into the roll, the one call the host's wiring needs. */
export function syncAudioToRoll(roll: Roll): void {
	roll.setAudioLanes(rollAudioLanes.value);
	roll.setAudioBuffers(rollAudioBuffers.value);
	roll.audioClips = rollAudioClips.value;
	roll.audioSelectedId = rollSelectedAudioClipId.value;
	roll.requestFullRedraw();
}

/** Keeps the roll in step with the stores; the returned function unsubscribes and keeps nothing. */
export function watchAudioToRoll(roll: Roll): () => void {
	return effect(() => syncAudioToRoll(roll));
}

/** Commits one clip edit as a document revision; a no-op edit adds no history step. */
function commitClips(edit: AudioClipEdit): void {
	if (edit.value === edit.inverse) return;
	commit({ kind: 'set-audio', clips: edit.value });
}

/** The lane a new clip lands on, adding the first lane when the document has none. */
function targetLane(lane?: number): number {
	if (audioLanes.value.length === 0) {
		const created = addAudioLane();
		if (created >= 0) return created;
	}
	return clampLane(lane ?? selectedAudioLane.value);
}

/** The buffer a new clip names: explicit first, then the last import, the lane and the only file. */
function resolveBuffer(
	bufferId: string | undefined,
	lane: number | undefined,
): { id: string; entry: AudioBufferEntry } | null {
	const buffers = audioBuffers.value;
	if (bufferId !== undefined) {
		const entry = buffers[bufferId];
		return entry ? { id: bufferId, entry } : null;
	}
	const explicit = selectedAudioBuffer.value;
	if (explicit && buffers[explicit]) return { id: explicit, entry: buffers[explicit] };
	const onLane = bufferOnLane(lane);
	if (onLane && buffers[onLane]) return { id: onLane, entry: buffers[onLane] };
	const first = Object.keys(buffers)[0];
	return first ? { id: first, entry: buffers[first] } : null;
}

/** The buffer the last clip on a lane used, so a second clip repeats that sound. */
function bufferOnLane(lane: number | undefined): string | null {
	if (lane === undefined) return null;
	const clips = audioClips.value;
	for (let index = clips.length - 1; index >= 0; index -= 1) {
		const clip = clips[index];
		if (clip && clip.lane === lane) return clip.bufferId;
	}
	return null;
}

/** Appends default rows until the list is long enough, keeping existing names and positions. */
function appendLaneDefinitions(count: number): void {
	const lanes = [...audioLanes.value];
	while (lanes.length < count && lanes.length < AUDIO_LANE_LIMIT) {
		lanes.push(createAudioLane(defaultLaneName(lanes.length)));
	}
	audioLanes.value = lanes;
}

/** The row a lane lands on inside one `after` bucket, at the end of the existing group. */
function laneInsertIndex(lanes: readonly AudioLane[], after: number): number {
	for (let index = lanes.length - 1; index >= 0; index -= 1) {
		const rowAfter = lanes[index]?.after ?? -1;
		if (rowAfter === after) return index + 1;
	}
	return lanes.length;
}

/** An insertion position clamped to the song's tracks; `null` means under the last one. */
function clampAfter(after: number | null): number {
	const last = Math.max(0, song.value.tracks.length) - 1;
	if (after === null || !Number.isFinite(after)) return last;
	return Math.max(-1, Math.min(last, Math.round(after)));
}

/** A lane index inside the current row list. */
function clampLane(lane: number): number {
	const last = audioLanes.value.length - 1;
	if (last < 0) return 0;
	return Math.max(0, Math.min(last, Math.round(Number.isFinite(lane) ? lane : 0)));
}

/** A row's fallback name: the translated word and its one-based number. */
function defaultLaneName(index: number): string {
	return `${t('store.audio')} ${index + 1}`;
}
