/**
 * The settings editor: a category directory beside the active group's rows.
 *
 * The directory selects one of the four groups and the right side mounts the same `SettingsBody`
 * the preferences dialog uses, so a value reads and writes identically everywhere. Reset writes
 * the defaults through the preference store that owns them.
 */

import { useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import { updatePreferences } from '@/app/store/ui';
import { Button, Icon } from '@/ui/primitives';
import { SETTINGS_TABS, SettingsBody, type SettingsTabId } from '@/ui/dialogs/settings-body';
import { DEFAULTS } from '@/ui/dialogs/PreferencesDialog';
import './settings-page.css';

export function SettingsPage() {
	const [tab, setTab] = useState<SettingsTabId>('general');
	const current = SETTINGS_TABS.find((entry) => entry.id === tab) ?? SETTINGS_TABS[0];

	return (
		<div class="page page-settings settings-page" data-page="settings">
			<header class="editor-header">
				<Icon name="Settings" class="editor-header-icon" />
				<h2 class="editor-header-title">{t('common.settings')}</h2>
				<span class="editor-header-sub">{t(current.label)}</span>
				<div class="editor-header-actions">
					<Button variant="ghost" size="sm" onClick={() => updatePreferences(DEFAULTS)}>
						{t('dialog.restoreDefaults')}
					</Button>
				</div>
			</header>
			<div class="settings-page-layout">
				<nav class="settings-page-nav" aria-label={t('common.settings')}>
					{SETTINGS_TABS.map((entry) => (
						<button
							key={entry.id}
							class={`settings-page-nav-btn${tab === entry.id ? ' active' : ''}`}
							type="button"
							aria-current={tab === entry.id ? 'page' : undefined}
							onClick={() => setTab(entry.id)}
						>
							<Icon name={entry.icon} />
							<span>{t(entry.label)}</span>
						</button>
					))}
				</nav>
				<main class="settings-page-main">
					<SettingsBody tab={tab} />
				</main>
			</div>
		</div>
	);
}
