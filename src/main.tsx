/**
 * Application entry: installs global behaviour once and mounts the shell.
 *
 * Registration happens before the first render so the first click has commands to run; the base
 * document rules are installed here, while each surface imports the stylesheet it owns.
 *
 * Nothing in this file is imported by another module; it runs once per page load.
 */

import { render } from 'preact';
import '@/styles/tokens.css';
import '@/styles/base.css';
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
import { registerTrackCommands } from '@/app/commands/tracks';
import { registerPerformanceCommands } from '@/app/commands/performance';
import { registerPianoWindowCommands } from '@/app/commands/piano-window';
import { registerLyricsCommands } from '@/app/commands/lyrics';
import { registerLyrics2Commands } from '@/app/commands/lyrics2';
import { registerPageCommands } from '@/app/commands/pages';
import { installKeymap } from '@/app/keymap';
import { installOperationFallback } from '@/app/hint-fallback';
import { t, type TextKey } from '@/app/i18n';
import { toast } from '@/app/store/ui';

/** The port the canvas engine uses to label its own drawing; it may not import the app itself. */
interface EngineTextPort {
	WebNBSI18n?: { translate?: (id: string) => string };
}

(globalThis as EngineTextPort).WebNBSI18n = { translate: (id) => t(id as TextKey) };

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
registerTrackCommands();
registerPerformanceCommands();
registerPianoWindowCommands();
registerLyricsCommands();
registerLyrics2Commands();
registerPageCommands();
installKeymap();
installOperationFallback();

// Booting never opens a document: an empty session lands on the library page, which offers the
// recovered draft and the stored files as choices. Restoring is a press, never a side effect.
const root = document.getElementById('app');
if (!root) throw new Error('webnbs: #app is missing from index.html');
render(<App />, root);
