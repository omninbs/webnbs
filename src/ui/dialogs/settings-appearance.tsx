/**
 * The accent palette: the presets the appearance tab offers and the writers that apply one.
 *
 * The accent is the only colour the user chooses; every surface is opaque, so a preference here
 * changes a highlight and nothing else. The choice is stored under the key the legacy editor used,
 * and `initializeAppearance` replays it before the settings surface mounts.
 */

import { t, type TextKey } from '@/app/i18n';

const THEME_PRESETS: readonly { id: string; name: TextKey; color: string }[] = [
	{ id: 'default', name: 'theme.ocean', color: '#6fa9e6' },
	{ id: 'teal', name: 'theme.mint', color: '#6fa9e6' },
	{ id: 'violet', name: 'theme.violet', color: '#9c73e6' },
	{ id: 'sunset', name: 'theme.sunset', color: '#ffaf23' },
	{ id: 'rose', name: 'theme.rose', color: '#f04040' },
	{ id: 'forest', name: 'theme.forest', color: '#4da84d' },
	{ id: 'mono', name: 'theme.graphite', color: '#aaaaaa' },
];

const THEME_ACCENT_VARS = [
	'--accent',
	'--accent-hover',
	'--accent-pressed',
	'--accent-secondary',
	'--accent-tertiary',
];

/** The presets, in the order the row draws them; the custom swatch follows the list. */
export const ACCENT_PRESETS = THEME_PRESETS;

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

/** Applies the persisted accent before the settings surface is opened. */
export function initializeAppearance(): void {
	if (typeof document === 'undefined') return;
	applyTheme(readStored('ui_theme') ?? 'default');
}

/* Accent row ------------------------------------------------------------- */

interface ThemeRowsProps {
	theme: string;
	customColor: string;
	onChooseTheme: (id: string) => void;
	onCustomColor: (color: string) => void;
}

export function SettingsThemeRows({ theme, customColor, onChooseTheme, onCustomColor }: ThemeRowsProps) {
	return (
		<div class="settings-group">
			<div class="settings-group-title">{t('settings.uiColors')}</div>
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
						title={t('settings.customAccent')}
					>
						<span class="theme-swatch" />
						<span class="theme-name">{t('settings.custom')}</span>
						<input
							class="settings-theme-native"
							type="color"
							value={customColor}
							aria-label={t('settings.customAccent')}
							onInput={(event) => onCustomColor(event.currentTarget.value)}
						/>
					</label>
				</div>
			</div>
			<div class="settings-row">
				<span class="settings-hint">{t('dialog.accentHint')}</span>
			</div>
		</div>
	);
}
