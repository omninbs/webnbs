/**
 * Chinese-source translation lookup and the active interface locale.
 *
 * Dictionaries are keyed by the Chinese text itself, mirroring the legacy editor: a visible
 * source string is the lookup key, and a missing entry falls back to English and then to that
 * source. The active locale is a signal, survives reloads under `webnbs_language`, and defaults
 * to English.
 */

import { signal } from '@preact/signals';
import { TEXT, type TextId } from './text';
import { UI_TEXT } from './ui-text';

/** Locale ids accepted by the legacy editor, in its picker order. */
export const LOCALES = [
	'zh-CN',
	'en-US',
	'es-ES',
	'pt-BR',
	'ru-RU',
	'de-DE',
	'fr-FR',
	'ja-JP',
	'ko-KR',
	'id-ID',
] as const;

/** One of the locale ids the interface can display. */
export type LocaleId = (typeof LOCALES)[number];

/** Lower-case alias kept for the existing language pickers. */
export const locales = LOCALES;

/** Chrome labels keyed by stable id, exposed for shell-level messages. */
export { TEXT };
export type { TextId };

/** Locale used before a stored preference is found. */
const DEFAULT_LOCALE: LocaleId = 'en-US';

/** Storage key shared with the legacy editor. */
const STORAGE_KEY = 'webnbs_language';

function normalize(value: string): LocaleId | null {
	const candidate = value.trim().replace(/_/g, '-').toLowerCase();
	if (!candidate) return null;
	const exact = LOCALES.find((id) => id.toLowerCase() === candidate);
	if (exact) return exact;
	const language = candidate.split('-')[0];
	return LOCALES.find((id) => id.toLowerCase().startsWith(`${language}-`)) ?? null;
}

function detectLocale(): LocaleId {
	try {
		const stored = localStorage.getItem(STORAGE_KEY);
		const match = stored ? normalize(stored) : null;
		if (match) return match;
	} catch {
		// Storage can be unavailable in private contexts.
	}
	return DEFAULT_LOCALE;
}

/** Active interface locale; writing it repaints every subscribed component. */
export const locale = signal<LocaleId>(detectLocale());

// The first paint is already labelled: a stored locale must not wait for the next switch.
applyDocumentLocale(locale.value);

/** Switches the active locale, persists it and keeps the document language in sync. */
export function setLocale(next: LocaleId): void {
	locale.value = next;
	try {
		localStorage.setItem(STORAGE_KEY, next);
	} catch {
		// Persistence is best-effort; the in-memory locale still changes.
	}
	applyDocumentLocale(next);
}

function applyDocumentLocale(next: LocaleId): void {
	if (typeof document === 'undefined') return;
	document.documentElement.lang = next;
	document.title = TEXT[next].page_title;
}

/** Resolves Chinese source text in the active locale, interpolating `{name}` placeholders. */
export function t(source: string, params?: Record<string, string | number>): string {
	const text = UI_TEXT[locale.value][source] ?? source;
	if (!params) return text;
	return text.replace(/\{(\w+)\}/g, (match, name: string) =>
		name in params ? String(params[name]) : match,
	);
}
