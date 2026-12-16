/**
 * The application shell.
 *
 * One window, one rail: the left rail picks a page, the host renders that page, and everything that
 * is not a page — dialogs, menus, toasts, overlays — floats above both. Pages are whole surfaces
 * rather than panels, so a page owns its own scrolling and the shell never composes two at once.
 *
 * The shell owns layout and the document's side doors (draft recovery, unload guard, file drop). It
 * reads stores and renders pages; it decides nothing about a page's content.
 */

import './shell.css';
import './rail.css';
import { useEffect } from 'preact/hooks';
import { effect } from '@preact/signals';
import { Sidebar } from './Sidebar';
import { CountdownOverlay } from './CountdownOverlay';
import { LyricsOverlay } from './LyricsOverlay';
import { ContextMenu } from './ContextMenu';
import { NbsPage } from '@/ui/pages/nbs/NbsPage';
import { PianoPage } from '@/ui/pages/piano/PianoPage';
import { LibraryPage } from '@/ui/pages/library/LibraryPage';
import { SettingsPage } from '@/ui/pages/settings/SettingsPage';
import { DialogHost } from '../dialogs/DialogHost';
import { ToastHost } from '@/ui/primitives';
import { HintBubble } from './HintBubble';
import { toasts } from '@/app/store/ui';
import { page } from '@/app/store/page';
import { closeMenu } from '@/app/store/menu';
import { openDroppedFile } from '@/app/commands/actions';
import { song, dirty } from '@/app/store/document';
import { t } from '@/app/i18n';
import { createDraftWriter } from '@/engine/io/storage';
import { fps, installFpsMeter, showFps } from '@/app/store/fps';
import { installVoiceMeter } from '@/app/store/voices';

const writeDraft = createDraftWriter();

export function App() {
	// The crash-recovery draft follows unsaved work, not a timer: a boot with nothing open must not
	// overwrite the draft it is about to offer to restore.
	useEffect(
		() =>
			effect(() => {
				if (!dirty.value) return;
				void writeDraft(song.value);
			}),
		[],
	);

	useEffect(() => installFpsMeter(), []);
	useEffect(() => installVoiceMeter(), []);

	// A surface's own menu dies with the surface: only the page that opened a menu may show it.
	useEffect(() => {
		const stop = effect(() => {
			page.value;
			closeMenu();
		});
		return () => stop();
	}, []);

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
			<div class="app-frame">
				<Sidebar />
				<main class="page-host" id="main-content">
					{page.value === 'library' ? <LibraryPage /> : null}
					{page.value === 'nbs' ? <NbsPage /> : null}
					{page.value === 'piano' ? <PianoPage /> : null}
					{page.value === 'settings' ? <SettingsPage /> : null}
				</main>
			</div>

			<LyricsOverlay />
			<CountdownOverlay />
			<ContextMenu />
			{showFps.value && <div id="fps-indicator">{t('shell.fps')}: {fps.value || '--'}</div>}
			<div id="track-more-menu" class="context-menu" style="display:none" />
			<DialogHost />
			<ToastHost toasts={toasts.value} dismissLabel={t('toast.dismiss')} />
			<HintBubble />
		</div>
	);
}
