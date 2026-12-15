/**
 * The performance session: which tracks are armed, the count-in and the notes one pass captures.
 *
 * A pass never writes the document while it runs. `capturePress` appends to `recordedNotes` at the
 * tick the playhead reports, and `stopPerformance` commits that list as one undo step, replacing
 * whatever stood on the same slots; a cancelled count-in records nothing.
 *
 * Everything here is session state: it dies with the page and never enters a project file. The
 * setup dialog writes the settings, the keyboard piano feeds the capture path, and the countdown
 * overlay reads the same beat count and accent flag the metronome clicks on.
 */

import { computed, signal } from '@preact/signals';
import type { EditOp } from '@/core/edit/ops';
import { createNote } from '@/core/song/song';
import { TICKS_PER_BEAT, beatsPerBar } from '@/core/music';
import {
	DEFAULT_TEMPO,
	KEY_CENTER,
	KEY_MAX,
	KEY_MIN,
	PAN_CENTER,
	VELOCITY_MAX,
	type Note,
} from '@/core/song/types';
import { t } from './i18n';
import { audition, pausePlayback, seekTo } from './playback';
import { commit, song } from './store/document';
import { activeTrack, currentInstrument } from './store/selection';
import { position } from './store/transport';
import { toast } from './store/ui';

/** Count-in beats a session starts with: two bars of four. */
const DEFAULT_COUNTDOWN = 8;
/** Longest count-in the setup accepts, so a pass cannot be delayed for minutes. */
const MAX_COUNTDOWN = 32;
/** Instrument id of the bundled click sample the metronome plays. */
const METRONOME_INSTRUMENT = 4;
/** Fastest tick the session clock schedules, matching the legacy ten-millisecond floor. */
const MIN_TICK_MS = 10;

/** Whether the session is idle, counting in, or capturing keys. */
export type PerformancePhase = 'idle' | 'countdown' | 'recording';

/** The options one pass is started with. */
export interface PerformanceSettings {
	/** Track ids the pass records into. */
	tracks: readonly number[];
	/** Beats of count-in; `0` starts the pass at once. */
	countdownBeats: number;
	/** Whether the count-in and the pass click. */
	metronome: boolean;
	/** Beats per bar the count-in accents; `0` follows the song's time signature. */
	timeSignature: number;
	/** Passing tempo in ticks per second; `0` follows the tempo-lock policy. */
	tempo: number;
	/** Whether the pass keeps its starting tempo instead of following edits to the song. */
	tempoLocked: boolean;
	/** Whether captured presses round to the snap grid. */
	snapEnabled: boolean;
	/** Snap grid as a division of a whole note: `2` is 1/2, `32` is 1/32. */
	snapDivision: number;
	/** Whether holding a key fills the held span with notes. */
	sustainRecord: boolean;
	/** Whether an external MIDI device feeds the pass. */
	midiDevice: boolean;
}

/** Snap divisions the setup offers, mirroring the legacy `1/2`…`1/32` picker. */
export const SNAP_DIVISIONS = [2, 4, 8, 16, 32] as const;

/** Beat counts the setup offers, mirroring the legacy `4/4`, `2/4`, `3/4` picker. */
export const TIME_SIGNATURES = [4, 2, 3] as const;

const DEFAULT_SETTINGS: PerformanceSettings = {
	tracks: [],
	countdownBeats: DEFAULT_COUNTDOWN,
	metronome: true,
	timeSignature: 0,
	tempo: 0,
	tempoLocked: true,
	snapEnabled: false,
	snapDivision: 4,
	sustainRecord: false,
	midiDevice: false,
};

export const performancePhase = signal<PerformancePhase>('idle');
export const performanceSettings = signal<PerformanceSettings>(DEFAULT_SETTINGS);
/** Track ids the next pass records into, a projection of the settings. */
export const armedTracks = computed<readonly number[]>(() => performanceSettings.value.tracks);
/** Beats left on the count-in, the number the overlay draws. */
export const countdown = signal(0);
/** Count-in left in ticks at the pass tempo, for a progress strip or a click track. */
export const countdownTicks = computed(() => countdown.value * TICKS_PER_BEAT);
/** Whether the count-in beat just shown is the first of a bar. */
export const countdownDownbeat = signal(false);
/** Notes captured by the running pass, or by the last finished pass once it commits. */
export interface RecordedNote {
	track: number;
	note: Note;
}

export const recordedNotes = signal<readonly RecordedNote[]>([]);
/** Whether the session is capturing keys now. */
export const isRecording = computed(() => performancePhase.value === 'recording');

let countdownTimer: ReturnType<typeof setTimeout> | null = null;
let recordTimer: ReturnType<typeof setTimeout> | null = null;
let lockedTempo = DEFAULT_TEMPO;
let countdownIndex = 0;
let recordTicks = 0;
const heldNotes = new Map<number, HeldPress>();

/** One key held during a pass: the note it captured, where it starts and the grid it snaps to. */
interface HeldPress {
	track: number;
	note: Note;
	startTick: number;
	gridStep: number;
}

/** Keeps the armed track id list, a session surface can arm or disarm one track at a time. */
export function setArmedTracks(tracks: readonly number[]): void {
	const ids = new Set(song.value.tracks.map((track) => track.id));
	const next = [...new Set(tracks.map((track) => Math.round(track)))].filter((id) => ids.has(id));
	performanceSettings.value = { ...performanceSettings.value, tracks: next };
}

/** Stores the options a dialog edits; tracks keep their own setter so an empty list stays empty. */
export function updatePerformanceSettings(patch: Partial<Omit<PerformanceSettings, 'tracks'>>): void {
	const current = performanceSettings.value;
	const countdownBeats = patch.countdownBeats ?? current.countdownBeats;
	performanceSettings.value = {
		...current,
		countdownBeats: clampCountdown(countdownBeats),
		metronome: patch.metronome ?? current.metronome,
		timeSignature: patch.timeSignature === undefined ? current.timeSignature : clampSignature(patch.timeSignature),
		tempo: patch.tempo === undefined ? current.tempo : clampTempo(patch.tempo),
		tempoLocked: patch.tempoLocked ?? current.tempoLocked,
		snapEnabled: patch.snapEnabled ?? current.snapEnabled,
		snapDivision: patch.snapDivision === undefined ? current.snapDivision : clampDivision(patch.snapDivision),
		sustainRecord: patch.sustainRecord ?? current.sustainRecord,
		midiDevice: patch.midiDevice ?? current.midiDevice,
	};
}

/** Starts a count-in, then records; starting while busy ends the previous pass first. */
export function startPerformance(next: Partial<PerformanceSettings> = {}): void {
	stopPerformance();
	const settings = normalizeSettings({ ...performanceSettings.value, ...next });
	performanceSettings.value = settings;
	recordedNotes.value = [];
	heldNotes.clear();
	if (settings.tracks.length === 0) {
		toast(t('toast.noTracks'), 'error');
		return;
	}
	pausePlayback();
	lockedTempo = song.value.tempo;
	countdownIndex = 0;
	recordTicks = 0;
	if (settings.countdownBeats === 0) {
		beginRecording();
		return;
	}
	performancePhase.value = 'countdown';
	tickCountdown();
}

/** Ends a count-in or a pass; the notes of a finished pass land as one undo step. */
export function stopPerformance(): void {
	const wasRecording = performancePhase.value === 'recording';
	clearTimers();
	performancePhase.value = 'idle';
	countdown.value = 0;
	countdownDownbeat.value = false;
	heldNotes.clear();
	if (wasRecording) commitRecorded();
}

/**
 * Captures one pressed key at the playhead on the first armed track.
 *
 * The caller has already auditioned the note; this path only book-keeps the pass, so a key held
 * down is one note and a second press on the same key does not stack copies. A pass started at a
 * negative position records there, so the capture keeps the tick the playhead reports.
 */
export function capturePress(key: number, velocity = 100): void {
	if (performancePhase.value !== 'recording') return;
	const pianoKey = clampKey(key);
	if (heldNotes.has(pianoKey)) return;
	const settings = performanceSettings.value;
	const rawTick = Math.round(position.value);
	const gridStep = settings.snapEnabled ? snapStep(settings.snapDivision) : 1;
	const tick = settings.snapEnabled ? snapTick(rawTick, gridStep) : rawTick;
	const track = freeTrack();
	if (track === null) return;
	const note = createNote({
		tick,
		instrument: currentInstrument.value,
		key: pianoKey,
		velocity: clampVelocity(velocity),
	});
	heldNotes.set(pianoKey, { track, note, startTick: tick, gridStep });
	recordedNotes.value = [
		...recordedNotes.value.filter((entry) => !(entry.track === track && entry.note.tick === tick && entry.note.key === pianoKey)),
		{ track, note },
	];
}

/** Releases one key; with sustain recording on, the held span is filled at the snap grid. */
export function captureRelease(key: number): void {
	const pianoKey = clampKey(key);
	const held = heldNotes.get(pianoKey);
	heldNotes.delete(pianoKey);
	if (!held || performancePhase.value !== 'recording') return;
	if (!performanceSettings.value.sustainRecord) return;
	const end = snapTick(Math.round(position.value), held.gridStep);
	const filled: RecordedNote[] = [];
	for (let tick = held.startTick + held.gridStep; tick <= end; tick += held.gridStep) {
		filled.push({
			track: held.track,
			note: createNote({
				tick,
				instrument: held.note.instrument,
				key: held.note.key,
				velocity: held.note.velocity,
			}),
		});
	}
	if (filled.length === 0) return;
	const filledSlots = new Set(filled.map((entry) => `${entry.track}:${entry.note.tick}:${entry.note.key}`));
	recordedNotes.value = [
		...recordedNotes.value.filter((entry) => !filledSlots.has(`${entry.track}:${entry.note.tick}:${entry.note.key}`)),
		...filled,
	];
}

/** Runs the count-in one beat at a time, clicking the accented beat of each bar. */
function tickCountdown(): void {
	const settings = performanceSettings.value;
	if (performancePhase.value !== 'countdown') return;
	if (countdownIndex >= settings.countdownBeats) {
		beginRecording();
		return;
	}
	const downbeat = countdownIndex % countInBeats() === 0;
	countdown.value = settings.countdownBeats - countdownIndex;
	countdownDownbeat.value = downbeat;
	if (settings.metronome) playClick(downbeat);
	countdownIndex++;
	countdownTimer = setTimeout(tickCountdown, beatMs());
}

/** Opens the pass at the playhead and starts the tick clock that moves it. */
function beginRecording(): void {
	clearTimer('countdown');
	performancePhase.value = 'recording';
	countdown.value = 0;
	countdownDownbeat.value = false;
	recordTicks = 0;
	recordedNotes.value = [];
	heldNotes.clear();
	if (performanceSettings.value.metronome) playClick(true);
	recordTimer = setTimeout(stepRecording, tickMs());
}

/** Advances the playhead one tick and clicks the metronome on every beat boundary. */
function stepRecording(): void {
	if (performancePhase.value !== 'recording') return;
	seekTo(position.value + 1);
	recordTicks++;
	const beat = countInBeats();
	if (performanceSettings.value.metronome && recordTicks % TICKS_PER_BEAT === 0) {
		playClick((recordTicks / TICKS_PER_BEAT) % beat === 0);
	}
	recordTimer = setTimeout(stepRecording, tickMs());
}

/** Commits every captured track note as one batch. */
function commitRecorded(): void {
	const captured = uniqueSlots(recordedNotes.value);
	if (captured.length === 0) {
		recordedNotes.value = [];
		return;
	}
	const byTrack = new Map<number, Note[]>();
	const slots = new Map<number, Set<string>>();
	for (const entry of captured) {
		const list = byTrack.get(entry.track) ?? [];
		list.push(entry.note);
		byTrack.set(entry.track, list);
		const slotSet = slots.get(entry.track) ?? new Set<string>();
		slotSet.add(`${entry.note.tick}:${entry.note.key}`);
		slots.set(entry.track, slotSet);
	}
	const doomed = new Set<number>();
	for (const track of song.value.tracks) {
		const slotSet = slots.get(track.id);
		if (!slotSet) continue;
		for (const note of track.notes) if (slotSet.has(`${note.tick}:${note.key}`)) doomed.add(note.id);
	}
	const ops: EditOp[] = [];
	if (doomed.size > 0) ops.push({ kind: 'remove-notes', ids: [...doomed] });
	for (const [track, notes] of byTrack) ops.push({ kind: 'add-notes', track, notes });
	commit(ops);
	recordedNotes.value = captured;
	toast(t('toast.performanceRecorded', { count: captured.length }), 'success');
}

/** The first armed track id, falling back to the active track. */
function freeTrack(): number | null {
	const tracks = performanceSettings.value.tracks;
	const ids = new Set(song.value.tracks.map((track) => track.id));
	const armed = tracks.find((id) => ids.has(id));
	if (armed !== undefined) return armed;
	return ids.has(activeTrack.value) ? activeTrack.value : song.value.tracks[0]?.id ?? null;
}

/** Beats the count-in accents: the setup's choice, or the song's own time signature when unset. */
function countInBeats(): number {
	const chosen = performanceSettings.value.timeSignature;
	return beatsPerBar(chosen >= 2 ? chosen : song.value.timeSignature);
}

/** Grid step in ticks for a snap division of a whole note, matching the legacy computation. */
function snapStep(division: number): number {
	return Math.max(1, Math.round((TICKS_PER_BEAT * 4) / division));
}

/** Rounds a tick to the nearest point of the snap grid. */
function snapTick(tick: number, step: number): number {
	return Math.round(tick / step) * step;
}

/** The tempo the count-in and the pass clock run at, fixed at start while locked. */
function clockTempo(): number {
	const chosen = performanceSettings.value.tempo;
	if (Number.isFinite(chosen) && chosen > 0) return chosen;
	const tempo = performanceSettings.value.tempoLocked ? lockedTempo : song.value.tempo;
	return Number.isFinite(tempo) && tempo > 0 ? tempo : 1;
}

function tickMs(): number {
	return Math.max(MIN_TICK_MS, 1000 / clockTempo());
}

function beatMs(): number {
	return Math.max(MIN_TICK_MS, (1000 / clockTempo()) * TICKS_PER_BEAT);
}

/** One metronome click: the bundled click sample, louder on the first beat of a bar. */
function playClick(accent: boolean): void {
	audition({
		instrument: METRONOME_INSTRUMENT,
		key: KEY_CENTER,
		velocity: accent ? VELOCITY_MAX : Math.round(VELOCITY_MAX / 2),
		pan: PAN_CENTER,
		detune: 0,
	});
}

/** Clamps a stored setting to the count-in the clock can show. */
function clampCountdown(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_COUNTDOWN;
	return Math.min(MAX_COUNTDOWN, Math.max(0, Math.round(value)));
}

/** Clamps a time signature to a bar the count-in can accent, or `0` to follow the song. */
function clampSignature(value: number): number {
	if (!Number.isFinite(value) || value <= 0) return 0;
	return Math.min(16, Math.max(2, Math.round(value)));
}

/** Clamps a passing tempo to the range the model can schedule, or `0` to follow the song. */
function clampTempo(value: number): number {
	if (!Number.isFinite(value) || value <= 0) return 0;
	return Math.min(655.35, Math.max(0.01, value));
}

/** Clamps a snap division to the legacy picker's values. */
function clampDivision(value: number): number {
	if (!Number.isFinite(value)) return 4;
	return SNAP_DIVISIONS.includes(value as (typeof SNAP_DIVISIONS)[number])
		? Math.round(value)
		: 4;
}

/** Resolves an input set to the open song, falling back to the active track when none survives. */
function normalizeSettings(input: PerformanceSettings): PerformanceSettings {
	const ids = new Set(song.value.tracks.map((track) => track.id));
	const tracks = [...new Set(input.tracks.map((track) => Math.round(track)))].filter((id) => ids.has(id));
	return {
		tracks: tracks.length > 0 ? tracks : defaultTracks(),
		countdownBeats: clampCountdown(input.countdownBeats),
		metronome: input.metronome,
		timeSignature: clampSignature(input.timeSignature),
		tempo: clampTempo(input.tempo),
		tempoLocked: input.tempoLocked,
		snapEnabled: input.snapEnabled,
		snapDivision: clampDivision(input.snapDivision),
		sustainRecord: input.sustainRecord,
		midiDevice: input.midiDevice,
	};
}

/** The track a pass starts on when the setup was never opened: the active track. */
function defaultTracks(): number[] {
	const ids = new Set(song.value.tracks.map((track) => track.id));
	if (ids.has(activeTrack.value)) return [activeTrack.value];
	return song.value.tracks[0] ? [song.value.tracks[0].id] : [];
}

/** One note per track, tick and key, the last captured press winning. */
function uniqueSlots(entries: readonly RecordedNote[]): RecordedNote[] {
	const bySlot = new Map<string, RecordedNote>();
	for (const entry of entries) bySlot.set(`${entry.track}:${entry.note.tick}:${entry.note.key}`, entry);
	return [...bySlot.values()];
}

function clampKey(key: number): number {
	if (!Number.isFinite(key)) return KEY_CENTER;
	return Math.min(KEY_MAX, Math.max(KEY_MIN, Math.round(key)));
}

function clampVelocity(velocity: number): number {
	if (!Number.isFinite(velocity)) return VELOCITY_MAX;
	return Math.min(VELOCITY_MAX, Math.max(1, Math.round(velocity)));
}

function clearTimers(): void {
	clearTimer('countdown');
	clearTimer('record');
}

function clearTimer(timer: 'countdown' | 'record'): void {
	if (timer === 'countdown' && countdownTimer !== null) {
		clearTimeout(countdownTimer);
		countdownTimer = null;
	}
	if (timer === 'record' && recordTimer !== null) {
		clearTimeout(recordTimer);
		recordTimer = null;
	}
}
