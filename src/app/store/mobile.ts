/**
 * Phone-shell overlays: the menu drawer, its sub-page, the floating action menu and the tool
 * switcher.
 *
 * They are overlays over the same editor, so their state is session state: opening one edits
 * nothing and never enters the song or the undo history. Only one is open at a time, because the
 * phone surface cannot show two thumb-sized surfaces over the same corner of the canvas.
 *
 * The active pointer tool is not stored here. `store/tool.ts` owns it and the switcher only
 * projects that value, so a shortcut and the switcher can never disagree.
 */

import { signal } from '@preact/signals';

/** A menu the drawer shows on a page of its own, with a back button instead of the entry list. */
export type DrawerPage = 'file' | 'functions';

export const drawerOpen = signal(false);
export const drawerPage = signal<DrawerPage | null>(null);
export const fabMenuOpen = signal(false);
export const toolSwitcherOpen = signal(false);

/** The tool the switcher shows; `store/tool` owns the value, this module only names it here. */
export { tool as currentTool } from './tool';

export function openDrawer(): void {
	drawerPage.value = null;
	fabMenuOpen.value = false;
	toolSwitcherOpen.value = false;
	drawerOpen.value = true;
}

/** Closes the drawer and drops its sub-page, so the next opening starts on the entry list. */
export function closeDrawer(): void {
	drawerOpen.value = false;
	drawerPage.value = null;
}

/** Opens the named sub-page over the entry list; the drawer itself stays open. */
export function pushDrawerPage(page: DrawerPage): void {
	drawerPage.value = page;
}

/** Returns from a sub-page to the entry list, as the legacy back button did. */
export function popDrawerPage(): void {
	drawerPage.value = null;
}

export function setFabMenuOpen(open: boolean): void {
	fabMenuOpen.value = open;
}

export function toggleFabMenu(): void {
	fabMenuOpen.value = !fabMenuOpen.value;
}

export function closeFabMenu(): void {
	fabMenuOpen.value = false;
}

export function setToolSwitcherOpen(open: boolean): void {
	toolSwitcherOpen.value = open;
}

export function toggleToolSwitcher(): void {
	toolSwitcherOpen.value = !toolSwitcherOpen.value;
}
