/**
 * Persisted user preferences: master playback gain, track highlight and frame limit.
 *
 * One store owns the remaining preference values, validates them at the storage border and writes
 * the complete object back. Language belongs to the i18n store; document values stay in the song.
 */

import { signal } from '@preact/signals';
import { clampGain, GAIN_UNITY, type Gain } from '@/core/music/gain';

/** Render frame cap: 30 or 60 frames per second, or 0 to follow the display refresh. */
export type FrameLimit = 0 | 30 | 60;

export interface Preferences {
	/** Master linear gain, 0..1; the control edits its sensory level. */
	masterGain: Gain;
	/** Whether note starts flash their track row. */
	trackHighlight: boolean;
	/** Render frame cap. */
	frameLimit: FrameLimit;
}

const STORAGE_KEY = 'webnbs.preferences';

/** The values a fresh session starts from and Restore defaults writes back. */
export const DEFAULT_PREFERENCES: Preferences = {
	masterGain: GAIN_UNITY,
	trackHighlight: false,
	frameLimit: 60,
};

function normalizeFrameLimit(value: unknown): FrameLimit {
	return value === 30 || value === 0 ? value : 60;
}

function readPreferences(): Preferences {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return { ...DEFAULT_PREFERENCES };
		const saved = JSON.parse(raw) as Partial<Record<keyof Preferences, unknown>>;
		const gain = typeof saved.masterGain === 'number' && Number.isFinite(saved.masterGain)
			? saved.masterGain
			: GAIN_UNITY;
		return {
			masterGain: clampGain(gain),
			trackHighlight: saved.trackHighlight === true,
			frameLimit: normalizeFrameLimit(saved.frameLimit),
		};
	} catch {
		return { ...DEFAULT_PREFERENCES };
	}
}

export const preferences = signal<Preferences>(readPreferences());

export function updatePreferences(patch: Partial<Preferences>): void {
	const current = preferences.value;
	const next: Preferences = {
		masterGain: clampGain(patch.masterGain ?? current.masterGain),
		trackHighlight: patch.trackHighlight ?? current.trackHighlight,
		frameLimit: normalizeFrameLimit(patch.frameLimit ?? current.frameLimit),
	};
	preferences.value = next;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
	} catch {
		// Private mode: preferences stay in memory only.
	}
}

/** Restores every preference to its factory value. */
export function resetPreferences(): void {
	updatePreferences({ ...DEFAULT_PREFERENCES });
}
