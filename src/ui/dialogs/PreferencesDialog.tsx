/**
 * Preferences surface: master volume, playback highlighting and the interface language.
 *
 * Every control writes through the store that owns the value, so the dialog keeps no copy of one
 * and a reset is the stored defaults written back. Language is read and set through the i18n
 * module, which persists it and relabels the interface on the spot.
 *
 * The card and the row ladder are the legacy popup's, with the native slider, checkbox and select
 * the ported sheets already draw. The dialog is a projection of the preference signals; closing it
 * never discards a change.
 */

import { locale, locales, setLocale, t, type LocaleId, type TextKey } from '@/app/i18n';
import { preferences, updatePreferences, type Preferences } from '@/app/store/ui';
import { Button, Dialog } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

/** The values the preferences store starts from; a reset restores exactly these. */
export const DEFAULTS: Preferences = { volume: 0.8, trackHighlight: false, timeSignature: 4 };

/** The legacy picker's flags; the name beside a flag is a dictionary entry, never a literal. */
const LANGUAGE_FLAGS: Record<LocaleId, string> = {
	'zh-CN': '🇨🇳',
	'en-US': '🇺🇸',
	'es-ES': '🇪🇸',
	'pt-BR': '🇧🇷',
	'ru-RU': '🇷🇺',
	'de-DE': '🇩🇪',
	'fr-FR': '🇫🇷',
	'ja-JP': '🇯🇵',
	'ko-KR': '🇰🇷',
	'id-ID': '🇮🇩',
};

/** The message that names each language, resolved in the active locale. */
const LANGUAGE_LABEL_KEYS: Record<LocaleId, TextKey> = {
	'zh-CN': 'perf.language.zhCn',
	'en-US': 'perf.language.enUs',
	'es-ES': 'perf.language.esEs',
	'pt-BR': 'perf.language.ptBr',
	'ru-RU': 'perf.language.ruRu',
	'de-DE': 'perf.language.deDe',
	'fr-FR': 'perf.language.frFr',
	'ja-JP': 'perf.language.jaJp',
	'ko-KR': 'perf.language.koKr',
	'id-ID': 'perf.language.idId',
};

/** One picker row: the language's flag, then its name in the active locale. */
function languageLabel(id: LocaleId): string {
	return `${LANGUAGE_FLAGS[id]} ${t(LANGUAGE_LABEL_KEYS[id])}`;
}

export function PreferencesDialog({ onClose }: DialogViewProps) {
	const current = preferences.value;
	return (
		<Dialog
			title={t('dialog.preferences.title')}
			icon="fa-sliders"
			width={460}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<>
					<Button variant="ghost" class="settings-footer-start" onClick={() => updatePreferences(DEFAULTS)}>
						{t('dialog.restoreDefaults')}
					</Button>
					<Button variant="primary" onClick={onClose}>
						{t('common.close')}
					</Button>
				</>
			}
		>
			<div class="settings-group">
				<div class="settings-row">
					<label class="settings-label" for="preferences-volume">
						{t('dialog.volume')}
					</label>
					<span class="settings-control settings-control-wide">
						<input
							id="preferences-volume"
							type="range"
							min="0"
							max="1"
							step="0.01"
							value={String(current.volume)}
							onInput={(event) =>
								updatePreferences({ volume: Number.parseFloat(event.currentTarget.value) })
							}
						/>
					</span>
					<span class="settings-value">{Math.round(current.volume * 100)}%</span>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="preferences-track-highlight">
						{t('dialog.instrument.highlight')}
					</label>
					<span class="settings-control">
						<input
							id="preferences-track-highlight"
							type="checkbox"
							checked={current.trackHighlight}
							onChange={(event) => updatePreferences({ trackHighlight: event.currentTarget.checked })}
						/>
					</span>
				</div>
				<div class="settings-row">
					<label class="settings-label" for="preferences-language">
						{t('dialog.language')}
					</label>
					<span class="settings-control">
						<select
							id="preferences-language"
							value={locale.value}
							onChange={(event) => setLocale(event.currentTarget.value as LocaleId)}
						>
							{locales.map((id) => (
								<option key={id} value={id}>
									{languageLabel(id)}
								</option>
							))}
						</select>
					</span>
				</div>
			</div>
		</Dialog>
	);
}
