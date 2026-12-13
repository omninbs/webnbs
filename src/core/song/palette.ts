/**
 * Colour and gain tables for the vanilla instruments.
 *
 * One instrument maps to exactly one hue everywhere it appears — canvas blocks, legend swatches and
 * the mixer strip — so a note is recognisable by colour alone and no surface invents its own map.
 *
 * Values are plain data: a consumer reads a colour and paints or fills with it, nothing here
 * touches a document or a style sheet.
 */

import { VANILLA_INSTRUMENT_COUNT } from './types';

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

/** Per-instrument colours the caller supplies, keyed by NBS instrument id. */
export interface InstrumentColorOptions {
	/** Colours of custom instruments (`20 + slot`); a slot without one takes the palette colour of its index. */
	readonly customColors?: Readonly<Record<number, string>> | null;
}

/**
 * Colour of one instrument.
 *
 * A vanilla id indexes the palette; a custom id (`20 + slot`) takes the caller's colour for that
 * slot and otherwise the palette colour of the slot; an id past the table wraps around it, and a
 * non-numeric id reads as the harp. This is the rule the running canvas shows, so no surface falls
 * back to a colour of its own.
 */
export function instrumentColor(instrument: number, options: InstrumentColorOptions = {}): string {
	const id = Number.isFinite(instrument) ? Math.trunc(instrument) : 0;
	const count = INSTRUMENT_COLORS.length;
	if (id >= VANILLA_INSTRUMENT_COUNT) {
		const custom = options.customColors?.[id];
		if (custom) return custom;
	}
	const index = ((id % count) + count) % count;
	return INSTRUMENT_COLORS[index];
}
