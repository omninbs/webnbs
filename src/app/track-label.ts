/**
 * User-facing track names: one rule for unnamed tracks everywhere a surface prints one.
 *
 * The document keeps an empty name as empty; every surface resolves the same localized fallback
 * so the canvas, menus and inspectors never disagree about what a track is called.
 */

import { t } from './i18n';

/** The name a surface shows for one track, falling back to its localized ordinal name. */
export function trackDisplayName(track: { id: number; name: string }): string {
	return track.name.trim() || `${t('dialog.midi.track')} ${track.id}`;
}

/** The localized name given to a newly created track at the next document position. */
export function defaultTrackName(index: number): string {
	return `${t('dialog.midi.track')} ${index}`;
}
