/**
 * Which surface the editor shows: the NBS track grid, the segment timeline or the piano window.
 *
 * The three surfaces are projections of the same document, so the mode is a view preference and
 * nothing about it enters the song or the undo history. The NBS view is the default because that is
 * the grid the editor opens on and the one every shortcut is written against.
 *
 * Reads are reactive and writes go through `setViewMode`; each surface keeps its own camera, so
 * switching never moves another one.
 */

import { signal } from '@preact/signals';

export type ViewMode = 'nbs' | 'segment' | 'piano';

/** Modes in tab order, with the label each tab of the status-bar switch shows. */
export const VIEW_MODES: readonly { mode: ViewMode; label: string; cls: string }[] = [
	{ mode: 'nbs', label: 'NBS', cls: 'ems-opt-nbs' },
	{ mode: 'segment', label: '片段', cls: 'ems-opt-seg' },
	{ mode: 'piano', label: '钢琴窗', cls: 'ems-opt-piano' },
];

export const viewMode = signal<ViewMode>('nbs');

export function setViewMode(mode: ViewMode): void {
	viewMode.value = mode;
}
