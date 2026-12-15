/**
 * The piano page: the shared pitch-roll surface filling the editor area.
 *
 * Global view previews every exposed track read-only; opening a track in NBS view switches the
 * same surface to editing that track alone. The page owns only the wrapper.
 */

import { PianoSurface } from './PianoSurface';

export function PianoPage() {
	return (
		<div class="page page-piano" data-page="piano">
			<PianoSurface variant="page" />
		</div>
	);
}
