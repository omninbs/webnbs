/**
 * Application entry: installs global behaviour once and mounts the shell.
 *
 * Registration happens before the first render so the first click has commands to run; the keymap
 * and the stylesheets are installed here rather than in a component so they stay independent of
 * layout. The visual language is the one the previous editor shipped: its stylesheets are imported
 * verbatim so every control keeps the exact metrics the users of that editor learned.
 *
 * Nothing in this file is imported by another module; it runs once per page load.
 */

import { render } from 'preact';
import '@/styles/legacy/fontawesome.css';
import '@/styles/legacy/01-base.css';
import '@/styles/legacy/02-toolbar.css';
import '@/styles/legacy/03-editor.css';
import '@/styles/legacy/04-popups.css';
import '@/styles/legacy/05-responsive.css';
import '@/styles/legacy/06-menus.css';
import '@/styles/legacy/07-overlays.css';
import '@/styles/legacy/08-dialogs.css';
import '@/styles/legacy/09-mobile.css';
import '@/styles/legacy/10-feature-dialogs.css';
import '@/styles/legacy/11-views.css';
import '@/ui/shell/shell.css';
import { App } from '@/ui/shell/App';
import { registerActions } from '@/app/commands/actions';
import { registerEditingCommands } from '@/app/commands/editing';
import { registerFindCommands } from '@/app/commands/find';
import { registerAudioCommands } from '@/app/commands/audio';
import { registerExportCommands } from '@/app/commands/exports';
import { registerHistoryCommands } from '@/app/commands/history';
import { registerInstrumentCommands } from '@/app/commands/instruments';
import { registerPreferencesCommands } from '@/app/commands/preferences';
import { registerProjectCommands } from '@/app/commands/project';
import { registerCompressCommands } from '@/app/commands/compress';
import { registerToolCommands } from '@/app/commands/tools';
import { registerTool2Commands } from '@/app/commands/tools2';
import { registerLayerCommands } from '@/app/commands/layers';
import { registerPerformanceCommands } from '@/app/commands/performance';
import { registerPianoWindowCommands } from '@/app/commands/piano-window';
import { registerLyricsCommands } from '@/app/commands/lyrics';
import { registerLyrics2Commands } from '@/app/commands/lyrics2';
import { registerSegmentCommands } from '@/app/commands/segments';
import { installKeymap } from '@/app/keymap';
import { toast } from '@/app/store/ui';
import { loadSong, markDirty } from '@/app/store/document';
import { loadDraft } from '@/engine/io/storage';

declare const __APP_VERSION__: string;

registerActions();
registerEditingCommands();
registerFindCommands();
registerAudioCommands();
registerExportCommands();
registerHistoryCommands();
registerInstrumentCommands();
registerPreferencesCommands();
registerProjectCommands();
registerCompressCommands({ onResult: (payload) => toast(payload.text, payload.tone) });
registerToolCommands();
registerTool2Commands();
registerLayerCommands();
registerPerformanceCommands();
registerPianoWindowCommands();
registerLyricsCommands();
registerLyrics2Commands();
registerSegmentCommands();
installKeymap();

const draft = loadDraft();
if (draft && draft.notes.length > 0) {
	// A recovered draft is unsaved work, and the store is the one place that decides what that means.
	loadSong(draft);
	markDirty();
	toast('已恢复上次未保存的草稿');
}

const root = document.getElementById('app');
if (!root) throw new Error('rsnbs: #app is missing from index.html');
render(<App />, root);

void __APP_VERSION__;
