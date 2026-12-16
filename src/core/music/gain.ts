/**
 * The amplitude model: linear gain and the sensory volume law.
 *
 * Gain is the linear amplitude ratio applied to a sample: 0 is silence and 1 leaves the sample at its
 * recorded level. The document stores gain on tracks and notes, and resolution, playback and export
 * multiply gains directly. A volume control is a VolumeLevel in 0..1 whose equal increments produce equal
 * steps in sensory loudness; the Stevens amplitude law maps between the two spaces:
 * `gain = volumeLevel ^ (1 / 0.6)` and `volumeLevel = gain ^ 0.6`. The exponent is 0.6, the amplitude exponent
 * of Stevens' power law for loudness, so a control swept across 0..1 changes perceived intensity
 * uniformly and exactly reaches silence at 0 and unity at 1. File formats translate their own wire
 * amplitudes at their adapter border; wire percentages never enter the document or the engine.
 */

/** A linear amplitude ratio in 0..1; 1 is unity and 0 is silence. */
export type Gain = number & { readonly __space: 'gain' };

/** A sensory volume position in 0..1; equal increments are equal perceived loudness steps. */
export type VolumeLevel = number & { readonly __space: 'volumeLevel' };

/** Amplitude domain, closed at both ends. */
export const GAIN_MIN = 0;
export const GAIN_MAX = 1;

/** Sensory volume domain, closed at both ends. */
export const VOLUME_LEVEL_MIN = 0;
export const VOLUME_LEVEL_MAX = 1;

/** Silence in linear amplitude. */
export const GAIN_SILENT = 0 as Gain;
/** Unity amplitude: the sample plays at its recorded level. */
export const GAIN_UNITY = 1 as Gain;

/** One slider, wheel or keyboard step in the sensory volume space. */
export const VOLUME_LEVEL_STEP = 0.01;

/**
 * Stevens exponent relating amplitude to perceived loudness: loudness grows as amplitude^0.6.
 *
 * The inverse maps a sensory volume level to the linear gain that produces it, which is the
 * perceptual taper every surface applies.
 */
export const LOUDNESS_EXPONENT = 0.6;

/** Clamps a stored or computed amplitude to the gain domain; non-finite values read as silence. */
export function clampGain(value: number): Gain {
	if (!Number.isFinite(value)) return GAIN_SILENT;
	return Math.min(GAIN_MAX, Math.max(GAIN_MIN, value)) as Gain;
}

/** Clamps a control value to the sensory volume domain; non-finite values read as silence. */
export function clampVolumeLevel(value: number): VolumeLevel {
	if (!Number.isFinite(value)) return VOLUME_LEVEL_MIN as VolumeLevel;
	return Math.min(VOLUME_LEVEL_MAX, Math.max(VOLUME_LEVEL_MIN, value)) as VolumeLevel;
}

/** Linear gain produced by a sensory volume level. */
export function gainFromVolumeLevel(volumeLevel: number): Gain {
	return Math.pow(clampVolumeLevel(volumeLevel), 1 / LOUDNESS_EXPONENT) as Gain;
}

/** Sensory volume level represented by a linear gain. */
export function volumeLevelFromGain(gain: number): VolumeLevel {
	return Math.pow(clampGain(gain), LOUDNESS_EXPONENT) as VolumeLevel;
}

/** Multiplies amplitudes along a signal chain and clamps the product to the gain domain. */
export function combineGains(...gains: readonly number[]): Gain {
	let product = 1;
	for (const gain of gains) product *= clampGain(gain);
	return clampGain(product);
}
