/**
 * The NBS page: the toolbar, then either Global view's derived-row grid or a track view's pitch surface.
 *
 * The page owns layout only. Global view uses the layer-shaped canvas with track intents mapped to
 * documents; track view pairs the track settings panel with the shared piano surface. Both read the
 * same `nbsView` state, so the toolbar dropdown drives either surface.
 */

import { Toolbar } from './Toolbar';
import './nbs.css';
import { CanvasToolBar } from './CanvasToolBar';
import { PianoRollView } from './PianoRollView';
import { StatusBar } from './StatusBar';
import { TrackSettingsPanel } from './TrackSettingsPanel';
import { PianoSurface } from '@/ui/pages/piano/PianoSurface';
import { song } from '@/app/store/document';
import { nbsView } from '@/app/store/nbsView';
import { activeVoices } from '@/app/store/voices';
import { t } from '@/app/i18n';
import { Icon } from '@/ui/primitives';

export function NbsPage() {
	const state = nbsView.value;
	const trackId = state.mode === 'track' && song.value.tracks.some((track) => track.id === state.trackId)
		? state.trackId
		: null;
	return (
		<div class="page page-nbs" data-page="nbs">
			<Toolbar />
			{trackId !== null ? (
				<div class="nbs-track-view" id="nbs-track-view">
					<TrackSettingsPanel key={trackId} trackId={trackId} />
					<PianoSurface variant="track" />
				</div>
			) : (
				<div
					id="piano-roll-container"
					style="flex:1;position:relative;overflow:hidden"
				>
					<PianoRollView />
					<CanvasToolBar />
					<div
						class={`voice-status${activeVoices.value > 0 ? ' active' : ''}`}
						id="voice-status"
						title={t('nbs.voices')}
					>
						<Icon name="Volume2" />
						<span id="voice-count">{activeVoices.value}</span>
					</div>
				</div>
			)}
			<StatusBar />
		</div>
	);
}
