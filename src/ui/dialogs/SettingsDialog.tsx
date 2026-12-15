/**
 * The settings popup: the shared settings body inside the standard dialog frame.
 *
 * The shell owns only the tab strip; the rows and the values they edit come from `SettingsBody`,
 * which the settings page renders as well. Closing never discards a change, because every row
 * writes the store that owns its value.
 */

import { useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import { Dialog } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';
import { SETTINGS_TABS, SettingsBody, type SettingsTabId } from './settings-body';

export function SettingsDialog({ onClose }: DialogViewProps) {
	const [tab, setTab] = useState<SettingsTabId>('general');

	return (
		<Dialog
			id="settings-popup"
			closeId="settings-close-btn"
			title={t('common.settings')}
			icon="Settings"
			width={720}
			onClose={onClose}
			closeLabel={t('common.close')}
		>
			<div class="settings-tabs">
				{SETTINGS_TABS.map((entry) => (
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
			<SettingsBody tab={tab} onClose={onClose} />
		</Dialog>
	);
}
