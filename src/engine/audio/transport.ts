/**
 * Playback clock and note scheduler over the audio engine.
 *
 * The audio clock is the master: an anchor maps ticks to absolute `AudioContext` seconds and every
 * onset is scheduled ahead of time on that map, so the picture can never speed up or fall behind
 * the sound. A timer wakes the scheduler; it is never the clock itself.
 *
 * The transport owns the position and asks its host for the notes on every pass, so editing during
 * playback is heard without a restart, and the visual position is always derived from the clock.
 * A tick may be negative: the anchor is an ordinary tick and the cursor is still `Math.ceil` of it, so
 * a playhead left of zero schedules the negative notes it walks through.
 */

import { DEFAULT_TEMPO, type Note } from '@/core/song/types';

import type { AudioEngine } from './engine';
import { onsetJitter } from './jitter';

export interface LoopRange {
	/** First tick of the loop, inclusive. */
	from: number;
	/** Last tick of the loop, inclusive. */
	to: number;
}

export interface TransportOptions {
	/** Notes to play; read again whenever the returned array changes identity. */
	getNotes: () => readonly Note[];
	/** Initial speed in ticks per second. Defaults to the NBS tempo. */
	tempo?: number;
	/** Loop region to start with, or `null` to play through. */
	loop?: LoopRange | null;
	/**
	 * Repeat passes the loop may play; `0` or absent means forever. Read at every wrap, so a count
	 * the user edits during playback takes effect on the next pass.
	 */
	getLoopCount?: () => number;
	/** Tick a non-looping pass ends at; defaults to never ending. */
	getEndTick?: () => number;
	/** Called once when the last pass ends, whether it ran once or as many times as the loop allows. */
	onEnd?: () => void;
	/** Gain of a layer, `0`–`1`, applied to every onset in it. */
	getLayerVolume?: (layer: number) => number;
	/** Called with the derived position whenever it crosses a tick boundary. */
	onPositionChange?: (tick: number) => void;
}

export interface Transport {
	/** Starts playing at `fromTick`, killing anything that was still sounding; the tick may sit left of zero. */
	start(fromTick: number): void;
	/** Halts playback where it stands; `seek` is what moves the position afterwards. */
	stop(): void;
	/** Jumps to `tick`, whether playing or not, and silences everything already scheduled; the tick may sit left of zero. */
	seek(tick: number): void;
	setTempo(ticksPerSecond: number): void;
	setLoop(range: LoopRange | null): void;
	/** Current tick derived from the audio clock while playing, the last seek otherwise. */
	position(): number;
}

/** Scheduler wake interval; the lookahead covers several of these, so a late wake costs nothing. */
const SCHEDULE_INTERVAL_MS = 20;

/** Onsets are queued this far ahead of the audio clock. */
const LOOKAHEAD_SECONDS = 0.12;

/** A wake later than this has missed its ticks; they are skipped rather than dumped together. */
const LATE_SECONDS = 0.02;

/** A position change smaller than this is the same instant; time below a tick is still real. */
const EMIT_EPSILON = 0.001;

/** Ticks already visited in the current loop pass, before the wrap the clock still reads. */
interface PendingWrap {
	/** Absolute audio time at which the clock crosses into the next pass. */
	time: number;
	/** Offset that turns the post-wrap tick back into the pre-wrap one. */
	offset: number;
}

export function createTransport(engine: AudioEngine, options: TransportOptions): Transport {
	let tempo = clampTempo(options.tempo ?? DEFAULT_TEMPO);
	let loop = options.loop ? normalizeLoop(options.loop) : null;
	/** Mapping between the audio clock and ticks; rebuilt on every jump. */
	let anchor = { time: 0, tick: 0 };
	/** Next tick the scheduler has not queued yet. */
	let cursor = 0;
	let playing = false;
	let timer: ReturnType<typeof setInterval> | null = null;
	let pendingWraps: PendingWrap[] = [];
	let indexedNotes: readonly Note[] | null = null;
	let notesByTick = new Map<number, Note[]>();
	let lastEmitted = -1;
	/** Passes over the loop window completed since the last start or seek. */
	let passes = 0;

	function start(fromTick: number): void {
		if (playing) stop();
		const tick = Number.isFinite(fromTick) ? fromTick : 0;
		anchor = { time: engine.currentTime(), tick };
		// The clock is fractional; the scheduler walks whole ticks, so no onset is ever skipped.
		cursor = Math.ceil(tick);
		passes = 0;
		pendingWraps = [];
		lastEmitted = -1;
		playing = true;
		timer = setInterval(pump, SCHEDULE_INTERVAL_MS);
		pump();
	}

	function stop(): void {
		if (!playing) return;
		playing = false;
		if (timer !== null) clearInterval(timer);
		timer = null;
		// A strike rings to its own end: stopping the clock stops new notes, never the tail already
		// sounding, which is how a note block behaves.
		const now = engine.currentTime();
		const tick = positionAt(now);
		anchor = { time: now, tick };
		cursor = Math.ceil(tick);
		pendingWraps = [];
		lastEmitted = tick;
		options.onPositionChange?.(tick);
	}

	function seek(tick: number): void {
		const target = Number.isFinite(tick) ? tick : anchor.tick;
		anchor = { time: playing ? engine.currentTime() : 0, tick: target };
		// Seeking into the middle of a tick spends it: the next whole tick is what still can sound.
		cursor = Math.ceil(target);
		passes = 0;
		pendingWraps = [];
		lastEmitted = target;
		options.onPositionChange?.(target);
	}

	function setTempo(ticksPerSecond: number): void {
		const tick = playing ? positionAt(engine.currentTime()) : anchor.tick;
		tempo = clampTempo(ticksPerSecond);
		if (!playing) return;
		// Re-anchor on the new slope so queued onsets stay where they were put.
		anchor = { time: engine.currentTime(), tick };
		cursor = Math.max(cursor, Math.ceil(tick));
	}

	function setLoop(range: LoopRange | null): void {
		loop = range ? normalizeLoop(range) : null;
	}

	function position(): number {
		if (!playing) return anchor.tick;
		return positionAt(engine.currentTime());
	}

	function pump(): void {
		if (!playing) return;
		const now = engine.currentTime();
		const endTick = loop ? loop.to : (options.getEndTick?.() ?? Infinity);
		// A pass that may not repeat ends at its last tick, so the clock cannot run on silently.
		const lastTick = loop === null || !mayRepeat() ? endTick : Infinity;
		if (positionAt(now) > lastTick) {
			stop();
			options.onEnd?.();
			return;
		}
		schedule(now);
		emitPosition(now);
	}

	/** Whether the loop may play another pass, honouring a finite repeat count. */
	function mayRepeat(): boolean {
		const limit = options.getLoopCount?.() ?? 0;
		return !(limit > 0) || passes + 1 < limit;
	}

	function schedule(now: number): void {
		const horizon = now + LOOKAHEAD_SECONDS;
		// A throttled timer must not burst a backlog: the clock already moved past those ticks.
		const current = Math.ceil(tickAt(now));
		if (cursor < current && tickTime(cursor) < now - LATE_SECONDS) cursor = current;
		const range = loop;
		const endTick = range ? range.to : Infinity;
		for (;;) {
			while (cursor <= endTick && tickTime(cursor) < horizon) {
				playTick(cursor, tickTime(cursor));
				cursor += 1;
			}
			if (!range || tickTime(cursor) >= horizon) return;
			if (!mayRepeat()) return;
			wrap(range);
		}
	}

	function playTick(tick: number, when: number): void {
		for (const note of notesAt(tick)) {
			engine.playNote(
				{
					instrument: note.instrument,
					key: note.key,
					velocity: note.velocity,
					pan: note.pan,
					detune: note.detune,
					layer: note.layer,
					volume: options.getLayerVolume?.(note.layer) ?? 1,
				},
				// The game's redstone clock never lands exactly on the tick; the drift is reproduced on
				// purpose and scales with the clock, so a faster tempo jitters less.
				when + onsetJitter(note, tempo),
			);
		}
	}

	function notesAt(tick: number): readonly Note[] {
		const notes = options.getNotes();
		if (notes !== indexedNotes) {
			indexedNotes = notes;
			notesByTick = new Map();
			for (const note of notes) {
				const bucket = notesByTick.get(note.tick);
				if (bucket) bucket.push(note);
				else notesByTick.set(note.tick, [note]);
			}
		}
		return notesByTick.get(tick) ?? [];
	}

	function wrap(range: LoopRange): void {
		passes += 1;
		const time = Math.max(tickTime(range.to + 1), engine.currentTime());
		pendingWraps.push({ time, offset: range.to + 1 - range.from });
		anchor = { time, tick: range.from };
		cursor = range.from;
	}

	function emitPosition(now: number): void {
		const tick = positionAt(now);
		if (Math.abs(tick - lastEmitted) < EMIT_EPSILON) return;
		lastEmitted = tick;
		options.onPositionChange?.(tick);
	}

	/** Position at `time`, compensated for wraps the scheduler queued ahead of the clock. */
	function positionAt(time: number): number {
		let tick = tickAt(time);
		for (const wrap of pendingWraps) if (wrap.time > time) tick += wrap.offset;
		pendingWraps = pendingWraps.filter((wrap) => wrap.time > time);
		return tick;
	}

	function tickTime(tick: number): number {
		return anchor.time + (tick - anchor.tick) / tempo;
	}

	function tickAt(time: number): number {
		return anchor.tick + (time - anchor.time) * tempo;
	}

	return { start, stop, seek, setTempo, setLoop, position };
}

function clampTempo(ticksPerSecond: number): number {
	return Number.isFinite(ticksPerSecond) ? Math.max(0.001, ticksPerSecond) : DEFAULT_TEMPO;
}

function normalizeLoop(range: LoopRange): LoopRange {
	const from = Math.round(range.from);
	return { from, to: Math.max(from, Math.round(range.to)) };
}
