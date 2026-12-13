/**
 * The settings popup: the previous editor's four tabs, their groups and their controls.
 *
 * The shell owns the frame, the header and the tab strip. The general and editor tabs own their
 * rows and the state those rows edit; the personalization tab keeps its state and handlers here
 * and renders the appearance rows the shared appearance module provides. The markup and the
 * stylesheet classes are the legacy ones, so the surface keeps the exact metrics and labels its
 * users learned.
 *
 * Appearance controls write the CSS variables and body classes the ported base stylesheet reads,
 * so changing a colour, a material or the background opacity takes effect without a reload.
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import { LOCALES, locale, setLocale, t, type LocaleId } from '@/app/i18n';
import { preferences, updatePreferences, openDialog } from '@/app/store/ui';
import { gridOpacity, setGridOpacity } from '@/app/store/display';
import { followPlayhead } from '@/app/store/transport';
import type { DialogViewProps } from './DialogHost';
import { SettingsDisplayTab } from './SettingsDisplayTab';
import {
	BG_DEFAULT_COLOR,
	BG_FILL_MODES,
	MATERIALS,
	THEME_PRESETS,
	SettingsBackgroundRows,
	SettingsGridRows,
	SettingsSurfaceRows,
	SettingsThemeRows,
	applyBgColor,
	applyBgMode,
	applyBgOpacity,
	applyGridMaterial,
	applyMaterial,
	applyMediaClasses,
	applyPanelAlpha,
	applyTheme,
	initializeAppearance,
	normalizeHex,
	readMedia,
	readStored,
	removeStored,
	useStored,
	useStoredChoice,
	useStoredFlag,
	writeStored,
	type MediaSelection,
} from './settings-appearance';
import './settings.css';

const TABS = [
	{ id: 'general', label: '通用' },
	{ id: 'editor', label: '编辑器' },
	{ id: 'display', label: '显示' },
	{ id: 'personal', label: '个性化' },
] as const;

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

initializeAppearance();

export function SettingsDialog({ onClose }: DialogViewProps) {
	const frame = useRef<HTMLDivElement>(null);
	const [tab, setTab] = useState<(typeof TABS)[number]['id']>('general');

	useEffect(() => {
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		frame.current?.focus();
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			onClose();
		};
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('keydown', onKeyDown);
			previous?.focus();
		};
	}, [onClose]);

	return (
		<div
			class="popup active"
			id="settings-popup"
			role="dialog"
			aria-modal="true"
			aria-label={t('设置')}
			onPointerDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				ref={frame}
				class="popup-content settings-dialog"
				tabIndex={-1}
				onPointerDown={(event) => event.stopPropagation()}
			>
				<div class="settings-header">
					<i class="fa-solid fa-gear" />
					<h4>{t('设置')}</h4>
					<button
						class="settings-close-btn"
						id="settings-close-btn"
						type="button"
						aria-label={t('关闭')}
						onClick={(event) => {
							event.stopPropagation();
							onClose();
						}}
					>
						×
					</button>
				</div>
				<div class="settings-tabs">
					{TABS.map((entry) => (
						<button
							key={entry.id}
							class={`settings-tab${tab === entry.id ? ' active' : ''}`}
							data-settings-tab={entry.id}
							type="button"
							onClick={() => setTab(entry.id)}
						>
							{t(entry.label)}
						</button>
					))}
				</div>
				<div class="settings-body">
					<SettingsGeneralTab active={tab === 'general'} onClose={onClose} />
					<SettingsEditorTab active={tab === 'editor'} />
					<SettingsDisplayTab active={tab === 'display'} />
					<SettingsPersonalTab active={tab === 'personal'} />
				</div>
			</div>
		</div>
	);
}

/* General ---------------------------------------------------------------- */

function SettingsGeneralTab({ active, onClose }: { active: boolean; onClose: () => void }) {
	const [fps, setFps] = useStoredChoice('render_fps_limit', '60', ['30', '60', '0']);
	const [enhance, setEnhance] = useState(false);
	const [sfMode, setSfMode] = useStoredChoice('midi_sf_mode', 'ask', ['ask', 'auto', 'off']);

	return (
		<div class={`settings-tab-panel${active ? ' active' : ''}`} id="settings-tab-general">
			<div class="settings-group">
				<div class="settings-group-title">{t('界面')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-language">
						{t('语言')}
					</label>
					<select
						id="settings-language"
						class="settings-control"
						aria-label={t('语言')}
						value={locale.value}
						onChange={(event) => setLocale(event.currentTarget.value as LocaleId)}
					>
						{LOCALES.map((id) => (
							<option key={id} value={id}>
								{LANGUAGE_NAMES[id]}
							</option>
						))}
					</select>
				</div>
				<div class="settings-row settings-btn-row">
					<button class="popup-btn settings-action-btn" id="settings-storage-clean-btn" type="button">
						{t('清理本地缓存')}
					</button>
					<button
						class="popup-btn settings-action-btn"
						id="settings-about-btn"
						type="button"
						onClick={() => {
							onClose();
							openDialog('about');
						}}
					>
						{t('关于 webnbs')}
					</button>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('性能')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-render-fps">
						{t('画面帧率')}
					</label>
					<select
						id="settings-render-fps"
						class="settings-control"
						value={fps}
						onChange={(event) => setFps(event.currentTarget.value)}
					>
						<option value="30">30 FPS</option>
						<option value="60">60 FPS</option>
						<option value="0">{t('垂直同步')}</option>
					</select>
				</div>
				<div class="settings-row">
					<label class="settings-label">
						<input
							type="checkbox"
							id="settings-audio-enhance"
							checked={enhance}
							onChange={(event) => setEnhance(event.currentTarget.checked)}
						/>{' '}
						{t('空间音效')}
					</label>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('MIDI 音色库')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label">{t('音色库')}</label>
					<div class="settings-control settings-control-wide">
						<select
							id="settings-midi-sf-mode"
							value={sfMode}
							onChange={(event) => setSfMode(event.currentTarget.value)}
						>
							<option value="ask">{t('播放时询问')}</option>
							<option value="auto">{t('自动后台下载')}</option>
							<option value="off">{t('不使用 (内置合成器)')}</option>
						</select>
						<button class="settings-mini-btn" id="settings-midi-sf-download" type="button">
							{t('立即下载')}
						</button>
						<button class="settings-mini-btn" id="settings-midi-sf-clear" type="button">
							{t('清除缓存')}
						</button>
					</div>
				</div>
				<div class="settings-row">
					<span class="settings-hint">
						{t('音色库状态:')} <span id="settings-midi-sf-status">{t('未下载')}</span>
					</span>
				</div>
			</div>
		</div>
	);
}

/* Editor ----------------------------------------------------------------- */

function SettingsEditorTab({ active }: { active: boolean }) {
	const [follow, setFollow] = useStoredFlag('noteblock.follow_progress', true);
	const [regionStart, setRegionStart] = useStoredFlag('noteblock.region_start_play', true);
	const [regionStop, setRegionStop] = useStoredFlag('noteblock.region_stop_after', true);
	const [highlight, setHighlight] = useStoredFlag('highlight_animation', true);
	const [streamingLyrics, setStreamingLyrics] = useStoredFlag('streaming_lyrics', true);
	const [timelineHeight, setTimelineHeight] = useStoredChoice('timeline_view_height', 'small', [
		'small',
		'medium',
		'large',
	]);
	const [timelinePos, setTimelinePos] = useStoredChoice('timeline_pos_nbs', 'top', ['top', 'bottom']);
	const [timelineMap, setTimelineMap] = useStoredChoice('timeline_map_mode', 'track', [
		'track',
		'pitch',
	]);
	const [segAnnotation, setSegAnnotation] = useStoredChoice('segment_annotation_mode', 'lane', [
		'both',
		'lane',
		'notes',
	]);
	const [trackColor, setTrackColor] = useStoredFlag('track_highlight_color', true);
	const [trackPosition, setTrackPosition] = useStoredChoice('track_highlight_position', 'pitch', [
		'pitch',
		'volume',
	]);
	const trackHighlight = preferences.value.trackHighlight;

	useEffect(() => {
		followPlayhead.value = follow;
	}, [follow]);

	return (
		<div class={`settings-tab-panel${active ? ' active' : ''}`} id="settings-tab-editor">
			<div class="settings-group">
				<div class="settings-group-title">{t('播放')}</div>
				<div class="settings-row">
					<label class="settings-label">
						<input
							type="checkbox"
							id="settings-smooth-scroll"
							checked={follow}
							onChange={(event) => setFollow(event.currentTarget.checked)}
						/>{' '}
						{t('跟随播放指示器')}
					</label>
				</div>
				<div class="settings-row">
					<label class="settings-label">
						<input
							type="checkbox"
							id="settings-region-start-play"
							checked={regionStart}
							onChange={(event) => setRegionStart(event.currentTarget.checked)}
						/>{' '}
						{t('在区间时开始播放')}
					</label>
				</div>
				<div class="settings-row">
					<label class="settings-label">
						<input
							type="checkbox"
							id="settings-region-stop-after"
							checked={regionStop}
							onChange={(event) => setRegionStop(event.currentTarget.checked)}
						/>{' '}
						{t('在区间后停止播放')}
					</label>
				</div>
				<div class="settings-row">
					<label class="settings-label">
						<input
							type="checkbox"
							id="settings-highlight-animation"
							checked={highlight}
							onChange={(event) => setHighlight(event.currentTarget.checked)}
						/>{' '}
						{t('音符播放高亮')}
					</label>
				</div>
				<div class="settings-row">
					<label class="settings-label">
						<input
							type="checkbox"
							id="settings-track-highlight"
							checked={trackHighlight}
							onChange={(event) =>
								updatePreferences({ trackHighlight: event.currentTarget.checked })
							}
						/>{' '}
						{t('音符触发时轨道高亮')}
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
							checked={trackColor}
							disabled={!trackHighlight}
							onChange={(event) => setTrackColor(event.currentTarget.checked)}
						/>{' '}
						{t('高亮跟随音色颜色')}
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
							checked={trackPosition === 'volume'}
							disabled={!trackHighlight}
							onChange={() => setTrackPosition('volume')}
						/>{' '}
						{t('根据音量调整位置')}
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
							checked={trackPosition === 'pitch'}
							disabled={!trackHighlight}
							onChange={() => setTrackPosition('pitch')}
						/>{' '}
						{t('根据音调调整位置')}
					</label>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('歌词')}</div>
				<div class="settings-row">
					<label class="settings-label">
						<input
							type="checkbox"
							id="settings-streaming-lyrics"
							checked={streamingLyrics}
							onChange={(event) => setStreamingLyrics(event.currentTarget.checked)}
						/>{' '}
						{t('流式歌词')}
					</label>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('时间栏')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-timeline-height">
						{t('时间栏视图高度')}
					</label>
					<select
						id="settings-timeline-height"
						class="settings-control"
						value={timelineHeight}
						onChange={(event) => setTimelineHeight(event.currentTarget.value)}
					>
						<option value="small">{t('小')}</option>
						<option value="medium">{t('中')}</option>
						<option value="large">{t('大')}</option>
					</select>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-timeline-pos-nbs">
						{t('时间栏位置')}
					</label>
					<select
						id="settings-timeline-pos-nbs"
						class="settings-control"
						value={timelinePos}
						onChange={(event) => setTimelinePos(event.currentTarget.value)}
					>
						<option value="top">{t('顶部')}</option>
						<option value="bottom">{t('底部')}</option>
					</select>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-timeline-map-mode">
						{t('时间栏地图显示')}
					</label>
					<select
						id="settings-timeline-map-mode"
						class="settings-control"
						value={timelineMap}
						onChange={(event) => setTimelineMap(event.currentTarget.value)}
					>
						<option value="track">{t('根据轨道位置')}</option>
						<option value="pitch">{t('根据音调大小')}</option>
					</select>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('片段显示')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="settings-seg-annotation">
						{t('标注片段轨道信息')}
					</label>
					<select
						id="settings-seg-annotation"
						class="settings-control"
						value={segAnnotation}
						onChange={(event) => setSegAnnotation(event.currentTarget.value)}
					>
						<option value="both">{t('两者都显示')}</option>
						<option value="lane">{t('仅音轨栏显示')}</option>
						<option value="notes">{t('仅音符面板显示')}</option>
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
		return saved === 'custom' || THEME_PRESETS.some((preset) => preset.id === saved)
			? saved
			: 'default';
	});
	const [customColor, setCustomColor] = useState(
		() => normalizeHex(readStored('ui_theme_custom') ?? '') ?? '#6fa9e6',
	);
	const [bgColor, setBgColor] = useStored('bg_color', BG_DEFAULT_COLOR);
	const [bgOpacity, setBgOpacity] = useStored('bg_opacity', '0');
	const [bgMode, setBgMode] = useStoredChoice('bg_mode', 'cover', BG_FILL_MODES);
	const [bgMaterial, setBgMaterial] = useStoredChoice('bg_material', 'frosted', MATERIALS);
	const [gridMaterial, setGridMaterial] = useStoredChoice('grid_material', 'plain', MATERIALS);
	const [panelOpacity, setPanelOpacity] = useStored('panel_opacity', '50');
	const [trackPanelOpacity, setTrackPanelOpacity] = useStored('track_panel_opacity', '60');

	const [media, setMedia] = useState<MediaSelection | null>(readMedia);
	const fileInput = useRef<HTMLInputElement>(null);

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

	const changeBgColor = (color: string): void => {
		setBgColor(color);
		applyBgColor(color);
	};

	const resetBgColor = (): void => {
		removeStored('bg_color');
		setBgColor(BG_DEFAULT_COLOR);
		applyBgColor(BG_DEFAULT_COLOR);
	};

	const changeBgOpacity = (value: string): void => {
		setBgOpacity(value);
		applyBgOpacity(Number.parseInt(value, 10));
	};

	const changeBgMode = (mode: string): void => {
		setBgMode(mode);
		applyBgMode(mode);
	};

	const changeBgMaterial = (material: string): void => {
		setBgMaterial(material);
		applyMaterial(material);
	};

	const changeGridMaterial = (material: string): void => {
		setGridMaterial(material);
		applyGridMaterial(material);
	};

	const changePanelOpacity = (value: string): void => {
		setPanelOpacity(value);
		applyPanelAlpha(Number.parseInt(value, 10));
	};

	const pickMedia = (event: Event): void => {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		if (!file) return;
		const kind: MediaSelection['kind'] = file.type.startsWith('video') ? 'video' : 'image';
		const next = { name: file.name, kind, size: file.size };
		setMedia(next);
		if (kind === 'video') {
			writeStored('bg_video_name', file.name);
			writeStored('bg_video_size', String(file.size));
			removeStored('bg_filename');
		} else {
			writeStored('bg_filename', file.name);
			removeStored('bg_video_name');
			removeStored('bg_video_size');
		}
		applyMediaClasses(next);
	};

	const clearMedia = (): void => {
		setMedia(null);
		removeStored('bg_filename');
		removeStored('bg_video_name');
		removeStored('bg_video_size');
		if (fileInput.current) fileInput.current.value = '';
		applyMediaClasses(null);
	};

	return (
		<div class={`settings-tab-panel${active ? ' active' : ''}`} id="settings-tab-personal">
			<SettingsThemeRows
				theme={theme}
				customColor={customColor}
				onChooseTheme={chooseTheme}
				onCustomColor={changeCustomColor}
			/>
			<SettingsBackgroundRows
				media={media}
				fileInput={fileInput}
				bgColor={bgColor}
				bgOpacity={bgOpacity}
				bgMode={bgMode}
				onPickMedia={pickMedia}
				onClearMedia={clearMedia}
				onChangeBgColor={changeBgColor}
				onResetBgColor={resetBgColor}
				onChangeBgOpacity={changeBgOpacity}
				onChangeBgMode={changeBgMode}
			/>
			<SettingsSurfaceRows
				bgMaterial={bgMaterial}
				panelOpacity={panelOpacity}
				trackPanelOpacity={trackPanelOpacity}
				onChangeBgMaterial={changeBgMaterial}
				onChangePanelOpacity={changePanelOpacity}
				onChangeTrackPanelOpacity={setTrackPanelOpacity}
			/>
			<SettingsGridRows
				gridMaterial={gridMaterial}
				gridOpacity={gridOpacity.value}
				onChangeGridMaterial={changeGridMaterial}
				onChangeGridOpacity={setGridOpacity}
			/>
			<div class="settings-group">
				<div class="settings-hint settings-hint-block">
					{t(
						'背景图片或视频覆盖整个网页，视频会自动静音循环播放；填充方式决定画面如何铺满屏幕；不透明度 100% 完全透明, 0% 不透明；表面材质控制工具栏, 网格材质单独控制音符网格区域；面板透明度控制工具栏透明程度, 音轨栏透明度单独控制左侧音轨信息栏',
					)}
				</div>
			</div>
		</div>
	);
}
