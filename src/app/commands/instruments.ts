/**
 * Commands for the user's own instrument audio.
 *
 * Registering a sample is a session concern, not a document edit: the dialog decodes a file into the
 * audio engine and the store keeps the list, so nothing here commits an undo step or touches the
 * open song.
 *
 * Each command opens one dialog and leaves the content to the dialog host.
 */

import { openDialog } from '../store/ui';
import { defineCommands } from './index';

export function registerInstrumentCommands(): void {
	defineCommands([
		{
			id: 'app.instruments',
			labelKey: 'menu.app.instruments',
			run: () => void openDialog('instruments'),
			hint: { icon: 'AudioWaveform' },
		},
	]);
}
