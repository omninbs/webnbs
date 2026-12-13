/**
 * The application shell.
 *
 * It is the previous editor's frame, element for element: the optional document tabs, the toolbar,
 * the canvas area with its floating tool bar, and the status bar. The stylesheet that draws that
 * frame is the one that drew it there, so nothing here invents a layout.
 *
 * The shell owns layout and nothing else: every visible value is a store projection and every press
 * is a command id, so the frame can be rearranged without changing behaviour.
 */

import './shell.css';
import { useEffect } from 'preact/hooks';
import { effect } from '@preact/signals';
import { Toolbar } from './Toolbar';
import { EditorTabs } from './EditorTabs';
import { WelcomeScreen } from './WelcomeScreen';
import { StatusBar } from './StatusBar';
import { CanvasToolBar } from './CanvasToolBar';
import { PianoRollView } from './PianoRollView';
import { PianoWindow } from './PianoWindow';
import { CountdownOverlay } from './CountdownOverlay';
import { LyricsOverlay } from './LyricsOverlay';
import { DialogHost } from '../dialogs/DialogHost';
import { ContextMenu } from './ContextMenu';
import { MobileShell } from './MobileShell';
import { ToastHost } from '@/ui/primitives';
import { toasts } from '@/app/store/ui';
import { openDroppedFile } from '@/app/commands/actions';
import { song, dirty } from '@/app/store/document';
import { createDraftWriter } from '@/engine/io/storage';
import { fps, installFpsMeter, showFps } from '@/app/store/fps';

const writeDraft = createDraftWriter();

export function App() {
	// The crash-recovery draft follows the document, not a timer: any committed revision is worth
	// recovering, and the writer debounces the writes itself.
	useEffect(() => effect(() => void writeDraft(song.value)), []);

	useEffect(() => installFpsMeter(), []);

	useEffect(() => {
		const warn = (event: BeforeUnloadEvent): void => {
			if (!dirty.value) return;
			event.preventDefault();
			event.returnValue = '';
		};
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	}, []);

	return (
		<div
			id="app-root"
			onDragOver={(event) => event.preventDefault()}
			onDrop={(event) => {
				event.preventDefault();
				const file = event.dataTransfer?.files?.[0];
				if (file) void openDroppedFile(file);
			}}
		>
			<EditorTabs />
			<Toolbar />

			<div id="main-content" style="flex:1;display:flex;flex-direction:column;overflow:hidden;position:relative">
				<div id="piano-roll-container" style="flex:1;position:relative;overflow:hidden">
					<PianoRollView />
					<CanvasToolBar />
					<div class="voice-status" id="voice-status" title="声音数: 正在发声的音符音频数量">
						<i class="fa-solid fa-volume-high" />
						<span id="voice-count">0</span>
					</div>
				</div>
				<StatusBar />
			</div>

			<MobileShell />

			<PianoWindow />
			<LyricsOverlay />
			<CountdownOverlay />
			<ContextMenu />
			{showFps.value && <div id="fps-indicator">FPS: {fps.value || '--'}</div>}
			<div id="track-more-menu" class="context-menu" style="display:none" />
			<DialogHost />
			<ToastHost toasts={toasts.value} />
			<WelcomeScreen />
		</div>
	);
}
