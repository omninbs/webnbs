/**
 * The settings popup: the legacy popup frame around the shared settings body.
 *
 * The shell owns only the frame, the header, the tab strip and the keyboard contract (Escape
 * closes, focus returns to what it covered); the rows and the values they edit come from
 * `SettingsBody`, which the settings page renders as well. The markup and the stylesheet classes
 * are the legacy ones, so the popup keeps the exact metrics and labels its users learned.
 *
 * The dialog is opened by the host as `settings` or `preferences` and holds no state of its own
 * beyond the visible tab; closing it never discards a change, because every row writes the store
 * that owns its value.
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import { Icon } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';
import { SETTINGS_TABS, SettingsBody, type SettingsTabId } from './settings-body';

export function SettingsDialog({ onClose }: DialogViewProps) {
	const frame = useRef<HTMLDivElement>(null);
	const [tab, setTab] = useState<SettingsTabId>('general');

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
			aria-label={t('common.settings')}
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
					<Icon name="Settings" />
					<h4>{t('common.settings')}</h4>
					<button
						class="settings-close-btn"
						id="settings-close-btn"
						type="button"
						aria-label={t('common.close')}
						onClick={(event) => {
							event.stopPropagation();
							onClose();
						}}
					>
						×
					</button>
				</div>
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
			</div>
		</div>
	);
}
