/**
 * Commands that open the application's own surfaces: preferences and the two help dialogs.
 *
 * The module is registered by the shell entry rather than by `actions.ts`, so the action set stays
 * about the document while these commands only name a dialog kind.
 *
 * Each command opens one dialog and leaves the content to the dialog host.
 */

import { openDialog } from '../store/ui';
import { setPage } from '../store/page';
import { defineCommands } from './index';

export function registerPreferencesCommands(): void {
	defineCommands([
		{
			id: 'app.preferences',
			labelKey: 'menu.app.preferences',
			run: () => setPage('settings'),
			hint: { icon: 'Settings' },
		},
		{
			id: 'help.about',
			labelKey: 'menu.help.about',
			run: () => void openDialog('about'),
			hint: { icon: 'Info' },
		},
		{
			id: 'help.shortcuts',
			labelKey: 'menu.help.shortcuts',
			run: () => void openDialog('shortcuts'),
			hint: { icon: 'Keyboard' },
		},
	]);
}
