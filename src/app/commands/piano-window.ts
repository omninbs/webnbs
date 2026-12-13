/**
 * Piano-window commands: open and close the full-area keyboard view.
 *
 * The view edits the whole song or one tick window, and that scope is a view preference rather
 * than document data, so it lives in the signals below and never enters the undo history. Opening
 * from the status-bar tab flips `viewMode`; opening from a segment clip calls
 * `openPianoWindowForRange` with the clip's window. Closing returns to whichever view the piano
 * window was opened from, so the back arrow behaves like the legacy editor's.
 *
 * `main.tsx` must call `registerPianoWindowCommands()` once at boot, beside the other command
 * registration calls, so `view.pianoWindow` and `view.closePianoWindow` are reachable from menus.
 */

import { computed, effect, signal } from '@preact/signals';
import type { Segment } from '@/core/segments';
import { segments } from '../store/document';
import { setViewMode, viewMode, type ViewMode } from '../store/viewmode';
import { defineCommands } from './index';

/** The tick window the piano view shows, with the name its header carries. */
export interface PianoWindowScope {
	id: number;
	name: string;
	startTick: number;
	endTick: number;
	/** Where the scope came from, so the shell can follow a project segment that was retimed. */
	kind?: 'segment' | 'clip';
	/** Song layers the clip owns; every clip may share ticks, so these are what tell them apart. */
	layers?: readonly number[];
}

/** Scope the open view edits, or `null` for the whole song. */
export const pianoWindowScope = signal<PianoWindowScope | null>(null);

/** Which tab of the header is showing: the whole song or the scoped segment. */
export const pianoWindowTab = signal<'song' | 'segment'>('song');

/**
 * The tick window the piano view edits, or `null` for the whole song.
 *
 * This is the only place the range is derived: the view's painter, its hit tests, its fit and the
 * transport all read this value, so a surface can never claim a scope the others do not know about.
 */
export const pianoWindowRange = computed<{ readonly startTick: number; readonly endTick: number } | null>(() => {
	if (pianoWindowTab.value !== 'segment') return null;
	const scope = pianoWindowScope.value;
	return scope ? { startTick: scope.startTick, endTick: scope.endTick } : null;
});

/** Song layers the open clip owns; `null` listens to the whole song. */
export const pianoWindowLayers = computed<readonly number[] | null>(() => {
	if (pianoWindowTab.value !== 'segment') return null;
	return pianoWindowScope.value?.layers ?? null;
});

/** Alias kept for callers that named the scope after the segment it came from. */
export const pianoWindowSegment = pianoWindowScope;

/** The last non-piano view, so closing returns where the user came from. */
let lastSurface: Exclude<ViewMode, 'piano'> = 'nbs';
effect(() => {
	if (viewMode.value !== 'piano') lastSurface = viewMode.value;
});

/** Opens the view on one scope, or on the whole song when no scope is named. */
export function openPianoWindow(scope: PianoWindowScope | null = null): void {
	pianoWindowScope.value = scope;
	pianoWindowTab.value = scope ? 'segment' : 'song';
	setViewMode('piano');
}

/** Opens the view on a project segment; an unknown id falls back to the whole song. */
export function openPianoWindowForSegment(id: number): void {
	const segment = segments.value.find((item) => item.id === id);
	openPianoWindow(segment ? scopeOfSegment(segment) : null);
}

/** Opens the view on a scene clip's tick window, which may not be a project segment. */
export function openPianoWindowForRange(
	range: { startTick: number; endTick: number },
	name = '',
	id = 0,
	layers: readonly number[] = [],
): void {
	openPianoWindow({
		id,
		name,
		startTick: range.startTick,
		endTick: range.endTick,
		kind: 'clip',
		layers,
	});
}

/** Switches the header tab; 片段 falls back to the first project segment when none is scoped. */
export function setPianoWindowTab(tab: 'song' | 'segment'): void {
	if (tab === 'song') {
		pianoWindowTab.value = 'song';
		return;
	}
	if (!pianoWindowScope.value) {
		const first = segments.value[0];
		if (!first) return;
		pianoWindowScope.value = scopeOfSegment(first);
	}
	pianoWindowTab.value = 'segment';
}

/** Closes the view and returns to the surface it was opened from. */
export function closePianoWindow(): void {
	pianoWindowScope.value = null;
	pianoWindowTab.value = 'song';
	setViewMode(lastSurface);
}

export function registerPianoWindowCommands(): void {
	defineCommands([
		{
			id: 'view.pianoWindow',
			labelKey: 'view.pianoWindow',
			run: () => openPianoWindow(null),
		},
		{
			id: 'view.closePianoWindow',
			labelKey: 'view.closePianoWindow',
			run: closePianoWindow,
			enabled: () => viewMode.value === 'piano',
		},
	]);
}

function scopeOfSegment(segment: Segment): PianoWindowScope {
	return {
		id: segment.id,
		name: segment.name,
		startTick: segment.startTick,
		endTick: segment.endTick,
		kind: 'segment',
	};
}
