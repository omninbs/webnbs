/**
 * Localised names for the twenty vanilla instruments.
 *
 * Each instrument has one id in the shared dictionary, so the interface shows the same instrument in every supported language
 * without a second naming scheme drifting from the first. Order follows the note block instrument
 * numbers.
 */

import { t, type TextKey } from './index';
import { VANILLA_INSTRUMENTS } from '@/core/song/types';

/** Instrument glyph URLs, indexed by vanilla instrument number. */
const ICON_MODULES = import.meta.glob<string>('../../assets/sprites/spr_instrumenticons/inst_*.png', {
	eager: true,
	query: '?url',
	import: 'default',
});
const ICON_URLS: string[] = [];
for (const path of Object.keys(ICON_MODULES)) {
	const match = /inst_(\d+)\.png$/.exec(path);
	if (match) ICON_URLS[Number(match[1])] = ICON_MODULES[path];
}

/** The sprite URL of a vanilla instrument's glyph, or an empty string for a custom slot. */
export function instrumentIconUrl(id: number): string {
	return ICON_URLS[((id % 20) + 20) % 20] ?? '';
}

const SOURCE_NAMES: readonly TextKey[] = [
	'inst.harp',
	'inst.doubleBass',
	'inst.bassDrum',
	'inst.snareDrum',
	'inst.click',
	'inst.guitar',
	'inst.flute',
	'inst.bell',
	'inst.chime',
	'inst.xylophone',
	'inst.ironXylophone',
	'inst.cowBell',
	'inst.didgeridoo',
	'inst.bit',
	'inst.banjo',
	'inst.pling',
	'inst.horn',
	'inst.exposedHorn',
	'inst.weatheredHorn',
	'inst.oxidizedHorn',
];

/** The localised name of a vanilla instrument; a custom slot is the caller's own label. */
export function vanillaInstrumentLabel(id: number): string {
	const key = SOURCE_NAMES[id];
	if (!key) return VANILLA_INSTRUMENTS[id] ?? '';
	return t(key);
}
