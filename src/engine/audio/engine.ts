/**
 * Sampler that turns notes into sound on the browser's audio clock.
 *
 * One note is one transposed sample: pitch comes from the playback rate, so no synthesis or
 * soundfont is involved and a song sounds exactly like the samples it ships with. Every source is
 * started at an absolute `AudioContext` time so callers may schedule ahead; the audio thread, not
 * the frame loop, decides when a note is heard.
 *
 * Times and voices are the engine's own bookkeeping: `playNote` never blocks, samples always run to
 * their natural end, and the master gain is the single place loudness is applied. The audio context
 * is created by the first call that needs it, so callers are expected to make that call from a user
 * gesture — browsers leave a context created any other way suspended.
 *
 * Custom slots share that one context and that one voice ceiling: a slot sounds the buffer the user
 * registered for it, and a slot with no registered audio stays silent rather than borrowing a
 * vanilla instrument.
 */

import {
	createCustomInstrumentBank,
	customPlaybackRate,
	isCustomInstrument,
	type InstrumentTuning,
} from './instruments';
import { clampRate, keyOf, pitchRate } from '@/core/music/register';
import limiterUrl from './limiter-worklet.ts?worker&url';
import { panPosition } from './pan';
import { SAMPLE_URLS, sampleNameFor } from './samples';

/** One note to sound. Angles and ranges follow the document model. */
export interface NoteEvent {
	/** NBS instrument id: a vanilla index below `20`, otherwise `20 + slot`. */
	instrument: number;
	/** NBS key, `0`–`87`. */
	key: number;
	/** `0`–`100`; `0` is silent. */
	velocity: number;
	/** NBS pan, `0`–`200` with `100` centred. */
	pan: number;
	/** Detune in cents, `-1200`–`1200`. */
	detune: number;
	/** Layer gain, `0`–`1`; defaults to `1` so an audition sounds at full level. */
	volume?: number;
	/** Layer the note belongs to; carried for callers that group voices by track. */
	layer?: number;
}

export interface AudioEngineOptions {
	/** Master volume, `0`–`1`. Defaults to `1`. */
	volume?: number;
}

export interface AudioEngine {
	/** Resolves once every bundled sample is decoded; safe to call repeatedly. */
	ready(): Promise<void>;
	/** Sounds one note at absolute `when` (audio seconds); past or missing `when` plays now. */
	playNote(note: NoteEvent, when?: number): void;
	/** Decodes user audio into a custom slot; a slot that is already registered is replaced. */
	registerInstrument(id: number, bytes: ArrayBuffer, tuning: InstrumentTuning): Promise<void>;
	/** Drops a custom slot's audio; a voice already sounding plays on. */
	unregisterInstrument(id: number): void;
	/** Registers an onset listener; it hears how long the note's sample sounds, in milliseconds. */
	onNoteStarted(listener: (instrument: number, key: number, soundingMs: number) => void): () => void;
	setMasterVolume(volume: number): void;
	/** Silences every sounding voice and disconnects it. */
	stopAll(): void;
	/** Number of sources currently sounding. */
	activeVoices(): number;
	/** Reads the audio clock in seconds, creating the context on first use. */
	currentTime(): number;
	/** Stops everything and closes the audio context for good. */
	dispose(): void;
}

/** Voices above this ceiling are stolen oldest-first so a dense passage cannot exhaust the graph. */
const VOICE_LIMIT = 96;

/**
 * Level a note sounds at, in sample amplitude.
 *
 * The game's play call passes a volume of 3, but its engine clamps every source volume to one before
 * it reaches the mixer, so a note block is the sample at its own level. Unity is that level.
 */
const NOTE_VOLUME = 1;

/** A note handed to the graph later than this is dropped; collapsing it onto "now" turns a melody into a chord. */
const LATE_LIMIT_SECONDS = 0.05;

interface Voice {
	source: AudioBufferSourceNode;
	gain: GainNode;
	panner: StereoPannerNode;
}

/** What one note sounds with: the buffer it reads, its trim and its playback rate. */
interface Sample {
	buffer: AudioBuffer;
	gain: number;
	rate: number;
}

export function createAudioEngine(options: AudioEngineOptions = {}): AudioEngine {
	const buffers = new Map<string, AudioBuffer>();
	const custom = createCustomInstrumentBank();
	const voices: Voice[] = [];
	const listeners = new Set<(instrument: number, key: number, soundingMs: number) => void>();
	let context: AudioContext | null = null;
	let master: GainNode | null = null;
	let masterVolume = clampUnit(options.volume ?? 1);
	let loading: Promise<void> | null = null;
	let disposed = false;

	function playNote(note: NoteEvent, when?: number): void {
		const ctx = ensureContext();
		if (!ctx || !master) return;
		// Browsers start the context suspended until a gesture; every note is a chance to recover.
		if (ctx.state === 'suspended') void ctx.resume();
		const sample = sampleFor(note);
		const velocity = Math.max(0, Math.min(100, note.velocity));
		if (!sample || velocity <= 0) return;

		const source = ctx.createBufferSource();
		source.buffer = sample.buffer;
		source.playbackRate.value = sample.rate;
		const gain = ctx.createGain();
		const layerVolume = Math.max(0, Math.min(1, note.volume ?? 1));
		const position = panPosition(note.pan);
		gain.gain.value = sample.gain * NOTE_VOLUME * (velocity / 100) * layerVolume;
		const panner = ctx.createStereoPanner();
		panner.pan.value = position;
		source.connect(gain).connect(panner).connect(master);

		const voice: Voice = { source, gain, panner };
		source.onended = () => releaseVoice(voice);
		const start = startTime(ctx, when);
		if (typeof when === 'number' && Number.isFinite(when) && when < ctx.currentTime - LATE_LIMIT_SECONDS) return;
		// Each strike is its own source, as in the game: a re-attack leaves the previous tail to ring and
		// the two overlap, which is what makes a run of one pitch continuous instead of chopped.
		source.start(start);
		voices.push(voice);
		stealOldestVoice();
		// How long this note sounds is the sample's own length at the rate it plays, so the
		// keyboard can hold its key for as long as the ear hears it.
		const soundingMs = Math.round((sample.buffer.duration / sample.rate) * 1000);
		// The light follows the sound, not the scheduler, so a scheduled note reports its start
		// when the audio clock reaches it.
		const lead = (start - ctx.currentTime) * 1000;
		if (lead > 4) {
			window.setTimeout(() => {
				if (!disposed) notifyNoteStarted(note.instrument, note.key, soundingMs);
			}, lead);
		} else {
			notifyNoteStarted(note.instrument, note.key, soundingMs);
		}
	}

	async function registerInstrument(id: number, bytes: ArrayBuffer, tuning: InstrumentTuning): Promise<void> {
		const ctx = ensureContext();
		if (!ctx) throw new Error('webnbs: the audio engine is disposed');
		// Decoding first means a file that will not decode leaves the slot sounding as it did.
		custom.register(id, await ctx.decodeAudioData(bytes.slice(0)), tuning);
	}

	function unregisterInstrument(id: number): void {
		custom.remove(id);
	}

	/** Resolves a note to its buffer and rate, or `null` when its slot has no audio to sound. */
	function sampleFor(note: NoteEvent): Sample | null {
		const detuneRatio = 2 ** (note.detune / 1200);
		if (isCustomInstrument(note.instrument)) {
			const entry = custom.get(note.instrument);
			if (!entry) return null;
			return {
				buffer: entry.buffer,
				gain: entry.gain,
				rate: clampRate(customPlaybackRate(note.key, entry.key) * detuneRatio),
			};
		}
		const buffer = buffers.get(sampleNameFor(note.instrument));
		if (!buffer) return null;
		return { buffer, gain: 1, rate: clampRate(pitchRate(keyOf(note.key)) * detuneRatio) };
	}

	function stopAll(): void {
		for (const voice of voices.splice(0)) silenceVoice(voice);
	}

	function dispose(): void {
		if (disposed) return;
		disposed = true;
		stopAll();
		listeners.clear();
		master = null;
		const ctx = context;
		context = null;
		if (ctx) void ctx.close().catch(() => undefined);
	}

	function setMasterVolume(volume: number): void {
		masterVolume = clampUnit(volume);
		applyMasterGain();
	}

	function applyMasterGain(): void {
		if (!master || !context) return;
		master.gain.setTargetAtTime(masterVolume, context.currentTime, 0.01);
	}

	function currentTime(): number {
		const ctx = ensureContext();
		if (!ctx) return 0;
		if (ctx.state === 'suspended') void ctx.resume();
		return ctx.currentTime;
	}

	function onNoteStarted(listener: (instrument: number, key: number, soundingMs: number) => void): () => void {
		listeners.add(listener);
		return () => listeners.delete(listener);
	}

	function ready(): Promise<void> {
		loading ??= decodeAllSamples();
		return loading;
	}

	function ensureContext(): AudioContext | null {
		if (disposed) return null;
		if (context && master) return context;
		context = new AudioContext();
		master = context.createGain();
		master.gain.value = masterVolume;
		// The bus is linear: a note is the sample at its recorded level, times velocity and layer volume.
		// The game's output limiter follows it, hosted on the audio thread; until that module is ready the
		// bus goes straight to the device, which only matters for notes started in the first milliseconds.
		master.connect(context.destination);
		void attachLimiter(context, master);
		return context;
	}

	async function attachLimiter(context: AudioContext, master: GainNode): Promise<void> {
		try {
			await context.audioWorklet.addModule(limiterUrl);
			const limiter = new AudioWorkletNode(context, 'webnbs-limiter', { outputChannelCount: [2] });
			master.disconnect();
			master.connect(limiter).connect(context.destination);
		} catch {
			// Without the worklet the bus stays unlimited; playback still works.
		}
	}

	async function decodeAllSamples(): Promise<void> {
		const ctx = ensureContext();
		if (!ctx) return;
		// A sample that fails to decode is simply unavailable; the rest of the song still plays.
		await Promise.all(
			[...SAMPLE_URLS].map(async ([name, url]) => {
				try {
					const response = await fetch(url, { cache: 'no-store' });
					buffers.set(name, await ctx.decodeAudioData(await response.arrayBuffer()));
				} catch {
					buffers.delete(name);
				}
			}),
		);
	}

	function stealOldestVoice(): void {
		while (voices.length > VOICE_LIMIT) {
			const voice = voices.shift();
			if (voice) silenceVoice(voice);
		}
	}

	function silenceVoice(voice: Voice): void {
		voice.source.onended = null;
		try {
			voice.source.stop();
		} catch {
			// Already stopped: disconnecting below is all that is left.
		}
		voice.source.disconnect();
		voice.gain.disconnect();
		voice.panner.disconnect();
	}

	function releaseVoice(voice: Voice): void {
		const index = voices.indexOf(voice);
		if (index >= 0) voices.splice(index, 1);
		voice.source.disconnect();
		voice.gain.disconnect();
		voice.panner.disconnect();
	}

	function notifyNoteStarted(instrument: number, key: number, soundingMs: number): void {
		for (const listener of [...listeners]) listener(instrument, key, soundingMs);
	}

	return {
		ready,
		playNote,
		registerInstrument,
		unregisterInstrument,
		onNoteStarted,
		setMasterVolume,
		stopAll,
		activeVoices: () => voices.length,
		currentTime,
		dispose,
	};
}

function startTime(context: AudioContext, when?: number): number {
	if (typeof when !== 'number' || !Number.isFinite(when)) return context.currentTime;
	return Math.max(context.currentTime, when);
}
function clampUnit(value: number): number {
	return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1));
}
