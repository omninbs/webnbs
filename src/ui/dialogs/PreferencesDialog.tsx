/**
 * Preferences surface: master volume, playback highlighting and the interface language.
 *
 * Every control writes through the store that owns the value, so the dialog keeps no copy of one
 * and a reset is the stored defaults written back. Language is read and set through the i18n
 * module, which persists it and relabels the interface on the spot.
 *
 * The surface mounts the shared `Dialog` primitive over the settings row ladder, with the shared
 * slider, checkbox and select primitives. The dialog is a projection of the preference signals;
 * closing it never discards a change.
 */

import { locale, locales, setLocale, t, type LocaleId, type TextKey } from '@/app/i18n';
import { preferences, updatePreferences, type Preferences } from '@/app/store/ui';
import { Button, Checkbox, Dialog, Select, Slider } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

/** The values the preferences store starts from; a reset restores exactly these. */
export const DEFAULTS: Preferences = { volume: 0.8, trackHighlight: false, timeSignature: 4 };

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

/** One picker row: the language's name in the active locale. */
function languageLabel(id: LocaleId): string {
	return t(LANGUAGE_LABEL_KEYS[id]);
}

export function PreferencesDialog({ onClose }: DialogViewProps) {
	const current = preferences.value;
	return (
		<Dialog
			title={t('dialog.preferences.title')}
			icon="Sliders"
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
					<span class="settings-label">{t('dialog.volume')}</span>
					<span class="settings-control settings-control-wide">
						<Slider value={current.volume} min={0} max={1} step={0.01} ariaLabel={t('dialog.volume')} onChange={(volume) => updatePreferences({ volume })} />
					</span>
					<span class="settings-value">{Math.round(current.volume * 100)}%</span>
				</div>
				<div class="settings-row settings-inline-row">
					<span class="settings-label">{t('dialog.instrument.highlight')}</span>
					<span class="settings-control">
						<Checkbox checked={current.trackHighlight} ariaLabel={t('dialog.instrument.highlight')} onChange={(trackHighlight) => updatePreferences({ trackHighlight })} />
					</span>
				</div>
				<div class="settings-row">
					<span class="settings-label">{t('dialog.language')}</span>
					<span class="settings-control">
						<Select
							id="preferences-language"
							ariaLabel={t('dialog.language')}
							value={locale.value}
							onChange={(value) => setLocale(value as LocaleId)}
							options={locales.map((id) => ({ value: id, label: languageLabel(id) }))}
						/>
					</span>
				</div>
			</div>
		</Dialog>
	);
}
