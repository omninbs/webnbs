/**
 * Which page the shell shows.
 *
 * Four pages share one window: the library (files and song metadata), the NBS grid, the piano
 * window and the settings list. The page is a view preference: it never enters the song or the
 * undo history, and every page keeps its own camera, so switching never moves another one.
 *
 * Reads are reactive and writes go through `setPage`; the piano window's commands use the same
 * call, so a clip can open that page and a close returns to the page it was opened from.
 */

import { signal } from '@preact/signals';
import type { IconName } from '@/app/icons';
import type { TextKey } from '@/app/i18n';

export type PageId = 'library' | 'nbs' | 'piano' | 'settings';

/** One rail entry: the page it selects and how it is drawn. */
export interface PageEntry {
	id: PageId;
	label: TextKey;
	icon: IconName;
	/** The entry sits at the bottom of the rail instead of the top. */
	footer?: boolean;
}

/** Rail order, top to bottom, with the settings page pinned to the bottom. */
export const PAGES: readonly PageEntry[] = [
	{ id: 'library', label: 'rail.library', icon: 'Folder' },
	{ id: 'nbs', label: 'rail.nbs', icon: 'Table2' },
	{ id: 'piano', label: 'rail.piano', icon: 'Keyboard' },
	{ id: 'settings', label: 'common.settings', icon: 'Settings', footer: true },
];

export const page = signal<PageId>('library');

export function setPage(next: PageId): void {
	page.value = next;
}
