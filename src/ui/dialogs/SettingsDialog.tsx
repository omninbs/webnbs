/**
 * The settings popup: the previous editor's four tabs, their groups and their controls.
 *
 * The markup and the stylesheet classes are the legacy ones, so the surface keeps the exact
 * metrics, labels and control shapes its users learned. Values that a store already owns are read
 * and written through that store; the rest stay on the same `localStorage` keys the legacy editor
 * used, because they are view preferences rather than document data.
 *
 * Appearance controls write the CSS variables and body classes the ported base stylesheet reads,
 * so changing a colour, a material or the background opacity takes effect without a reload.
 */

import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { LOCALES, locale, setLocale, t, type LocaleId } from '@/app/i18n';
import { preferences, updatePreferences, openDialog } from '@/app/store/ui';
import { followPlayhead } from '@/app/store/transport';
import {
	flatNotation,
	gridOpacity,
	noteBlockNames,
	noteClicks,
	noteDisplay,
	octaveLabels,
	setFlatNotation,
	setGridOpacity,
	setNoteBlockNames,
	setNoteClicks,
	setNoteDisplay,
	setOctaveLabels,
	type Corner,
	type NoteDisplayConfig,
	type SizeStep,
} from '@/app/store/display';
import inst0Icon from '@/assets/sprites/spr_instrumenticons/inst_0.png';
import inst1Icon from '@/assets/sprites/spr_instrumenticons/inst_1.png';
import inst7Icon from '@/assets/sprites/spr_instrumenticons/inst_7.png';
import { instrumentColor } from '@/core/song/palette';
import type { DialogViewProps } from './DialogHost';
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

const BG_DEFAULT_COLOR = '#1a1a2e';
const BG_FILL_MODES = ['cover', 'contain', 'stretch', 'tile', 'center'] as const;
type BgFill = (typeof BG_FILL_MODES)[number];

const BG_FILL_CARDS: readonly { value: BgFill; name: string; title: string; icon: string }[] = [
	{
		value: 'cover',
		name: '填满',
		title: '等比放大铺满整个屏幕，超出部分裁切',
		icon: 'fa-expand',
	},
	{
		value: 'contain',
		name: '适应',
		title: '完整显示画面，空余区域露出背景底色',
		icon: 'fa-compress',
	},
	{
		value: 'stretch',
		name: '拉伸',
		title: '拉伸铺满屏幕，画面比例会变形',
		icon: 'fa-arrows-left-right',
	},
	{
		value: 'tile',
		name: '平铺',
		title: '保持原始尺寸重复平铺',
		icon: 'fa-border-all',
	},
	{
		value: 'center',
		name: '居中',
		title: '原始尺寸居中显示，四周露出背景底色',
		icon: 'fa-circle-dot',
	},
];

const THEME_PRESETS: readonly { id: string; name: string; color: string }[] = [
	{ id: 'default', name: '云青', color: '#4cc2ff' },
	{ id: 'teal', name: '薄荷', color: '#4ecdc4' },
	{ id: 'violet', name: '紫罗兰', color: '#a78bfa' },
	{ id: 'sunset', name: '落日', color: '#ffa94d' },
	{ id: 'rose', name: '玫瑰', color: '#ff6b7d' },
	{ id: 'forest', name: '森绿', color: '#51cf66' },
	{ id: 'mono', name: '石墨', color: '#9aa8b5' },
];

const THEME_ACCENT_VARS = [
	'--accent',
	'--accent-hover',
	'--accent-pressed',
	'--accent-secondary',
	'--accent-tertiary',
];

const MATERIALS = ['plain', 'frosted', 'acrylic'] as const;
const SIZE_STEPS = ['large', 'medium', 'small'] as const;
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

interface MediaSelection {
	name: string;
	kind: 'image' | 'video';
	size: number;
}

/* Storage ---------------------------------------------------------------- */

function readStored(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function writeStored(key: string, value: string): void {
	try {
		localStorage.setItem(key, value);
	} catch {
		// Private mode: the setting stays in memory only.
	}
}

function removeStored(key: string): void {
	try {
		localStorage.removeItem(key);
	} catch {
		// Nothing to remove when storage is unavailable.
	}
}

function useStored(key: string, fallback: string): [string, (value: string) => void] {
	const [value, setValue] = useState(() => readStored(key) ?? fallback);
	const set = (next: string): void => {
		setValue(next);
		writeStored(key, next);
	};
	return [value, set];
}

function useStoredFlag(key: string, fallback: boolean): [boolean, (value: boolean) => void] {
	const [value, setValue] = useState(
		() => (readStored(key) ?? (fallback ? '1' : '0')) === '1',
	);
	const set = (next: boolean): void => {
		setValue(next);
		writeStored(key, next ? '1' : '0');
	};
	return [value, set];
}

function useStoredChoice(
	key: string,
	fallback: string,
	allowed: readonly string[],
): [string, (value: string) => void] {
	const [value, setValue] = useState(() => {
		const stored = readStored(key);
		return stored && allowed.includes(stored) ? stored : fallback;
	});
	const set = (next: string): void => {
		setValue(next);
		writeStored(key, next);
	};
	return [value, set];
}

/* Appearance ------------------------------------------------------------- */

function normalizeHex(hex: string): string | null {
	const value = hex.trim().toLowerCase();
	const prefixed = value.startsWith('#') ? value : `#${value}`;
	return /^#[0-9a-f]{6}$/.test(prefixed) ? prefixed : null;
}

function blendHex(hex: string, target: number, amount: number): string {
	const channel = (offset: number): string => {
		const value = Number.parseInt(hex.slice(offset, offset + 2), 16);
		const mixed = Math.round(value + (target - value) * amount);
		return mixed.toString(16).padStart(2, '0');
	};
	return `#${channel(1)}${channel(3)}${channel(5)}`;
}

function applyTheme(id: string, customColor = readStored('ui_theme_custom') ?? '#4cc2ff'): void {
	if (typeof document === 'undefined') return;
	const root = document.documentElement;
	if (id === 'custom') {
		const color = normalizeHex(customColor) ?? '#4cc2ff';
		root.style.setProperty('--accent', color);
		root.style.setProperty('--accent-hover', blendHex(color, 255, 0.22));
		root.style.setProperty('--accent-pressed', blendHex(color, 0, 0.22));
		root.style.setProperty('--accent-secondary', blendHex(color, 255, 0.38));
		root.style.setProperty('--accent-tertiary', blendHex(color, 255, 0.66));
		root.setAttribute('data-ui-theme', 'custom');
		return;
	}
	for (const property of THEME_ACCENT_VARS) root.style.removeProperty(property);
	if (id === 'default' || !THEME_PRESETS.some((preset) => preset.id === id)) {
		root.removeAttribute('data-ui-theme');
	} else {
		root.setAttribute('data-ui-theme', id);
	}
}

function normalizeBgFill(mode: string): BgFill {
	return BG_FILL_MODES.includes(mode as BgFill) ? (mode as BgFill) : 'cover';
}

function applyBodyClass(prefix: string, values: readonly string[], next: string): void {
	if (typeof document === 'undefined' || !document.body) return;
	for (const value of values) document.body.classList.remove(`${prefix}${value}`);
	if (values.includes(next)) document.body.classList.add(`${prefix}${next}`);
}

function applyBgColor(color: string): void {
	if (typeof document === 'undefined') return;
	document.documentElement.style.setProperty(
		'--page-bg-color',
		normalizeHex(color) ? color : BG_DEFAULT_COLOR,
	);
}

function applyBgOpacity(value: number): void {
	if (typeof document === 'undefined') return;
	const opacity = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
	document.documentElement.style.setProperty('--bg-image-opacity', ((100 - opacity) / 100).toFixed(3));
}

function applyBgMode(mode: string): void {
	applyBodyClass('bg-mode-', BG_FILL_MODES, normalizeBgFill(mode));
}

function applyMaterial(material: string): void {
	applyBodyClass('material-', MATERIALS, material);
}

function applyGridMaterial(material: string): void {
	applyBodyClass('grid-material-', MATERIALS, material);
}

function applyPanelAlpha(value: number): void {
	if (typeof document === 'undefined') return;
	const bgActive = document.body?.classList.contains('bg-active') ?? false;
	const opacity = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
	const alpha = bgActive ? 1 - (opacity / 100) * 0.7 : 1;
	document.documentElement.style.setProperty('--surface-bg-alpha', alpha.toFixed(3));
}

function readMedia(): MediaSelection | null {
	const image = readStored('bg_filename');
	if (image) return { name: image, kind: 'image', size: 0 };
	const video = readStored('bg_video_name');
	if (!video) return null;
	return { name: video, kind: 'video', size: Number.parseInt(readStored('bg_video_size') ?? '0', 10) || 0 };
}

function applyMediaClasses(media: MediaSelection | null): void {
	if (typeof document === 'undefined' || !document.body) return;
	document.body.classList.toggle('bg-video-active', media?.kind === 'video');
	document.body.classList.toggle('bg-active', media !== null);
	applyPanelAlpha(Number.parseInt(readStored('panel_opacity') ?? '50', 10));
}

/** Applies the persisted appearance before the dialog is opened, as the legacy boot path did. */
function initializeAppearance(): void {
	if (typeof document === 'undefined' || !document.body) return;
	applyTheme(readStored('ui_theme') ?? 'default');
	applyBgColor(readStored('bg_color') ?? BG_DEFAULT_COLOR);
	applyBgOpacity(Number.parseInt(readStored('bg_opacity') ?? '0', 10));
	applyBgMode(readStored('bg_mode') ?? 'cover');
	applyMaterial(readStored('bg_material') ?? 'frosted');
	applyGridMaterial(readStored('grid_material') ?? 'plain');
	applyPanelAlpha(Number.parseInt(readStored('panel_opacity') ?? '50', 10));
	applyMediaClasses(readMedia());
}

initializeAppearance();

/* Settings surface ------------------------------------------------------- */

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
					<GeneralTab active={tab === 'general'} onClose={onClose} />
					<EditorTab active={tab === 'editor'} />
					<DisplayTab active={tab === 'display'} />
					<PersonalTab active={tab === 'personal'} />
				</div>
			</div>
		</div>
	);
}

/* General ---------------------------------------------------------------- */

function GeneralTab({ active, onClose }: { active: boolean; onClose: () => void }) {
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

function EditorTab({ active }: { active: boolean }) {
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

/* Display ---------------------------------------------------------------- */

function DisplayTab({ active }: { active: boolean }) {
	const [subtab, setSubtab] = useState<'note' | 'segment' | 'keys'>('note');
	const display = noteDisplay.value;
	const octave = octaveLabels.value;
	const clicks = noteClicks.value;
	const blockNames = noteBlockNames.value;
	const flat = flatNotation.value;
	const canvas = useRef<HTMLCanvasElement>(null);
	const [volumeOpacity, setVolumeOpacity] = useStoredFlag('volume_opacity', true);
	const [timelinePos, setTimelinePos] = useStoredChoice('timeline_pos_segment', 'bottom', [
		'top',
		'bottom',
	]);
	const [segmentPreview, setSegmentPreview] = useState(() => {
		const saved =
			readStored('noteblock.segment_preview_mode') ?? readStored('segment_preview_mode') ?? '';
		return ['track', 'pitch', 'physical'].includes(saved) ? saved : 'physical';
	});
	const [spw, setSpw] = useState(readSpwSettings);

	useEffect(() => {
		drawNotePreview(canvas.current, display, octave, clicks, blockNames, flat, volumeOpacity);
	}, [display, octave, clicks, blockNames, flat, volumeOpacity, locale.value]);

	const setSegmentPreviewMode = (mode: string): void => {
		setSegmentPreview(mode);
		writeStored('noteblock.segment_preview_mode', mode);
		writeStored('segment_preview_mode', mode);
	};

	const setSpwSetting = (key: string, value: boolean): void => {
		const next = { ...spw, [key]: value };
		setSpw(next);
		writeStored('spw_settings_v1', JSON.stringify(next));
	};

	return (
		<div class={`settings-tab-panel${active ? ' active' : ''}`} id="settings-tab-display">
			<div class="settings-subtabs">
				<button
					class={`settings-subtab${subtab === 'note' ? ' active' : ''}`}
					data-display-subtab="note"
					type="button"
					onClick={() => setSubtab('note')}
				>
					{t('音符显示')}
				</button>
				<button
					class={`settings-subtab${subtab === 'segment' ? ' active' : ''}`}
					data-display-subtab="segment"
					type="button"
					onClick={() => setSubtab('segment')}
				>
					{t('片段模式')}
				</button>
				<button
					class={`settings-subtab${subtab === 'keys' ? ' active' : ''}`}
					data-display-subtab="keys"
					type="button"
					onClick={() => setSubtab('keys')}
				>
					{t('琴键')}
				</button>
			</div>

			<div
				class={`settings-subpanel${subtab === 'note' ? ' active' : ''}`}
				id="settings-subpanel-note"
			>
				<div class="settings-group">
					<div class="settings-group-title">{t('预览')}</div>
					<div class="settings-row">
						<canvas
							ref={canvas}
							id="note-display-preview"
							class="note-display-preview"
							width="520"
							height="132"
						/>
					</div>
				</div>

				<div class="settings-group">
					<div class="settings-group-title">{t('显示内容')}</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-volume-opacity"
								checked={volumeOpacity}
								onChange={(event) => setVolumeOpacity(event.currentTarget.checked)}
							/>{' '}
							{t('音符透明度跟随音量')}
						</label>
					</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-show-octave"
								checked={octave}
								onChange={(event) => setOctaveLabels(event.currentTarget.checked)}
							/>{' '}
							{t('显示八度序号')}
						</label>
					</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-show-note-clicks"
								checked={clicks}
								onChange={(event) => setNoteClicks(event.currentTarget.checked)}
							/>{' '}
							{t('显示音符序号')}
						</label>
					</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-show-note-block"
								checked={blockNames}
								onChange={(event) => setNoteBlockNames(event.currentTarget.checked)}
							/>{' '}
							{t('音符显示音色方块')}
						</label>
					</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-mark-out-of-range"
								checked={display.markOutOfRange}
								onChange={(event) => setNoteDisplay({ markOutOfRange: event.currentTarget.checked })}
							/>{' '}
							{t('标记超出音域的音符')}
						</label>
					</div>
				</div>

				<DisplayExpander title="音色图标">
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-icon-size">
							{t('大小')}
						</label>
						<select
							id="settings-note-icon-size"
							class="settings-control"
							value={display.iconSize}
							onChange={(event) =>
								setNoteDisplay({ iconSize: event.currentTarget.value as SizeStep })
							}
						>
							{SIZE_STEPS.map((size) => (
								<option key={size} value={size}>
									{t(sizeName(size))}
								</option>
							))}
						</select>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-icon-pos">
							{t('位置')}
						</label>
						<select
							id="settings-note-icon-pos"
							class="settings-control"
							value={display.iconPos}
							onChange={(event) =>
								setNoteDisplay({ iconPos: event.currentTarget.value as Corner })
							}
						>
							{CORNERS.map((corner) => (
								<option key={corner} value={corner}>
									{t(cornerName(corner))}
								</option>
							))}
						</select>
					</div>
				</DisplayExpander>

				<DisplayExpander title="音调文字">
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-pitch-size">
							{t('大小')}
						</label>
						<select
							id="settings-note-pitch-size"
							class="settings-control"
							value={display.pitchSize}
							onChange={(event) =>
								setNoteDisplay({ pitchSize: event.currentTarget.value as SizeStep })
							}
						>
							{SIZE_STEPS.map((size) => (
								<option key={size} value={size}>
									{t(sizeName(size))}
								</option>
							))}
						</select>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label">{t('颜色')}</label>
						<ColorButton
							id="settings-note-pitch-color"
							value={display.pitchColor}
							onChange={(color) => setNoteDisplay({ pitchColor: color })}
						/>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-pitch-pos">
							{t('位置')}
						</label>
						<select
							id="settings-note-pitch-pos"
							class="settings-control"
							value={display.pitchPos}
							onChange={(event) =>
								setNoteDisplay({ pitchPos: event.currentTarget.value as Corner })
							}
						>
							{CORNERS.map((corner) => (
								<option key={corner} value={corner}>
									{t(cornerName(corner))}
								</option>
							))}
						</select>
					</div>
				</DisplayExpander>

				<DisplayExpander title="方块名">
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-block-size">
							{t('大小')}
						</label>
						<select
							id="settings-note-block-size"
							class="settings-control"
							value={display.blockSize}
							onChange={(event) =>
								setNoteDisplay({ blockSize: event.currentTarget.value as SizeStep })
							}
						>
							{SIZE_STEPS.map((size) => (
								<option key={size} value={size}>
									{t(sizeName(size))}
								</option>
							))}
						</select>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label">{t('颜色')}</label>
						<ColorButton
							id="settings-note-block-color"
							value={display.blockColor}
							onChange={(color) => setNoteDisplay({ blockColor: color })}
						/>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-block-pos">
							{t('位置')}
						</label>
						<select
							id="settings-note-block-pos"
							class="settings-control"
							value={display.blockPos}
							onChange={(event) =>
								setNoteDisplay({ blockPos: event.currentTarget.value as Corner })
							}
						>
							{CORNERS.map((corner) => (
								<option key={corner} value={corner}>
									{t(cornerName(corner))}
								</option>
							))}
						</select>
					</div>
				</DisplayExpander>

				<DisplayExpander title="音符序号">
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-index-size">
							{t('大小')}
						</label>
						<select
							id="settings-note-index-size"
							class="settings-control"
							value={display.indexSize}
							onChange={(event) =>
								setNoteDisplay({ indexSize: event.currentTarget.value as SizeStep })
							}
						>
							{SIZE_STEPS.map((size) => (
								<option key={size} value={size}>
									{t(sizeName(size))}
								</option>
							))}
						</select>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label">{t('颜色')}</label>
						<ColorButton
							id="settings-note-index-color"
							value={display.indexColor}
							onChange={(color) => setNoteDisplay({ indexColor: color })}
						/>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-index-pos">
							{t('位置')}
						</label>
						<select
							id="settings-note-index-pos"
							class="settings-control"
							value={display.indexPos}
							onChange={(event) =>
								setNoteDisplay({ indexPos: event.currentTarget.value as Corner })
							}
						>
							{CORNERS.map((corner) => (
								<option key={corner} value={corner}>
									{t(cornerName(corner))}
								</option>
							))}
						</select>
					</div>
				</DisplayExpander>
			</div>

			<div
				class={`settings-subpanel${subtab === 'segment' ? ' active' : ''}`}
				id="settings-subpanel-segment"
			>
				<div class="settings-group">
					<div class="settings-group-title">{t('布局')}</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-timeline-pos-seg">
							{t('时间栏位置')}
						</label>
						<select
							id="settings-timeline-pos-seg"
							class="settings-control"
							value={timelinePos}
							onChange={(event) => setTimelinePos(event.currentTarget.value)}
						>
							<option value="top">{t('顶部')}</option>
							<option value="bottom">{t('底部')}</option>
						</select>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-segment-preview-mode">
							{t('片段音符预览')}
						</label>
						<select
							id="settings-segment-preview-mode"
							class="settings-control"
							value={segmentPreview}
							onChange={(event) => setSegmentPreviewMode(event.currentTarget.value)}
						>
							<option value="track">{t('根据轨道位置')}</option>
							<option value="pitch">{t('根据音调大小')}</option>
							<option value="physical">{t('根据物理音调')}</option>
						</select>
					</div>
				</div>

				<div class="settings-group">
					<div class="settings-group-title">{t('钢琴窗')}</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-spw-ruler"
								checked={spw.ruler !== false}
								onChange={(event) => setSpwSetting('ruler', event.currentTarget.checked)}
							/>{' '}
							{t('显示时间栏')}
						</label>
					</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-spw-minimap"
								checked={spw.minimap !== false}
								onChange={(event) => setSpwSetting('minimap', event.currentTarget.checked)}
							/>{' '}
							{t('显示进度条地图')}
						</label>
					</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-spw-velocity"
								checked={spw.velocity !== false}
								onChange={(event) => setSpwSetting('velocity', event.currentTarget.checked)}
							/>{' '}
							{t('显示力度控制器')}
						</label>
					</div>
				</div>
			</div>

			<div
				class={`settings-subpanel${subtab === 'keys' ? ' active' : ''}`}
				id="settings-subpanel-keys"
			>
				<div class="settings-group">
					<div class="settings-group-title">{t('琴键')}</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-use-flat-notation"
								checked={flat}
								onChange={(event) => setFlatNotation(event.currentTarget.checked)}
							/>{' '}
							{t('使用降调记号')}
						</label>
					</div>
					<div class="settings-row">
						<span class="settings-hint">{t('开启后琴键显示为 Db / Eb / Gb / Ab / Bb')}</span>
					</div>
				</div>
			</div>
		</div>
	);
}

function DisplayExpander({ title, children }: { title: string; children: ComponentChildren }) {
	return (
		<details class="settings-expander">
			<summary class="settings-expander-head">{t(title)}</summary>
			<div class="settings-expander-body">{children}</div>
		</details>
	);
}

function ColorButton({
	id,
	value,
	onChange,
}: {
	id: string;
	value: string;
	onChange: (value: string) => void;
}) {
	return (
		<label class="settings-color-btn" id={id} title={value}>
			<span class="settings-color-dot" style={`background:${value}`} />
			<span class="settings-color-hex">{value}</span>
			<input
				class="settings-color-native"
				type="color"
				value={value}
				aria-label={value}
				onInput={(event) => onChange(event.currentTarget.value)}
			/>
		</label>
	);
}

/* Personalization -------------------------------------------------------- */

function PersonalTab({ active }: { active: boolean }) {
	const [theme, setTheme] = useState(() => {
		const saved = readStored('ui_theme') ?? 'default';
		return saved === 'custom' || THEME_PRESETS.some((preset) => preset.id === saved)
			? saved
			: 'default';
	});
	const [customColor, setCustomColor] = useState(
		() => normalizeHex(readStored('ui_theme_custom') ?? '') ?? '#4cc2ff',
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
			<div class="settings-group">
				<div class="settings-group-title">{t('UI 配色')}</div>
				<div class="settings-row">
					<div class="settings-theme-grid" id="settings-theme-grid">
						{THEME_PRESETS.map((preset) => (
							<button
								key={preset.id}
								class={`settings-theme-card${theme === preset.id ? ' active' : ''}`}
								data-theme={preset.id}
								type="button"
								style={`--theme-color:${preset.color}`}
								title={t(preset.name)}
								onClick={() => chooseTheme(preset.id)}
							>
								<span class="theme-swatch" />
								<span class="theme-name">{t(preset.name)}</span>
							</button>
						))}
						<label
							class={`settings-theme-card settings-theme-custom${theme === 'custom' ? ' active' : ''}`}
							data-theme="custom"
							style={`--theme-color:${customColor}`}
							title={t('自定义主题色')}
						>
							<span class="theme-swatch" />
							<span class="theme-name">{t('自定义')}</span>
							<input
								class="settings-theme-native"
								type="color"
								value={customColor}
								aria-label={t('自定义主题色')}
								onInput={(event) => changeCustomColor(event.currentTarget.value)}
							/>
						</label>
					</div>
				</div>
				<div class="settings-row">
					<span class="settings-hint">{t('强调色应用于按钮、选中状态、焦点描边等界面元素')}</span>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('背景')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label">{`${t('背景图片')} / ${t('视频')}`}</label>
					<div class="settings-control settings-control-wide">
						<input
							ref={fileInput}
							type="file"
							id="settings-bg-media"
							accept="image/*,video/*"
							class="settings-file-input"
							onChange={pickMedia}
						/>
						<span id="settings-bg-media-filename" class="settings-file-name">
							{media ? `${t('已选择')}: ${media.name}` : ''}
						</span>
						<button
							class="settings-mini-btn"
							id="settings-bg-media-clear"
							type="button"
							onClick={clearMedia}
						>
							{t('清除')}
						</button>
					</div>
				</div>
				{media?.kind === 'video' ? (
					<div
						class="settings-row settings-bg-video-meta-row"
						id="settings-bg-video-meta-row"
					>
						<span class="settings-hint" id="settings-bg-video-meta">
							{`${t('视频')} ${(media.size / 1048576).toFixed(2)} MB · ${t('自动静音循环')} · ${t('仅保存在本机')}`}
						</span>
					</div>
				) : null}
				<div class="settings-row bg-fill-row">
					<label class="settings-label">{t('填充方式')}</label>
					<div
						class="bg-fill-grid"
						id="settings-bg-fill"
						role="radiogroup"
						aria-label={t('填充方式')}
					>
						{BG_FILL_CARDS.map((card) => (
							<button
								key={card.value}
								class={`bg-fill-card${bgMode === card.value ? ' active' : ''}`}
								data-fill={card.value}
								type="button"
								role="radio"
								aria-checked={bgMode === card.value}
								title={t(card.title)}
								onClick={() => changeBgMode(card.value)}
							>
								<span class={`bg-fill-preview fill-${card.value}`}>
									<i class={`fa-solid ${card.icon}`} />
								</span>
								<span class="bg-fill-name">{t(card.name)}</span>
							</button>
						))}
					</div>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label">{t('背景透明度')}</label>
					<div class="settings-control settings-control-wide settings-range-wrap">
						<input
							type="range"
							id="settings-bg-opacity"
							min="0"
							max="100"
							step="5"
							value={bgOpacity}
							onInput={(event) => changeBgOpacity(event.currentTarget.value)}
						/>
						<span id="settings-bg-opacity-value" class="settings-value">
							{bgOpacity}%
						</span>
					</div>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label">{t('背景底色')}</label>
					<div class="settings-control settings-control-wide">
						<input
							type="color"
							id="settings-bg-color"
							class="settings-color-input"
							value={bgColor}
							title={t('图片未铺满区域（适应/居中）或没有媒体时显示的颜色')}
							onInput={(event) => changeBgColor(event.currentTarget.value)}
						/>
						<button
							class="settings-mini-btn"
							id="settings-bg-color-reset"
							type="button"
							onClick={resetBgColor}
						>
							{t('默认')}
						</button>
					</div>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('面板与材质')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label">{t('表面材质')}</label>
					<select
						id="settings-bg-material"
						class="settings-control"
						value={bgMaterial}
						onChange={(event) => changeBgMaterial(event.currentTarget.value)}
					>
						<option value="plain">{t('普通半透明')}</option>
						<option value="frosted">{t('毛玻璃')}</option>
						<option value="acrylic">{t('亚克力')}</option>
					</select>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label">{t('面板透明度')}</label>
					<div class="settings-control settings-control-wide settings-range-wrap">
						<input
							type="range"
							id="settings-panel-opacity"
							min="0"
							max="100"
							step="5"
							value={panelOpacity}
							onInput={(event) => changePanelOpacity(event.currentTarget.value)}
						/>
						<span id="settings-panel-opacity-value" class="settings-value">
							{panelOpacity}%
						</span>
					</div>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label">{t('音轨栏透明度')}</label>
					<div class="settings-control settings-control-wide settings-range-wrap">
						<input
							type="range"
							id="settings-track-panel-opacity"
							min="0"
							max="100"
							step="5"
							value={trackPanelOpacity}
							onInput={(event) => setTrackPanelOpacity(event.currentTarget.value)}
						/>
						<span id="settings-track-panel-opacity-value" class="settings-value">
							{trackPanelOpacity}%
						</span>
					</div>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('网格')}</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label">{t('网格材质')}</label>
					<select
						id="settings-grid-material"
						class="settings-control"
						value={gridMaterial}
						onChange={(event) => changeGridMaterial(event.currentTarget.value)}
					>
						<option value="plain">{t('普通半透明')}</option>
						<option value="frosted">{t('毛玻璃')}</option>
						<option value="acrylic">{t('亚克力')}</option>
					</select>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label">{t('网格透明度')}</label>
					<div class="settings-control settings-control-wide settings-range-wrap">
						<input
							type="range"
							id="settings-grid-opacity"
							min="0"
							max="1"
							step="0.05"
							value={gridOpacity.value}
							onInput={(event) => setGridOpacity(Number.parseFloat(event.currentTarget.value))}
						/>
						<span id="settings-grid-opacity-value" class="settings-value">
							{Math.round(gridOpacity.value * 100)}%
						</span>
					</div>
				</div>
			</div>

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

/* Helpers ---------------------------------------------------------------- */

function sizeName(size: SizeStep): string {
	return size === 'large' ? '大' : size === 'medium' ? '中' : '小';
}

function cornerName(corner: Corner): string {
	return corner === 'top-left'
		? '左上角'
		: corner === 'top-right'
			? '右上角'
			: corner === 'bottom-left'
				? '左下角'
				: '右下角';
}

function readSpwSettings(): Record<string, boolean> {
	const fallback: Record<string, boolean> = { ruler: true, minimap: true, velocity: true };
	try {
		const raw = localStorage.getItem('spw_settings_v1');
		if (!raw) return fallback;
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object') return fallback;
		return { ...fallback, ...(parsed as Record<string, boolean>) };
	} catch {
		return fallback;
	}
}

/* Preview ---------------------------------------------------------------- */

const PREVIEW_INSTRUMENTS = [0, 1, 7] as const;
const PREVIEW_KEYS = [45, 60, 75] as const;
const PREVIEW_VELOCITIES = [100, 76, 48] as const;
const PREVIEW_ICONS: Record<number, string> = {
	0: inst0Icon,
	1: inst1Icon,
	7: inst7Icon,
};
const PREVIEW_BLOCK_NAMES = [
	'泥土',
	'橡木木板',
	'石头',
	'沙子',
	'玻璃',
	'羊毛',
	'黏土',
	'金块',
	'浮冰',
	'骨头块',
	'铁块',
	'灵魂沙',
	'南瓜',
	'绿宝石块',
	'干草块',
	'萤石',
	'铜块',
	'斑驳铜块',
	'风化铜块',
	'氧化铜块',
] as const;
const PREVIEW_ICONS_CACHE = new Map<number, HTMLImageElement>();
const MINECRAFT_PITCH_MIN = 33;
const MINECRAFT_PITCH_MAX = 57;

function drawNotePreview(
	canvas: HTMLCanvasElement | null,
	config: NoteDisplayConfig,
	octave: boolean,
	clicks: boolean,
	blockNames: boolean,
	flat: boolean,
	volumeOpacity: boolean,
): void {
	if (!canvas) return;
	const context = canvas.getContext('2d');
	if (!context) return;
	const width = canvas.width;
	const height = canvas.height;
	context.clearRect(0, 0, width, height);
	context.fillStyle = 'rgba(255, 255, 255, 0.03)';
	context.fillRect(0, 0, width, height);

	const block = 76;
	const gap = 14;
	const total = block * 3 + gap * 2;
	const startX = Math.max(8, (width - total) / 2);
	const startY = (height - block) / 2;

	PREVIEW_INSTRUMENTS.forEach((instrument, index) => {
		const key = PREVIEW_KEYS[index]!;
		const velocity = PREVIEW_VELOCITIES[index]!;
		const x = startX + index * (block + gap);
		const top = startY + 6;
		const color = instrumentColor(instrument);

		context.save();
		if (volumeOpacity) context.globalAlpha = 0.45 + (velocity / 100) * 0.55;
		context.fillStyle = color;
		roundRect(context, x, top, block, block, 7);
		context.fill();
		context.restore();

		context.save();
		context.strokeStyle = 'rgba(0, 0, 0, 0.5)';
		context.lineWidth = 1;
		roundRect(context, x + 1, top + 1, block - 2, block - 2, 6);
		context.stroke();
		context.restore();

		const outOfRange =
			config.markOutOfRange && (key < MINECRAFT_PITCH_MIN || key > MINECRAFT_PITCH_MAX);
		const pitch = pitchLabel(key, octave, flat);
		drawText(
			context,
			pitch,
			cornerAnchor(config.pitchPos, x, top, block, block, 2),
			outOfRange ? '#ff5555' : config.pitchColor,
			config.pitchSize,
			true,
		);

		if (blockNames) {
			const name = PREVIEW_BLOCK_NAMES[instrument] ?? '';
			drawText(
				context,
				t(name),
				cornerAnchor(config.blockPos, x, top, block, block, 2),
				config.blockColor,
				config.blockSize,
			);
		}
		if (clicks) {
			drawText(
				context,
				String(noteBlockClicks(key)),
				cornerAnchor(config.indexPos, x, top, block, block, 2),
				config.indexColor,
				config.indexSize,
			);
		}

		const icon = cornerAnchor(config.iconPos, x, top, block, block, 2);
		const iconSize = iconEdge(config.iconSize, block);
		const left = icon.x - (icon.align === 'right' ? iconSize : 0);
		const topEdge = icon.y - (icon.baseline === 'bottom' ? iconSize : 0);
		const image = previewIcon(instrument, () =>
			drawNotePreview(canvas, config, octave, clicks, blockNames, flat, volumeOpacity),
		);
		if (image) {
			context.save();
			context.imageSmoothingEnabled = false;
			context.drawImage(image, left, topEdge, iconSize, iconSize);
			context.restore();
		} else {
			context.save();
			context.fillStyle = color;
			context.fillRect(left, topEdge, iconSize, iconSize);
			context.restore();
		}
	});
}

interface TextAnchor {
	x: number;
	y: number;
	align: CanvasTextAlign;
	baseline: CanvasTextBaseline;
}

function cornerAnchor(
	corner: Corner,
	x: number,
	y: number,
	width: number,
	height: number,
	padding: number,
): TextAnchor {
	const right = corner === 'top-right' || corner === 'bottom-right';
	const bottom = corner === 'bottom-left' || corner === 'bottom-right';
	return {
		x: right ? x + width - padding : x + padding,
		y: bottom ? y + height - padding : y + padding,
		align: right ? 'right' : 'left',
		baseline: bottom ? 'bottom' : 'top',
	};
}

function drawText(
	context: CanvasRenderingContext2D,
	text: string,
	anchor: TextAnchor,
	color: string,
	size: SizeStep,
	bold = false,
): void {
	context.save();
	context.fillStyle = color;
	context.font = `${bold ? 'bold ' : ''}${textEdge(size)}px "Segoe UI", "Microsoft YaHei UI", sans-serif`;
	context.textAlign = anchor.align;
	context.textBaseline = anchor.baseline;
	context.fillText(text, anchor.x, anchor.y);
	context.restore();
}

function previewIcon(instrument: number, onLoad: () => void): HTMLImageElement | null {
	const source = PREVIEW_ICONS[instrument];
	if (!source) return null;
	let image = PREVIEW_ICONS_CACHE.get(instrument);
	if (!image) {
		image = new Image();
		image.src = source;
		PREVIEW_ICONS_CACHE.set(instrument, image);
	}
	if (image.complete && image.naturalWidth > 0) return image;
	image.onload = () => onLoad();
	return null;
}

function noteBlockClicks(key: number): number {
	return (((key - MINECRAFT_PITCH_MIN) % 24) + 24) % 24;
}

function textEdge(size: SizeStep): number {
	return size === 'large' ? 22 : size === 'medium' ? 16 : 12;
}

function iconEdge(size: SizeStep, block: number): number {
	const factor = size === 'large' ? 0.5 : size === 'medium' ? 0.38 : 0.28;
	const max = size === 'large' ? 24 : size === 'medium' ? 18 : 12;
	return Math.max(5, Math.min(Math.round(block * factor), max));
}

function roundRect(
	context: CanvasRenderingContext2D,
	x: number,
	y: number,
	width: number,
	height: number,
	radius: number,
): void {
	context.beginPath();
	context.moveTo(x + radius, y);
	context.arcTo(x + width, y, x + width, y + height, radius);
	context.arcTo(x + width, y + height, x, y + height, radius);
	context.arcTo(x, y + height, x, y, radius);
	context.arcTo(x, y, x + width, y, radius);
	context.closePath();
}

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** Preview-only pitch spelling; the editor's label owner stays the roll configuration. */
function pitchLabel(key: number, octave: boolean, flat: boolean): string {
	const index = (((key + 9) % 12) + 12) % 12;
	const name = (flat ? FLAT_NAMES : SHARP_NAMES)[index] ?? 'C';
	return octave ? `${name}${Math.floor((key + 21) / 12) - 1}` : name;
}
