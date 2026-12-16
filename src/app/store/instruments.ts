/**
 * The user's own instrument audio, held as one signal beside the document.
 *
 * A slot sounds only once its sample is decoded here, so a surface can flag the silent slots of the
 * open song without asking the audio engine. Nothing in this store writes the document: the `Song`
 * already carries the wire slots a file declares, and this store keeps only the audio and its
 * tuning.
 *
 * Decoding is asynchronous and runs through the one audio engine, so an entry is listed as soon as
 * it is added and turns `decoded` once its buffer is ready; a file that will not decode leaves the
 * slot exactly as it was.
 */

import { signal } from '@preact/signals';
import { clampGain, type Gain } from '@/core/music/gain';
import { isCustomInstrument } from '@/engine/audio';
import { engine } from '../playback';

/** One registered custom instrument, everything a surface needs to show it. */
export interface CustomInstrumentEntry {
	/** NBS instrument id, `20 + slot`. */
	id: number;
	name: string;
	/** File name the audio was picked from. */
	sound: string;
	/** Key the sample is tuned to, `0`–`87`. */
	key: number;
	/** Whether the sample stands in for the key above it on a keyboard. */
	pressKey: boolean;
	/** Playback linear trim, `0`–`1`. */
	gain: Gain;
	/** Whether the sample is decoded and can sound. */
	decoded: boolean;
}

/** A registration before its audio exists; adding one fills in the rest. */
export type CustomInstrumentDraft = Omit<CustomInstrumentEntry, 'decoded'>;

export const customInstruments = signal<readonly CustomInstrumentEntry[]>([]);

/** Registers audio for a slot, reporting whether the file decoded; a failure keeps the old sample. */
export async function addInstrument(draft: CustomInstrumentDraft, bytes: ArrayBuffer): Promise<boolean> {
	const previous = customInstruments.value.find((entry) => entry.id === draft.id);
	putEntry({ ...draft, decoded: false });
	try {
		await engine.registerInstrument(draft.id, bytes, { key: draft.key, gain: clampGain(draft.gain) });
	} catch (error) {
		console.error(error);
		if (previous) putEntry(previous);
		else dropEntry(draft.id);
		return false;
	}
	putEntry({ ...draft, decoded: true });
	return true;
}

/** Drops a slot's audio; notes already sounding finish on their own buffer. */
export function removeInstrument(id: number): void {
	engine.unregisterInstrument(id);
	dropEntry(id);
}

/** Whether a slot can sound: vanilla slots always, custom slots only once their audio is decoded. */
export function isInstrumentLoaded(instrument: number): boolean {
	if (!isCustomInstrument(instrument)) return true;
	return customInstruments.value.some((entry) => entry.id === instrument && entry.decoded);
}

/** Writes one entry, replacing the same slot and appending a new one. */
function putEntry(entry: CustomInstrumentEntry): void {
	const list = customInstruments.value;
	const present = list.some((item) => item.id === entry.id);
	customInstruments.value = present
		? list.map((item) => (item.id === entry.id ? entry : item))
		: [...list, entry];
}

/** Forgets one slot locally; the engine is told separately by the caller that owns both. */
function dropEntry(id: number): void {
	customInstruments.value = customInstruments.value.filter((entry) => entry.id !== id);
}
