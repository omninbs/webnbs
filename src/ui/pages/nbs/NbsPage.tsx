/**
 * The NBS page: the toolbar, then either Global view's derived-row grid or a track view's scoped
 * NBS layer surface beside track settings.
 *
 * The page owns layout only. Both views mount the same layer-shaped canvas: Global tiles exposed
 * tracks through the formatter with separator rows and one group panel per track, while track view
 * shows only the viewed track's formatted layers with the canvas panel hidden because the track
 * settings panel already frames the page. Both read the same `nbsView` state, so the toolbar
 * dropdown drives either view.
 */

import { Toolbar } from './Toolbar';
import './nbs.css';
import { CanvasToolBar } from './CanvasToolBar';
import { PianoRollView } from './PianoRollView';
import { StatusBar } from './StatusBar';
import { TrackSettingsPanel } from './TrackSettingsPanel';
import { song } from '@/app/store/document';
import { nbsView } from '@/app/store/nbsView';
import { activeVoices } from '@/app/store/voices';
import { t } from '@/app/i18n';
import { Icon } from '@/ui/primitives';

/** The layer-shaped canvas stage shared by Global view and track view. */
function RollStage() {
	return (
		<div
			id="piano-roll-container"
			style="flex:1;position:relative;overflow:hidden;min-width:0"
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
	);
}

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
					<RollStage />
				</div>
			) : (
				<RollStage />
			)}
			<StatusBar />
		</div>
	);
}
