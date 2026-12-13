/**
 * The NBS page: the toolbar, the note grid canvas and the status bar.
 *
 * This is the editor the shortcuts are written against, so it is the one page that keeps the
 * previous editor's frame whole: the toolbar above, the canvas filling the middle with its floating
 * tool bar and voice readout, the status strip below.
 *
 * The page owns layout only. Every control is a command id or a store projection, and the canvas
 * surface keeps its own camera, so leaving the page and coming back never moves it.
 */

import { Toolbar } from './Toolbar';
import './nbs.css';
import { CanvasToolBar } from './CanvasToolBar';
import { PianoRollView } from './PianoRollView';
import { StatusBar } from './StatusBar';
import { t } from '@/app/i18n';

export function NbsPage() {
	return (
		<div class="page page-nbs" data-page="nbs">
			<Toolbar />
			<div
				id="piano-roll-container"
				style="flex:1;position:relative;overflow:hidden"
			>
				<PianoRollView />
				<CanvasToolBar />
				<div class="voice-status" id="voice-status" title={t('nbs.voices')}>
					<i class="fa-solid fa-volume-high" />
					<span id="voice-count">0</span>
				</div>
			</div>
			<StatusBar />
		</div>
	);
}
