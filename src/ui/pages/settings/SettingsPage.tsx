/**
 * The settings editor: three stacked sections for interface, playback and performance.
 *
 * There are no tabs: every remaining preference is visible in one scrollable column and writes
 * through the store that owns it. Restore defaults resets those stores and returns the interface
 * language to English.
 */

import { LOCALES, locale, setLocale, t, type LocaleId, type TextKey } from '@/app/i18n';
import { preferences, resetPreferences, updatePreferences } from '@/app/store/preferences';
import { gainFromVolumeLevel, volumeLevelFromGain } from '@/core/music/gain';
import { Button, Checkbox, FieldRow, Icon, NumberField, Section, Select } from '@/ui/primitives';
import './settings-page.css';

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

function languageLabel(id: LocaleId): string {
	return t(LANGUAGE_LABEL_KEYS[id]);
}

function parseFrameLimit(value: string): 0 | 30 | 60 {
	if (value === '30') return 30;
	if (value === '0') return 0;
	return 60;
}

function restoreDefaults(): void {
	resetPreferences();
	setLocale('en-US');
}

export function SettingsPage() {
	const current = preferences.value;

	return (
		<div class="page page-settings settings-page" data-page="settings">
			<header class="editor-header">
				<Icon name="Settings" class="editor-header-icon" />
				<h2 class="editor-header-title">{t('common.settings')}</h2>
				<div class="editor-header-actions">
					<Button variant="ghost" size="sm" onClick={restoreDefaults}>
						{t('dialog.restoreDefaults')}
					</Button>
				</div>
			</header>
			<main class="settings-page-main">
				<div class="settings-body">
					<Section title={t('settings.interface')}>
						<FieldRow htmlFor="settings-language" label={t('dialog.language')}>
							<Select
								id="settings-language"
								ariaLabel={t('dialog.language')}
								value={locale.value}
								onChange={(value) => setLocale(value as LocaleId)}
								options={LOCALES.map((id) => ({ value: id, label: languageLabel(id) }))}
							/>
						</FieldRow>
					</Section>

					<Section title={t('settings.playback')}>
						<FieldRow htmlFor="settings-volume" label={t('dialog.volume')}>
							<NumberField
								id="settings-volume"
								variant="slider"
								value={Math.round(volumeLevelFromGain(current.masterGain) * 100)}
								min={0}
								max={100}
								step={1}
								suffix="%"
								ariaLabel={t('dialog.volume')}
								onChange={(volumePercent) =>
									updatePreferences({ masterGain: gainFromVolumeLevel(volumePercent / 100) })}
							/>
						</FieldRow>
						<FieldRow
							htmlFor="settings-track-highlight"
							label={t('settings.trackHighlightOnNote')}
							controlClass="p-row-control--narrow"
						>
							<Checkbox
								id="settings-track-highlight"
								checked={current.trackHighlight}
								ariaLabel={t('settings.trackHighlightOnNote')}
								onChange={(trackHighlight) => updatePreferences({ trackHighlight })}
							/>
						</FieldRow>
					</Section>

					<Section title={t('settings.performance')}>
						<FieldRow htmlFor="settings-render-fps" label={t('settings.frameRate')}>
							<Select
								id="settings-render-fps"
								ariaLabel={t('settings.frameRate')}
								value={String(current.frameLimit)}
								onChange={(value) => updatePreferences({ frameLimit: parseFrameLimit(value) })}
								options={[
									{ value: '30', label: `30 ${t('shell.fps')}` },
									{ value: '60', label: `60 ${t('shell.fps')}` },
									{ value: '0', label: t('settings.vsync') },
								]}
							/>
						</FieldRow>
					</Section>
				</div>
			</main>
		</div>
	);
}
