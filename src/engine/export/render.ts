/**
 * Offline render of a song into a stereo `AudioBuffer`, with playback's own samples and pitch law.
 *
 * An export has to sound like what the transport plays, so this module decodes the same bundled OGG
 * samples through the same URLs and transposes them with the same rate, instrument gain and pan
 * position. Only the clock differs: it is the offline context's own, so nothing here reads the wall
 * clock and the same song always renders the same samples.
 *
 * The caller names the notes to render, because an engine cannot know which layers the mixer holds
 * silent; omitted, every note on an unlocked layer is rendered. Rendering reports its fraction
 * through a callback and stops early for an aborted signal.
 *
 * A song longer than `MAX_RENDER_SECONDS` rejects with `RenderLimitError` instead of allocating a
 * buffer a browser tab cannot hold: the ceiling is a refusal, never a truncation of the audio.
 *
 * The file starts at the first audible tick, which may sit left of zero: a negative tick cannot be a
 * negative time in an audio file, so every onset shifts by the same amount and the rhythm is kept.
 */

import { DEFAULT_TEMPO, type Note, type Song } from '@/core/song/types';
import { resolveSong } from '@/core/tracks/resolve';

import { limitBuffer } from '../audio/mastering';
import { clampRate, keyOf, pitchRate } from '@/core/music/register';
import { SAMPLE_URLS, sampleNameFor } from '../audio/samples';
import { onsetJitter } from '../audio/jitter';
import { panPosition } from '../audio/pan';

export interface RenderOptions {
	/** Notes to render; defaults to the resolved global arrangement. */
	notes?: readonly (Note & { gain?: number })[];
	/** Sample rate in Hz. Defaults to `44100`. */
	sampleRate?: number;
	/** Called with the rendered fraction, `0`–`1`, once per progress step. */
	onProgress?: (fraction: number) => void;
	/** Cancels the render; the returned promise rejects with an `AbortError`. */
	signal?: AbortSignal;
}

/** The rate every export is mastered at. */
export const RENDER_SAMPLE_RATE = 44_100;

/**
 * Longest file one export renders, in seconds of audio.
 *
 * Ten minutes is 211 MB of stereo float buffer at the mastering rate, which plus the encoded WAV
 * still fits a tab; past it the render is refused rather than attempted.
 */
export const MAX_RENDER_SECONDS = 600;

/** Raised for a song whose rendered length is past `MAX_RENDER_SECONDS`. */
export class RenderLimitError extends Error {
	constructor(seconds: number) {
		super(`export: ${Math.ceil(seconds)} seconds of audio exceeds the ${MAX_RENDER_SECONDS} second ceiling`);
		this.name = 'RenderLimitError';
	}
}

/** Channels of the rendered buffer: note-block audio is stereo because pan is per note. */
const RENDER_CHANNELS = 2;

/** Progress granularity, in seconds of rendered audio — 344 render quanta. */
const PROGRESS_STEP_SECONDS = 1;

export async function renderSong(song: Song, options: RenderOptions = {}): Promise<AudioBuffer> {
	const sampleRate = options.sampleRate ?? RENDER_SAMPLE_RATE;
	const notes = notesToRender(song, options.notes);
	const origin = renderOrigin(notes);
	const onset = onsetSeconds(song, notes, origin);
	refuseLongRender(onset);
	const samples = await decodeSamples(notes, sampleRate);
	const seconds = onset + tailSeconds(notes, samples);
	refuseLongRender(seconds);
	// Whole frames only, and at least one: an empty song still needs a buffer of its own length.
	const frames = Math.max(1, Math.ceil(seconds * sampleRate));
	const context = new OfflineAudioContext(RENDER_CHANNELS, frames, sampleRate);
	scheduleNotes(context, song, notes, samples, origin);
	reportProgress(options, 0);
	watchProgress(context, options, frames, sampleRate);
	const buffer = await settleRender(context.startRendering(), options.signal);
	limitBuffer(buffer);
	reportProgress(options, 1);
	return buffer;
}

/** Notes the export may sound: the caller's set, or the resolved exposed arrangement. */
function notesToRender(song: Song, notes?: readonly (Note & { gain?: number })[]): readonly (Note & { gain?: number })[] {
	return notes ?? resolveSong(song);
}

/** Decodes only the samples the notes use; a sample that fails to decode simply stays silent. */
async function decodeSamples(
	notes: readonly Note[],
	sampleRate: number,
): Promise<Map<string, AudioBuffer>> {
	const names = new Set(notes.map((note) => sampleNameFor(note.instrument)));
	const context = new OfflineAudioContext(1, 1, sampleRate);
	const samples = new Map<string, AudioBuffer>();
	await Promise.all(
		[...names].map(async (name) => {
			const url = SAMPLE_URLS.get(name);
			if (!url) return;
			try {
				const response = await fetch(url, { cache: 'no-store' });
				samples.set(name, await context.decodeAudioData(await response.arrayBuffer()));
			} catch {
				samples.delete(name);
			}
		}),
	);
	return samples;
}

/**
 * Tick the rendered file starts at: the first onset, which may sit left of zero.
 *
 * An audio file cannot begin at a negative time, so the first audible tick becomes second zero and
 * every note shifts by the same amount. A song that starts at zero or later renders unchanged.
 */
function renderOrigin(notes: readonly Note[]): number {
	let first = 0;
	for (const note of notes) first = Math.min(first, note.tick);
	return first;
}

/** Seconds from the render origin to the last onset, before any sample rings out. */
function onsetSeconds(song: Song, notes: readonly Note[], origin: number): number {
	const tempo = tempoOf(song);
	let lastTick = origin;
	for (const note of notes) lastTick = Math.max(lastTick, note.tick);
	return (lastTick - origin) / tempo;
}

/** Longest ring-out any note needs after its onset, at the pitch it plays at. */
function tailSeconds(notes: readonly Note[], samples: ReadonlyMap<string, AudioBuffer>): number {
	let tail = 0;
	for (const note of notes) {
		const buffer = samples.get(sampleNameFor(note.instrument));
		if (buffer) tail = Math.max(tail, buffer.duration / playbackRate(note));
	}
	return tail;
}

/** Refuses a render past the ceiling before a buffer is allocated for it. */
function refuseLongRender(seconds: number): void {
	if (seconds > MAX_RENDER_SECONDS) throw new RenderLimitError(seconds);
}

/** Queues every note on its own source, following playback's gain and pan chain. */
function scheduleNotes(
	context: OfflineAudioContext,
	song: Song,
	notes: readonly Note[],
	samples: ReadonlyMap<string, AudioBuffer>,
	origin: number,
): void {
	const tempo = tempoOf(song);
	// Every strike is its own source, as in the game: tails overlap rather than replace, so a run of
	// one pitch rings on instead of being chopped.
	for (const note of notes) {
		const buffer = samples.get(sampleNameFor(note.instrument));
		if (!buffer || note.velocity <= 0) continue;
		const source = context.createBufferSource();
		source.buffer = buffer;
		source.playbackRate.value = playbackRate(note);
		const gain = context.createGain();
		const position = panPosition(note.pan);
		gain.gain.value = noteGain(note);
		const panner = context.createStereoPanner();
		panner.pan.value = position;
		source.connect(gain).connect(panner).connect(context.destination);
		// The export drifts with the transport, so a file sounds like the take it was written from.
		const start = (note.tick - origin) / tempo + onsetJitter(note, tempo);
		source.start(Math.max(0, start));
	}
}

/**
 * Installs one suspend point per progress step.
 *
 * A suspend is the only place an offline render can be observed, so each one reports and then
 * resumes; without the resume the render would stop for good at that point.
 */
function watchProgress(
	context: OfflineAudioContext,
	options: RenderOptions,
	frames: number,
	sampleRate: number,
): void {
	// Progress is a nicety: a engine without offline suspend still renders, it just cannot report.
	if (typeof context.suspend !== 'function' || typeof context.resume !== 'function') return;
	const step = Math.max(1, Math.round(sampleRate * PROGRESS_STEP_SECONDS));
	for (let frame = step; frame < frames; frame += step) {
		void context
			.suspend(frame / sampleRate)
			.then(() => {
				reportProgress(options, frame / frames);
				return context.resume();
			})
			.catch(() => undefined);
	}
}

/** Reports the fraction once, unless the caller has already given up on the render. */
function reportProgress(options: RenderOptions, fraction: number): void {
	if (options.signal?.aborted) return;
	options.onProgress?.(fraction);
}

/**
 * Waits for the render, or rejects as soon as the signal aborts.
 *
 * An abandoned render keeps going in the background because its audio graph is already scheduled;
 * the buffer it produces is dropped, and the event loop is left to finish the suspends.
 */
async function settleRender(
	rendering: Promise<AudioBuffer>,
	signal?: AbortSignal,
): Promise<AudioBuffer> {
	if (!signal) return await rendering;
	const cancelled = new Promise<never>((_, reject) => {
		if (signal.aborted) reject(abortError());
		signal.addEventListener('abort', () => reject(abortError()), { once: true });
	});
	const buffer = await Promise.race([rendering, cancelled]);
	return buffer;
}

function abortError(): DOMException {
	return new DOMException('Render aborted', 'AbortError');
}

function tempoOf(song: Song): number {
	return song.tempo > 0 ? song.tempo : DEFAULT_TEMPO;
}

/** Minecraft note-block pitch law, then its pitch clamp: keys outside the band sound like its edge. */
function playbackRate(note: Note): number {
	return clampRate(pitchRate(keyOf(note.key)) * 2 ** (note.detune / 1200));
}

/** Level a note sounds at, matching playback: the sample's own amplitude. */
const NOTE_VOLUME = 1;

/** Loudness of one voice: velocity and the resolved track gain, as the document records them. */
function noteGain(note: Note & { gain?: number }): number {
	const velocity = Math.max(0, Math.min(100, note.velocity)) / 100;
	const trackGain = typeof note.gain === 'number' ? note.gain : 1;
	return NOTE_VOLUME * velocity * Math.max(0, Math.min(1, trackGain));
}

