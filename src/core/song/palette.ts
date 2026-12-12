/**
 * Colour and gain tables for the vanilla instruments.
 *
 * One instrument maps to exactly one hue everywhere it appears — canvas blocks, legend swatches and
 * the mixer strip — so a note is recognisable by colour alone and no surface invents its own map.
 *
 * Values are plain data: a consumer reads a colour and paints or fills with it, nothing here
 * touches a document or a style sheet.
 */

/** Hue per vanilla instrument, index-aligned with `VANILLA_INSTRUMENTS`. */
export const INSTRUMENT_COLORS = [
	'#e8a840', // harp
	'#6b3a1f', // double bass
	'#d43030', // bass drum
	'#e8d44d', // snare drum
	'#c0c0c0', // click
	'#4a8c2a', // guitar
	'#40b8e8', // flute
	'#f0e060', // bell
	'#e8a0c0', // chime
	'#f070a0', // xylophone
	'#90a8c8', // iron xylophone
	'#d09020', // cow bell
	'#b07030', // didgeridoo
	'#ffe040', // bit
	'#e05050', // banjo
	'#b080e0', // pling
	'#c46b3d', // copper horn
	'#8b6f47', // exposed copper horn
	'#5c8b5c', // weathered copper horn
	'#3d7a6b', // oxidized copper horn
] as const;

/** Per-instrument loudness trim, index-aligned with the colours above. */
export const INSTRUMENT_GAIN = [
	0.8, 0.8, 0.75, 0.7, 0.65, 0.75, 0.72, 0.78, 0.7, 0.75, 0.75, 0.7, 0.75, 0.7, 0.72, 0.78, 0.8,
	0.8, 0.8, 0.8,
] as const;

const FALLBACK_COLOR = '#9a9a9a';

export function instrumentColor(instrument: number): string {
	return INSTRUMENT_COLORS[instrument] ?? FALLBACK_COLOR;
}
