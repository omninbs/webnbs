/**
 * Chinese source names for the twenty vanilla instruments, as the previous editor spelled them.
 *
 * The names double as translation keys: the locale tables map each Chinese name to the same
 * instrument in every supported language, so the interface shows 竖琴 / Harp / ハープ without a
 * second naming scheme drifting from the first.
 */

import { t } from './index';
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

const SOURCE_NAMES = [
	'竖琴',
	'低音提琴',
	'大鼓',
	'小鼓',
	'击打声',
	'吉他',
	'长笛',
	'钟琴',
	'风铃',
	'木琴',
	'铁木琴',
	'牛铃',
	'迪吉里杜管',
	'芯片音',
	'班卓琴',
	'电钢琴',
	'铜号角',
	'斑驳的铜号角',
	'锈蚀的铜号角',
	'氧化的铜号角',
] as const;

/** The localised name of a vanilla instrument; a custom slot is the caller's own label. */
export function vanillaInstrumentLabel(id: number): string {
	const source = SOURCE_NAMES[id];
	if (!source) return VANILLA_INSTRUMENTS[id] ?? '';
	return t(source);
}
