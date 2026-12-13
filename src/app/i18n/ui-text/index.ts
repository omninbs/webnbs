/**
 * Composed Chinese-source dictionaries for every supported locale.
 *
 * Each locale file supplies only its own entries; the English table is spread underneath so a
 * gap resolves to English, and the lookup falls back to the source text after that. Chinese is
 * the source language, so its record stays empty.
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

/** A Chinese source string mapped to its translation in one locale. */
export type UI_TEXT_TABLE = Record<string, string>;

/** Composed translation tables in the legacy locale order. */
export const UI_TEXT: Record<LocaleId, UI_TEXT_TABLE> = {
	'zh-CN': zhCN,
	'en-US': enUS,
	'es-ES': { ...enUS, ...esES },
	'pt-BR': { ...enUS, ...ptBR },
	'ru-RU': { ...enUS, ...ruRU },
	'de-DE': { ...enUS, ...deDE },
	'fr-FR': { ...enUS, ...frFR },
	'ja-JP': { ...enUS, ...jaJP },
	'ko-KR': { ...enUS, ...koKR },
	'id-ID': { ...enUS, ...idID },
};
