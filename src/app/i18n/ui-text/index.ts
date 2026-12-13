/**
 * Composition of the interface dictionaries and the id space they share.
 *
 * `en-US` is the base table: its keys define `TextKey`, and every locale must define every one of
 * them. A missing definition is a type error, and the boot check below turns a table that slipped
 * through at runtime into a startup failure instead of an `undefined` on screen.
 */

import type { LocaleId } from '../index';
import { deDE } from './de-DE';
import { enUS } from './en-US';
import { esES } from './es-ES';
import { frFR } from './fr-FR';
import { idID } from './id-ID';
import { jaJP } from './ja-JP';
import { koKR } from './ko-KR';
import { ptBR } from './pt-BR';
import { ruRU } from './ru-RU';
import { zhCN } from './zh-CN';

/** Every id the interface may display, taken from the base dictionary. */
export type TextKey = keyof typeof enUS;

/** One locale's strings: complete over the base id space, never partial. */
export type UI_TEXT_TABLE = Record<TextKey, string>;

/** Composed translation tables in the legacy locale order. */
export const UI_TEXT: Record<LocaleId, UI_TEXT_TABLE> = {
	'zh-CN': zhCN,
	'en-US': enUS,
	'es-ES': esES,
	'pt-BR': ptBR,
	'ru-RU': ruRU,
	'de-DE': deDE,
	'fr-FR': frFR,
	'ja-JP': jaJP,
	'ko-KR': koKR,
	'id-ID': idID,
};

/** The dictionary a missing definition is reported against. */
export const BASE_TEXT = enUS;

const IDS = Object.keys(enUS) as TextKey[];
for (const [code, table] of Object.entries(UI_TEXT)) {
	for (const id of IDS) {
		if (typeof table[id] !== 'string' || table[id].length === 0) {
			throw new Error(`webnbs: locale ${code} has no definition for ${id}`);
		}
	}
}
