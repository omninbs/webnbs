/**
 * Wires the audio engine and transport to the transport store.
 *
 * The engine is created on the first user gesture, never at import time, because a browser refuses
 * to start an AudioContext without one; everything else here is bookkeeping between two clocks.
 *
 * Position flows audio to store only, and every store write goes through the transport store's own
 * mutators, which have no other caller: nothing writes the position back into the engine except an
 * explicit seek, so a repaint can never nudge playback.
 */

import { createAudioEngine, createTransport } from '@/engine/audio';
import { effect } from '@preact/signals';
import type { Note } from '@/core/song/types';
import { contentLength, contentStart, loopWindow } from '@/core/song/song';
import { song } from './store/document';
import { audibleNotes } from './store/mixer';
import { playing, pause, play, position, seek, stop } from './store/transport';
import { preferences } from './store/ui';

/** The part of a note the sampler needs; an audition never waits for a document round trip. */
type Sound = Pick<Note, 'instrument' | 'key' | 'velocity' | 'pan' | 'detune'>;

/** Repeats of the same instrument and key inside this window are one audible click. */
const PICK_GAP_MS = 60;

/** The sound and time of the last note the user pointed at, for repeat suppression. */
let lastPick: { sound: Sound; at: number } | null = null;

const engine = createAudioEngine();

const transport = createTransport(engine, {
	getNotes: () => audibleNotes.value,
	tempo: song.value.tempo,
	getEndTick: () => contentLength(song.value),
	getLoopCount: () => song.value.loop.count,
	getLayerVolume: (layer) => Math.max(0, Math.min(1, (song.value.layers[layer]?.volume ?? 100) / 100)),
	onEnd: () => {
		// The playhead rests where the pass ended; the exact end tick, never one before it.
		pause();
		seek(contentLength(song.value));
	},
	onPositionChange: (tick) => seek(tick),
});

// Tempo is document state, so the clock follows it instead of owning a copy.
effect(() => {
	transport.setTempo(song.value.tempo);
});

// Master volume is a preference, so one effect pushes it into the sampler instead of a signal.
effect(() => {
	engine.setMasterVolume(preferences.value.volume);
});

// Loop is document state, so the clock follows the derived view instead of owning a copy.
effect(() => {
	const range = loopWindow(song.value);
	if (playing.value) transport.setLoop(range);
});

/**
 * Starts playback from the current position, resuming the audio context if suspended.
 *
 * A transport parked on the last tick (a finished pass) starts over instead of playing silence:
 * pressing play at the end is the legacy gesture for "from the top", and the top of a document
 * that reaches before the origin is its own first tick, so no negative note is skipped.
 */
export function startPlayback(): void {
	void engine.ready().then(() => {
		const end = contentLength(song.value);
		const from = position.value >= end - 1 ? contentStart(song.value) : position.value;
		if (from !== position.value) transport.seek(from);
		transport.setTempo(song.value.tempo);
		transport.setLoop(loopWindow(song.value));
		transport.start(from);
		play();
	});
}

export function pausePlayback(): void {
	transport.stop();
	pause();
}

export function stopPlayback(): void {
	transport.stop();
	stop();
}

export function seekTo(tick: number): void {
	seek(tick);
	if (playing.value) transport.seek(position.value);
}

/** Registers a listener for notes whose sound has started; the returned function unregisters it. */
export function onNoteHeard(listener: (instrument: number, key: number, soundingMs: number) => void): () => void {
	return engine.onNoteStarted(listener);
}

/** Plays one note immediately, used for audition while editing. */
export function audition(note: Sound): void {
	void engine.ready().then(() => engine.playNote(note));
}

/**
 * Plays a note the user pointed at, once per sound.
 *
 * A press and the release that follows it name the same note, so the same instrument and key are
 * heard at most once per gesture instead of stacking copies of one click.
 */
export function auditionPicked(note: Sound): void {
	const now = performance.now();
	const repeat =
		lastPick !== null &&
		lastPick.sound.instrument === note.instrument &&
		lastPick.sound.key === note.key &&
		now - lastPick.at < PICK_GAP_MS;
	lastPick = { sound: note, at: now };
	if (!repeat) audition(note);
}

export { engine, transport };
