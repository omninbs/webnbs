/**
 * The settings surface's four groups and every row they draw.
 *
 * The body holds the controls and nothing else: no frame, no backdrop, no Escape handling, so the
 * same rows serve the popup and the settings page. The caller owns which group is visible, and the
 * group list lives here, so the two surfaces can never disagree about the tabs they offer.
 *
 * The general and editor tabs own their rows; the values they edit come from the settings store,
 * which the canvas adapter reads. The personalization tab keeps its state and handlers here and
 * renders the appearance rows the shared appearance module provides. Appearance controls write the
 * CSS variables and body classes the ported base stylesheet reads, so changing a colour, a material
 * or the background opacity takes effect without a reload.
 */

import { useState } from 'preact/hooks';
import { LOCALES, locale, setLocale, t, type LocaleId, type TextKey } from '@/app/i18n';
import type { IconName } from '@/app/icons';
import { preferences, updatePreferences, openDialog } from '@/app/store/ui';
import { followPlayhead } from '@/app/store/transport';
import {
	frameLimit,
	setFollowProgress,
	setFrameLimit,
	setTimelineHeight,
	setTimelineMapMode,
	setTimelinePosition,
	setTrackHighlightColor,
	setTrackHighlightPosition,
	timelineHeight,
	timelineMapMode,
	timelinePosition,
	trackHighlightColor,
	trackHighlightPosition,
} from '@/app/store/settings';
import { SettingsDisplayTab } from './SettingsDisplayTab';
import {
	ACCENT_PRESETS,
	SettingsThemeRows,
	applyTheme,
	initializeAppearance,
	normalizeHex,
	readStored,
	writeStored,
} from './settings-appearance';
import './settings.css';

/** The groups in the order the popup's tab strip and the page's directory both draw them. */
export const SETTINGS_TABS = [
	{ id: 'general', label: 'settings.tab.general', icon: 'SlidersVertical' },
	{ id: 'editor', label: 'settings.tab.editor', icon: 'SquarePen' },
	{ id: 'display', label: 'settings.tab.display', icon: 'Eye' },
	{ id: 'personal', label: 'settings.tab.personal', icon: 'Palette' },
] as const satisfies readonly { id: string; label: TextKey; icon: IconName }[];

export type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];

/** The picker's flags; the name beside a flag is a dictionary entry, never a literal. */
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

initializeAppearance();

export interface SettingsBodyProps {
	/** The group whose rows are visible; the surface around the body owns the selection. */
	tab: SettingsTabId;
	/** Called when a row leaves the surface, e.g. the about row; a page has nothing to close. */
	onClose?: () => void;
}

export function SettingsBody({ tab, onClose }: SettingsBodyProps) {
	return (
		<div class="settings-body">
			<SettingsGeneralTab active={tab === 'general'} onClose={onClose} />
			<SettingsEditorTab active={tab === 'editor'} />
			<SettingsDisplayTab active={tab === 'display'} />
			<SettingsPersonalTab active={tab === 'personal'} />
		</div>
	);
}

/* General ---------------------------------------------------------------- */

function SettingsGeneralTab({ active, onClose }: { active: boolean; onClose?: () => void }) {
	const current = preferences.value;

	return (
		<div class={`settings-tab-panel${active ? ' active' : ''}`} id="settings-tab-general">
			<div class="settings-group">
				<div class="settings-group-title">{t('settings.interface')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-language">
						{t('dialog.language')}
					</label>
					<select
						id="settings-language"
						class="settings-control"
						aria-label={t('dialog.language')}
						value={locale.value}
						onChange={(event) => setLocale(event.currentTarget.value as LocaleId)}
					>
						{LOCALES.map((id) => (
							<option key={id} value={id}>
								{languageLabel(id)}
							</option>
						))}
					</select>
				</div>
				<div class="settings-row settings-btn-row">
					<button
						class="popup-btn settings-action-btn"
						id="settings-about-btn"
						type="button"
						onClick={() => {
							onClose?.();
							openDialog('about');
						}}
					>
						{t('dialog.about.title')}
					</button>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('settings.playback')}</div>
				<div class="settings-row">
					<label class="settings-label" for="settings-volume">
						{t('dialog.volume')}
					</label>
					<span class="settings-control settings-control-wide">
						<input
							id="settings-volume"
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
					<label class="settings-label" for="settings-track-highlight">
						{t('settings.trackHighlightOnNote')}
					</label>
					<span class="settings-control">
						<input
							id="settings-track-highlight"
							type="checkbox"
							checked={current.trackHighlight}
							onChange={(event) =>
								updatePreferences({ trackHighlight: event.currentTarget.checked })
							}
						/>
					</span>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('settings.performance')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-render-fps">
						{t('settings.frameRate')}
					</label>
					<select
						id="settings-render-fps"
						class="settings-control"
						value={frameLimit.value}
						onChange={(event) => setFrameLimit(event.currentTarget.value)}
					>
						<option value="30">30 FPS</option>
						<option value="60">60 FPS</option>
						<option value="0">{t('settings.vsync')}</option>
					</select>
				</div>
			</div>
		</div>
	);
}

/* Editor ----------------------------------------------------------------- */

function SettingsEditorTab({ active }: { active: boolean }) {
	const trackHighlight = preferences.value.trackHighlight;

	return (
		<div class={`settings-tab-panel${active ? ' active' : ''}`} id="settings-tab-editor">
			<div class="settings-group">
				<div class="settings-group-title">{t('settings.playback')}</div>
				<div class="settings-row">
					<label class="settings-label">
						<input
							type="checkbox"
							id="settings-smooth-scroll"
							checked={followPlayhead.value}
							onChange={(event) => setFollowProgress(event.currentTarget.checked)}
						/>{' '}
						{t('settings.followPlayhead')}
					</label>
				</div>
				<div class="settings-row">
					<label class="settings-label">
						<input
							type="checkbox"
							id="settings-track-highlight-editor"
							checked={trackHighlight}
							onChange={(event) =>
								updatePreferences({ trackHighlight: event.currentTarget.checked })
							}
						/>{' '}
						{t('settings.trackHighlightOnNote')}
					</label>
				</div>
				<div
					class={`settings-row settings-sub-row${trackHighlight ? '' : ' is-disabled'}`}
					id="settings-track-highlight-color-row"
				>
					<label class="settings-label">
						<input
							type="checkbox"
							id="settings-track-highlight-color"
							checked={trackHighlightColor.value}
							disabled={!trackHighlight}
							onChange={(event) => setTrackHighlightColor(event.currentTarget.checked)}
						/>{' '}
						{t('settings.highlightFollowsTimbreColor')}
					</label>
				</div>
				<div
					class={`settings-row settings-sub-row${trackHighlight ? '' : ' is-disabled'}`}
					id="settings-track-highlight-pos-row"
				>
					<label class="settings-label">
						<input
							type="radio"
							name="settings-track-highlight-pos"
							id="settings-track-highlight-pos-volume"
							value="volume"
							checked={trackHighlightPosition.value === 'volume'}
							disabled={!trackHighlight}
							onChange={() => setTrackHighlightPosition('volume')}
						/>{' '}
						{t('settings.adjustPositionByVolume')}
					</label>
				</div>
				<div
					class={`settings-row settings-sub-row${trackHighlight ? '' : ' is-disabled'}`}
					id="settings-track-highlight-pos-pitch-row"
				>
					<label class="settings-label">
						<input
							type="radio"
							name="settings-track-highlight-pos"
							id="settings-track-highlight-pos-pitch"
							value="pitch"
							checked={trackHighlightPosition.value === 'pitch'}
							disabled={!trackHighlight}
							onChange={() => setTrackHighlightPosition('pitch')}
						/>{' '}
						{t('settings.adjustPositionByPitch')}
					</label>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('settings.timeline')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-timeline-height">
						{t('settings.timelinePreviewHeight')}
					</label>
					<select
						id="settings-timeline-height"
						class="settings-control"
						value={timelineHeight.value}
						onChange={(event) => setTimelineHeight(event.currentTarget.value)}
					>
						<option value="small">{t('settings.small')}</option>
						<option value="medium">{t('settings.medium')}</option>
						<option value="large">{t('settings.large')}</option>
					</select>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-timeline-pos-nbs">
						{t('settings.timelinePosition')}
					</label>
					<select
						id="settings-timeline-pos-nbs"
						class="settings-control"
						value={timelinePosition.value}
						onChange={(event) => setTimelinePosition(event.currentTarget.value)}
					>
						<option value="top">{t('settings.top')}</option>
						<option value="bottom">{t('settings.bottom')}</option>
					</select>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-timeline-map-mode">
						{t('settings.timelineMapView')}
					</label>
					<select
						id="settings-timeline-map-mode"
						class="settings-control"
						value={timelineMapMode.value}
						onChange={(event) => setTimelineMapMode(event.currentTarget.value)}
					>
						<option value="track">{t('settings.byTrackPosition')}</option>
						<option value="pitch">{t('settings.byPitch')}</option>
					</select>
				</div>
			</div>
		</div>
	);
}

/* Personalization -------------------------------------------------------- */

function SettingsPersonalTab({ active }: { active: boolean }) {
	const [theme, setTheme] = useState(() => {
		const saved = readStored('ui_theme') ?? 'default';
		return saved === 'custom' || ACCENT_PRESETS.some((preset) => preset.id === saved)
			? saved
			: 'default';
	});
	const [customColor, setCustomColor] = useState(
		() => normalizeHex(readStored('ui_theme_custom') ?? '') ?? '#6fa9e6',
	);

	const chooseTheme = (id: string): void => {
		setTheme(id);
		applyTheme(id, customColor);
		writeStored('ui_theme', id);
	};

	const changeCustomColor = (color: string): void => {
		setCustomColor(color);
		writeStored('ui_theme_custom', color);
		writeStored('ui_theme', 'custom');
		setTheme('custom');
		applyTheme('custom', color);
	};

	return (
		<div class={`settings-tab-panel${active ? ' active' : ''}`} id="settings-tab-personal">
			<SettingsThemeRows
				theme={theme}
				customColor={customColor}
				onChooseTheme={chooseTheme}
				onCustomColor={changeCustomColor}
			/>
			<div class="settings-group">
				<div class="settings-hint settings-hint-block">{t('dialog.accentHint')}</div>
			</div>
		</div>
	);
}
