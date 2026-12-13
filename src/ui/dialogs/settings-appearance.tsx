/**
 * Persisted view preferences, their DOM effects, and the personalization rows that edit them.
 *
 * A preference is read from the same `localStorage` key the legacy editor used and written straight
 * back, so the personalization tab keeps no copy outside its own rows. The appearance writers set
 * the CSS variables and body classes the ported base stylesheet reads; the rows below only receive
 * values and callbacks, so the tab still owns every handler and every piece of state.
 *
 * `initializeAppearance` replays the persisted state before the dialog is mounted. The rows are
 * presentational: closing the dialog never changes what they show, because every change was
 * already applied and stored.
 */

import { useState } from 'preact/hooks';
import { t } from '@/app/i18n';

export const BG_DEFAULT_COLOR = '#303030';
export const BG_FILL_MODES = ['cover', 'contain', 'stretch', 'tile', 'center'] as const;
export type BgFill = (typeof BG_FILL_MODES)[number];

export const THEME_PRESETS: readonly { id: string; name: string; color: string }[] = [
	{ id: 'default', name: '云青', color: '#6fa9e6' },
	{ id: 'teal', name: '薄荷', color: '#6fa9e6' },
	{ id: 'violet', name: '紫罗兰', color: '#9c73e6' },
	{ id: 'sunset', name: '落日', color: '#ffaf23' },
	{ id: 'rose', name: '玫瑰', color: '#f04040' },
	{ id: 'forest', name: '森绿', color: '#4da84d' },
	{ id: 'mono', name: '石墨', color: '#aaaaaa' },
];

const THEME_ACCENT_VARS = [
	'--accent',
	'--accent-hover',
	'--accent-pressed',
	'--accent-secondary',
	'--accent-tertiary',
];

export const MATERIALS = ['plain', 'frosted', 'acrylic'] as const;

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

export interface MediaSelection {
	name: string;
	kind: 'image' | 'video';
	size: number;
}

/* Storage ---------------------------------------------------------------- */

export function readStored(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

export function writeStored(key: string, value: string): void {
	try {
		localStorage.setItem(key, value);
	} catch {
		// Private mode: the setting stays in memory only.
	}
}

export function removeStored(key: string): void {
	try {
		localStorage.removeItem(key);
	} catch {
		// Nothing to remove when storage is unavailable.
	}
}

export function useStored(key: string, fallback: string): [string, (value: string) => void] {
	const [value, setValue] = useState(() => readStored(key) ?? fallback);
	const set = (next: string): void => {
		setValue(next);
		writeStored(key, next);
	};
	return [value, set];
}

export function useStoredFlag(key: string, fallback: boolean): [boolean, (value: boolean) => void] {
	const [value, setValue] = useState(
		() => (readStored(key) ?? (fallback ? '1' : '0')) === '1',
	);
	const set = (next: boolean): void => {
		setValue(next);
		writeStored(key, next ? '1' : '0');
	};
	return [value, set];
}

export function useStoredChoice(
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

export function normalizeHex(hex: string): string | null {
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

export function applyTheme(id: string, customColor = readStored('ui_theme_custom') ?? '#6fa9e6'): void {
	if (typeof document === 'undefined') return;
	const root = document.documentElement;
	if (id === 'custom') {
		const color = normalizeHex(customColor) ?? '#6fa9e6';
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

export function applyBgColor(color: string): void {
	if (typeof document === 'undefined') return;
	document.documentElement.style.setProperty(
		'--page-bg-color',
		normalizeHex(color) ? color : BG_DEFAULT_COLOR,
	);
}

export function applyBgOpacity(value: number): void {
	if (typeof document === 'undefined') return;
	const opacity = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
	document.documentElement.style.setProperty('--bg-image-opacity', ((100 - opacity) / 100).toFixed(3));
}

export function applyBgMode(mode: string): void {
	applyBodyClass('bg-mode-', BG_FILL_MODES, normalizeBgFill(mode));
}

export function applyMaterial(material: string): void {
	applyBodyClass('material-', MATERIALS, material);
}

export function applyGridMaterial(material: string): void {
	applyBodyClass('grid-material-', MATERIALS, material);
}

export function applyPanelAlpha(value: number): void {
	if (typeof document === 'undefined') return;
	const bgActive = document.body?.classList.contains('bg-active') ?? false;
	const opacity = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
	const alpha = bgActive ? 1 - (opacity / 100) * 0.7 : 1;
	document.documentElement.style.setProperty('--surface-bg-alpha', alpha.toFixed(3));
}

export function readMedia(): MediaSelection | null {
	const image = readStored('bg_filename');
	if (image) return { name: image, kind: 'image', size: 0 };
	const video = readStored('bg_video_name');
	if (!video) return null;
	return { name: video, kind: 'video', size: Number.parseInt(readStored('bg_video_size') ?? '0', 10) || 0 };
}

export function applyMediaClasses(media: MediaSelection | null): void {
	if (typeof document === 'undefined' || !document.body) return;
	document.body.classList.toggle('bg-video-active', media?.kind === 'video');
	document.body.classList.toggle('bg-active', media !== null);
	applyPanelAlpha(Number.parseInt(readStored('panel_opacity') ?? '50', 10));
}

/** Applies the persisted appearance before the dialog is opened, as the legacy boot path did. */
export function initializeAppearance(): void {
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

/* Personalization rows --------------------------------------------------- */

interface ThemeRowsProps {
	theme: string;
	customColor: string;
	onChooseTheme: (id: string) => void;
	onCustomColor: (color: string) => void;
}

export function SettingsThemeRows({ theme, customColor, onChooseTheme, onCustomColor }: ThemeRowsProps) {
	return (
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
							onClick={() => onChooseTheme(preset.id)}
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
							onInput={(event) => onCustomColor(event.currentTarget.value)}
						/>
					</label>
				</div>
			</div>
			<div class="settings-row">
				<span class="settings-hint">{t('强调色应用于按钮、选中状态、焦点描边等界面元素')}</span>
			</div>
		</div>
	);
}

interface BackgroundRowsProps {
	media: MediaSelection | null;
	fileInput: { current: HTMLInputElement | null };
	bgColor: string;
	bgOpacity: string;
	bgMode: string;
	onPickMedia: (event: Event) => void;
	onClearMedia: () => void;
	onChangeBgColor: (color: string) => void;
	onResetBgColor: () => void;
	onChangeBgOpacity: (value: string) => void;
	onChangeBgMode: (mode: string) => void;
}

export function SettingsBackgroundRows({
	media,
	fileInput,
	bgColor,
	bgOpacity,
	bgMode,
	onPickMedia,
	onClearMedia,
	onChangeBgColor,
	onResetBgColor,
	onChangeBgOpacity,
	onChangeBgMode,
}: BackgroundRowsProps) {
	return (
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
						onChange={onPickMedia}
					/>
					<span id="settings-bg-media-filename" class="settings-file-name">
						{media ? `${t('已选择')}: ${media.name}` : ''}
					</span>
					<button
						class="settings-mini-btn"
						id="settings-bg-media-clear"
						type="button"
						onClick={onClearMedia}
					>
						{t('清除')}
					</button>
				</div>
			</div>
			{media?.kind === 'video' ? (
				<div class="settings-row settings-bg-video-meta-row" id="settings-bg-video-meta-row">
					<span class="settings-hint" id="settings-bg-video-meta">
						{`${t('视频')} ${(media.size / 1048576).toFixed(2)} MB · ${t('自动静音循环')} · ${t('仅保存在本机')}`}
					</span>
				</div>
			) : null}
			<div class="settings-row bg-fill-row">
				<label class="settings-label">{t('填充方式')}</label>
				<div class="bg-fill-grid" id="settings-bg-fill" role="radiogroup" aria-label={t('填充方式')}>
					{BG_FILL_CARDS.map((card) => (
						<button
							key={card.value}
							class={`bg-fill-card${bgMode === card.value ? ' active' : ''}`}
							data-fill={card.value}
							type="button"
							role="radio"
							aria-checked={bgMode === card.value}
							title={t(card.title)}
							onClick={() => onChangeBgMode(card.value)}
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
						onInput={(event) => onChangeBgOpacity(event.currentTarget.value)}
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
						onInput={(event) => onChangeBgColor(event.currentTarget.value)}
					/>
					<button
						class="settings-mini-btn"
						id="settings-bg-color-reset"
						type="button"
						onClick={onResetBgColor}
					>
						{t('默认')}
					</button>
				</div>
			</div>
		</div>
	);
}

interface SurfaceRowsProps {
	bgMaterial: string;
	panelOpacity: string;
	trackPanelOpacity: string;
	onChangeBgMaterial: (material: string) => void;
	onChangePanelOpacity: (value: string) => void;
	onChangeTrackPanelOpacity: (value: string) => void;
}

export function SettingsSurfaceRows({
	bgMaterial,
	panelOpacity,
	trackPanelOpacity,
	onChangeBgMaterial,
	onChangePanelOpacity,
	onChangeTrackPanelOpacity,
}: SurfaceRowsProps) {
	return (
		<div class="settings-group">
			<div class="settings-group-title">{t('面板与材质')}</div>
			<div class="settings-row settings-inline-row">
				<label class="settings-label">{t('表面材质')}</label>
				<select
					id="settings-bg-material"
					class="settings-control"
					value={bgMaterial}
					onChange={(event) => onChangeBgMaterial(event.currentTarget.value)}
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
						onInput={(event) => onChangePanelOpacity(event.currentTarget.value)}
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
						onInput={(event) => onChangeTrackPanelOpacity(event.currentTarget.value)}
					/>
					<span id="settings-track-panel-opacity-value" class="settings-value">
						{trackPanelOpacity}%
					</span>
				</div>
			</div>
		</div>
	);
}

interface GridRowsProps {
	gridMaterial: string;
	gridOpacity: number;
	onChangeGridMaterial: (material: string) => void;
	onChangeGridOpacity: (value: number) => void;
}

export function SettingsGridRows({
	gridMaterial,
	gridOpacity,
	onChangeGridMaterial,
	onChangeGridOpacity,
}: GridRowsProps) {
	return (
		<div class="settings-group">
			<div class="settings-group-title">{t('网格')}</div>
			<div class="settings-row settings-inline-row">
				<label class="settings-label">{t('网格材质')}</label>
				<select
					id="settings-grid-material"
					class="settings-control"
					value={gridMaterial}
					onChange={(event) => onChangeGridMaterial(event.currentTarget.value)}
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
						value={gridOpacity}
						onInput={(event) => onChangeGridOpacity(Number.parseFloat(event.currentTarget.value))}
					/>
					<span id="settings-grid-opacity-value" class="settings-value">
						{Math.round(gridOpacity * 100)}%
					</span>
				</div>
			</div>
		</div>
	);
}
