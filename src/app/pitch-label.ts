/**
 * User-facing pitch names for placement controls.
 *
 * A key is the format's own number while a pitch name is read from the row the armed instrument
 * lands it on, so the label follows the active instrument's register.
 */

import { keyOf, registerFrom, registersOf } from '@/core/music/register';
import { pitchClassLabel } from '@/engine/roll/config';
import type { Song } from '@/core/song/types';

/** Localized pitch name of a key as the given instrument plays it. */
export function pitchLabelFor(song: Song, instrument: number, key: number): string {
	return pitchClassLabel(registerFrom(registersOf(song), instrument).row(keyOf(key)));
}
