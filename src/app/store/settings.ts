/**
 * Persisted preferences that change what the roll draws.
 *
 * One signal per key and one setter that writes it back: the settings rows write through the
 * setters and `roll-mount` reads the signals, so a control cannot store a value nothing paints.
 * Appearance preferences (colours, materials, media) stay with the CSS owners in the settings
 * appearance module; document values stay in the song.
 *
 * The roll adapter pushes these signals into the surface, so a change repaints immediately instead
 * of waiting for the next mount.
 */

import { signal } from '@preact/signals';
import { setFollowPlayhead } from './transport';

const FRAME_LIMITS = ['30', '60', '0'] as const;
const TRACK_HIGHLIGHT_POSITIONS = ['pitch', 'volume'] as const;
const TIMELINE_HEIGHTS = ['small', 'medium', 'large'] as const;
const TIMELINE_POSITIONS = ['top', 'bottom'] as const;
const TIMELINE_MAP_MODES = ['track', 'pitch'] as const;

export type FrameLimit = (typeof FRAME_LIMITS)[number];
export type TrackHighlightPosition = (typeof TRACK_HIGHLIGHT_POSITIONS)[number];
export type TimelineHeight = (typeof TIMELINE_HEIGHTS)[number];
export type TimelinePosition = (typeof TIMELINE_POSITIONS)[number];
export type TimelineMapMode = (typeof TIMELINE_MAP_MODES)[number];

function read(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function write(key: string, value: string): void {
	try {
		localStorage.setItem(key, value);
	} catch {
		// Private mode: the session keeps the value, it just does not persist.
	}
}

function readFlag(key: string, fallback: boolean): boolean {
	const raw = read(key);
	return raw === null ? fallback : raw !== '0';
}

function readChoice<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
	const raw = read(key);
	return raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

export const frameLimit = signal<FrameLimit>(readChoice('render_fps_limit', '60', FRAME_LIMITS));

export function setFrameLimit(value: string): void {
	const next: FrameLimit = value === '30' || value === '0' ? value : '60';
	frameLimit.value = next;
	write('render_fps_limit', next);
}

export const volumeOpacity = signal(readFlag('volume_opacity', true));

export function setVolumeOpacity(on: boolean): void {
	volumeOpacity.value = on;
	write('volume_opacity', on ? '1' : '0');
}

export const trackHighlightColor = signal(readFlag('track_highlight_color', true));

export function setTrackHighlightColor(on: boolean): void {
	trackHighlightColor.value = on;
	write('track_highlight_color', on ? '1' : '0');
}

export const trackHighlightPosition = signal<TrackHighlightPosition>(
	readChoice('track_highlight_position', 'pitch', TRACK_HIGHLIGHT_POSITIONS),
);

export function setTrackHighlightPosition(value: string): void {
	const next: TrackHighlightPosition = value === 'volume' ? 'volume' : 'pitch';
	trackHighlightPosition.value = next;
	write('track_highlight_position', next);
}

export const timelineHeight = signal<TimelineHeight>(
	readChoice('timeline_view_height', 'small', TIMELINE_HEIGHTS),
);

export function setTimelineHeight(value: string): void {
	const next: TimelineHeight = value === 'medium' || value === 'large' ? value : 'small';
	timelineHeight.value = next;
	write('timeline_view_height', next);
}

export const timelinePosition = signal<TimelinePosition>(
	readChoice('timeline_pos_nbs', 'top', TIMELINE_POSITIONS),
);

export function setTimelinePosition(value: string): void {
	const next: TimelinePosition = value === 'bottom' ? 'bottom' : 'top';
	timelinePosition.value = next;
	write('timeline_pos_nbs', next);
}

export const timelineMapMode = signal<TimelineMapMode>(
	readChoice('timeline_map_mode', 'track', TIMELINE_MAP_MODES),
);

export function setTimelineMapMode(value: string): void {
	const next: TimelineMapMode = value === 'pitch' ? 'pitch' : 'track';
	timelineMapMode.value = next;
	write('timeline_map_mode', next);
}

/** Follow is transport state, so its signal stays there; only the stored key is owned here. */
export function setFollowProgress(on: boolean): void {
	setFollowPlayhead(on);
	write('noteblock.follow_progress', on ? '1' : '0');
}

setFollowPlayhead(readFlag('noteblock.follow_progress', true));
