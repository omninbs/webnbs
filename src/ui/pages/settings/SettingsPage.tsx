/**
 * The settings page: the popup's four groups as a page of its own.
 *
 * The directory on the left selects the group and the right column scrolls its rows, so a setting
 * is one click away instead of one modal away. The page is a plain surface: no backdrop, no
 * overlay and no Escape handling, because the shell owns navigation and nothing here covers the
 * editor.
 *
 * The rows come from `SettingsBody`, the same component the popup mounts, so a value reads and
 * writes identically in both places. Reset writes the preference defaults through the store that
 * owns them, which makes it visible to every surface at once and survives a reload.
 */

import { useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import { updatePreferences } from '@/app/store/ui';
import { Button } from '@/ui/primitives';
import { SETTINGS_TABS, SettingsBody, type SettingsTabId } from '@/ui/dialogs/settings-body';
import { DEFAULTS } from '@/ui/dialogs/PreferencesDialog';
import './settings-page.css';

export function SettingsPage() {
	const [tab, setTab] = useState<SettingsTabId>('general');
	const title =
		SETTINGS_TABS.find((entry) => entry.id === tab)?.label ?? 'settings.tab.general';

	return (
		<div class="page settings-page" data-page="settings">
			<nav class="settings-page-nav" aria-label={t('common.settings')}>
				{SETTINGS_TABS.map((entry) => (
					<button
						key={entry.id}
						class={`settings-page-nav-btn${tab === entry.id ? ' active' : ''}`}
						type="button"
						aria-current={tab === entry.id ? 'page' : undefined}
						onClick={() => setTab(entry.id)}
					>
						<i class={`fa-solid ${entry.icon}`} aria-hidden="true" />
						<span>{t(entry.label)}</span>
					</button>
				))}
			</nav>
			<div class="settings-page-main">
				<div class="settings-page-head">
					<h4 class="settings-page-title">{t(title)}</h4>
					<Button variant="ghost" onClick={() => updatePreferences(DEFAULTS)}>
						{t('dialog.restoreDefaults')}
					</Button>
				</div>
				<SettingsBody tab={tab} />
			</div>
		</div>
	);
}
