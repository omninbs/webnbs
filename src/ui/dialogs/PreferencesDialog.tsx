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

import { locale, locales, setLocale, t, type LocaleId } from '@/app/i18n';
import { preferences, updatePreferences, type Preferences } from '@/app/store/ui';
import { Button, Dialog } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

/** The values the preferences store starts from; a reset restores exactly these. */
const DEFAULTS: Preferences = { volume: 0.8, trackHighlight: false, timeSignature: 4 };

/** The legacy picker's labels; a language names itself, never the active locale. */
const LANGUAGE_NAMES: Record<LocaleId, string> = {
	'zh-CN': '🇨🇳 简体中文',
	'en-US': '🇺🇸 English (United States)',
	'es-ES': '🇪🇸 Español',
	'pt-BR': '🇧🇷 Português (Brasil)',
	'ru-RU': '🇷🇺 Русский',
	'de-DE': '🇩🇪 Deutsch',
	'fr-FR': '🇫🇷 Français',
	'ja-JP': '🇯🇵 日本語',
	'ko-KR': '🇰🇷 한국어',
	'id-ID': '🇮🇩 Bahasa Indonesia',
};

export function PreferencesDialog({ onClose }: DialogViewProps) {
	const current = preferences.value;
	return (
		<Dialog
			title={t('偏好设置')}
			icon="fa-sliders"
			width={460}
			onClose={onClose}
			closeLabel={t('关闭')}
			footer={
				<>
					<Button variant="ghost" class="settings-footer-start" onClick={() => updatePreferences(DEFAULTS)}>
						{t('恢复默认')}
					</Button>
					<Button variant="primary" onClick={onClose}>
						{t('关闭')}
					</Button>
				</>
			}
		>
			<div class="settings-group">
				<div class="settings-row">
					<label class="settings-label" for="preferences-volume">
						{t('音量')}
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
						{t('高亮当前音轨')}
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
						{t('语言')}
					</label>
					<span class="settings-control">
						<select
							id="preferences-language"
							value={locale.value}
							onChange={(event) => setLocale(event.currentTarget.value as LocaleId)}
						>
							{locales.map((id) => (
								<option key={id} value={id}>
									{LANGUAGE_NAMES[id]}
								</option>
							))}
						</select>
					</span>
				</div>
			</div>
		</Dialog>
	);
}
