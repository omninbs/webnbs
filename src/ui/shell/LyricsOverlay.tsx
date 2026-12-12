/**
 * The playback lyric overlay: the line that is up at the playhead, over the editor.
 *
 * It is a projection of the lyric clips and the transport only. One lane that has words under the
 * playhead becomes one row, so two lanes can show their lines together; a lane with no line there
 * is silent and contributes nothing. The overlay is pointer-transparent, so it never blocks the
 * canvas it floats over.
 *
 * It shows nothing when the transport is stopped, which is the reference editor's behaviour: the
 * dock owns lyric editing, the overlay is a playback surface.
 */

import { activeLyricLines } from '@/app/store/lyrics';
import { playing } from '@/app/store/transport';

export function LyricsOverlay() {
	const lines = activeLyricLines.value;
	if (!playing.value || lines.length === 0) return null;
	return (
		<div class="lyrics-overlay" id="lyrics-overlay" role="status" aria-live="polite">
			<span class="lyrics-overlay-text" data-i18n-skip>
				{lines.map((line) => (
					<span class="lyrics-overlay-line" key={line.key}>
						{line.text}
					</span>
				))}
			</span>
		</div>
	);
}
