/**
 * The bank of user-supplied samples, one per custom instrument slot, and the pitch law it follows.
 *
 * A custom slot sounds only from the buffer registered for it, so the twenty vanilla slots keep
 * their fixed table and a slot nothing was registered for stays silent instead of borrowing an
 * instrument it is not. Slots are addressed by the NBS instrument id a note carries, `20 + slot`.
 *
 * The bank stores decoded samples only: decoding needs the shared `AudioContext`, which the engine
 * owns, and the caller decides when a slot is replaced or dropped. Removing a slot never stops a
 * voice already sounding, because that voice holds its own buffer.
 */

import { CUSTOM_INSTRUMENT_BASE } from '@/core/nbs';
import { KEY_MAX, KEY_MIN } from '@/core/song/types';

/** Tuning a registration supplies: where the recording sits and how loud it is trimmed. */
export interface InstrumentTuning {
	/** Key the recording is tuned to, `0`–`87`. */
	key: number;
	/** Playback trim, `0`–`1`. */
	gain: number;
}

/** One decoded sample with the tuning it was registered at. */
export interface InstrumentSample extends InstrumentTuning {
	buffer: AudioBuffer;
}

export interface CustomInstrumentBank {
	/** Stores the sample of a custom slot, replacing whatever that slot held before. */
	register(id: number, buffer: AudioBuffer, tuning: InstrumentTuning): void;
	/** Drops a slot's sample; notes already sounding run to their natural end. */
	remove(id: number): void;
	/** The sample a custom slot sounds with, or `undefined` when the slot has no audio. */
	get(id: number): InstrumentSample | undefined;
}

/** Whether `id` addresses a custom slot rather than one of the twenty vanilla instruments. */
export function isCustomInstrument(id: number): boolean {
	return id >= CUSTOM_INSTRUMENT_BASE;
}

/** Minecraft note-block pitch law: A0 at key `33`, one octave per twelve keys. */
export function noteBlockPitch(key: number): number {
	return 0.5 * 2 ** ((key - PITCH_CENTRE_KEY) / 12);
}

/** Rate that plays a sample tuned to `baseKey` at `key`; equal keys leave the sample untouched. */
export function customPlaybackRate(key: number, baseKey: number): number {
	return noteBlockPitch(key) / noteBlockPitch(baseKey);
}

export function createCustomInstrumentBank(): CustomInstrumentBank {
	const samples = new Map<number, InstrumentSample>();
	return {
		register(id, buffer, tuning) {
			if (!isCustomInstrument(id)) throw new RangeError(`rsnbs: ${id} is a vanilla instrument slot`);
			samples.set(id, { buffer, key: clampKey(tuning.key), gain: clampUnit(tuning.gain) });
		},
		remove(id) {
			samples.delete(id);
		},
		get: (id) => samples.get(id),
	};
}

/** The sample is recorded at A0; the vanilla table transposes every other key from it. */
const PITCH_CENTRE_KEY = 33;

function clampKey(key: number): number {
	if (!Number.isFinite(key)) return PITCH_CENTRE_KEY;
	return Math.min(Math.max(Math.round(key), KEY_MIN), KEY_MAX);
}

function clampUnit(value: number): number {
	if (!Number.isFinite(value)) return 1;
	return Math.min(Math.max(value, 0), 1);
}
