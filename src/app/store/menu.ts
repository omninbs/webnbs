/**
 * The right-click menu the canvas asks the shell to show.
 *
 * The surface knows where a press landed and what it selected; the shell knows which actions exist.
 * A gesture reports both, this store carries them, and one overlay renders them, so no canvas ever
 * builds a menu of its own.
 *
 * Items are plain data: a label, an icon, an optional shortcut hint and a run callback. A divider is
 * an item with no label and no icon, which is why both fields are nullable.
 */

import { signal } from '@preact/signals';
import type { IconName } from '@/app/icons';
import type { TextKey } from '@/app/i18n';

export interface MenuItem {
	label: TextKey | '';
	icon: IconName | null;
	shortcut?: string;
	disabled?: boolean;
	run?: () => void;
}

export interface MenuState {
	/** Client coordinates of the press that opened the menu. */
	x: number;
	y: number;
	/** The rows the menu shows, in order; an empty label draws a separator. */
	items: readonly MenuItem[];
}

export const menu = signal<MenuState | null>(null);

export function openMenu(x: number, y: number, items: readonly MenuItem[]): void {
	menu.value = { x, y, items };
}

export function closeMenu(): void {
	menu.value = null;
}
