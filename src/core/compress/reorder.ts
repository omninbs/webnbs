/**
 * Hole filling is retired: layers are derived, so a pass no longer moves notes between rows.
 */

import type { ViewNote as Note, ViewSong as Song } from '../tracks/view';

export function fillHoles(
	_song: Song,
	_removedIds: ReadonlySet<number>,
	_movable: (layer: number) => boolean,
): Note[] {
	return [];
}
