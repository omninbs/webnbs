/**
 * Piano-window commands: open and close the full-area keyboard view.
 *
 * The surface shares the session's NBS view state: Global view previews every exposed track read-only
 * while a track view edits that track alone. Opening from the rail flips `page`; closing returns to
 * whichever view the piano window was opened from, so the back arrow behaves like the legacy editor's.
 *
 * `main.tsx` must call `registerPianoWindowCommands()` once at boot, beside the other command
 * registration calls, so `view.pianoWindow` and `view.closePianoWindow` are reachable from menus.
 */

import { effect } from '@preact/signals';
import { page, setPage, type PageId } from '../store/page';
import { defineCommands } from './index';

/** The last non-piano page, so leaving the view returns where the user came from. */
let lastSurface: Exclude<PageId, 'piano'> = 'nbs';
effect(() => {
	if (page.value !== 'piano') lastSurface = page.value;
});

/** Opens the view on the whole song. */
export function openPianoWindow(): void {
	setPage('piano');
}

/** Closes the view and returns to the surface it was opened from. */
export function closePianoWindow(): void {
	setPage(lastSurface);
}

export function registerPianoWindowCommands(): void {
	defineCommands([
		{
			id: 'view.pianoWindow',
			labelKey: 'view.pianoWindow',
			run: () => openPianoWindow(),
		},
		{
			id: 'view.closePianoWindow',
			labelKey: 'view.closePianoWindow',
			run: closePianoWindow,
			enabled: () => page.value === 'piano',
		},
	]);
}
