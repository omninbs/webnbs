/**
 * Page commands: the keyboard and menu doors to each page of the shell.
 *
 * The rail is the visible navigation, so these commands exist for shortcuts and for anything that
 * has to jump to a page without pressing it. A command only names a page; the page store owns which
 * one is showing, and every surface reads that same value.
 *
 * `main.tsx` registers this module once at boot, beside the other command registrations.
 */

import { setPage } from '../store/page';
import { defineCommands } from './index';

export function registerPageCommands(): void {
	defineCommands([
		{ id: 'view.page.library', labelKey: 'page.library', run: () => setPage('library'), hint: { icon: 'Folder' } },
		{ id: 'view.page.nbs', labelKey: 'rail.nbs', run: () => setPage('nbs'), hint: { icon: 'Table2' } },
		{ id: 'view.page.piano', labelKey: 'page.pianoView', run: () => setPage('piano'), hint: { icon: 'Keyboard' } },
		{ id: 'view.page.settings', labelKey: 'page.settingsPage', run: () => setPage('settings'), hint: { icon: 'Settings' } },
	]);
}
