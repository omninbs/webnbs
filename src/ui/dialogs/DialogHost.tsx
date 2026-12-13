/**
 * Renders every dialog in the UI store, one primitive dialog frame per entry.
 *
 * The stack is the only truth about what is open: each entry mounts its own frame, so Escape and
 * the backdrop act on the topmost dialog and closing restores focus to what it covered. A kind
 * with no renderer shows a placeholder instead of taking the shell down.
 *
 * A renderer receives its store entry and a close handler; the host owns neither dialog content
 * nor dialog state.
 */

import './dialogs.css';
import type { ComponentType } from 'preact';
import { t } from '@/app/i18n';
import { closeDialog, dialogs, type DialogEntry } from '@/app/store/ui';
import { Button, Dialog } from '@/ui/primitives';
import { AboutDialog } from './AboutDialog';
import { AudioImportDialog } from './AudioImportDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { FindDialog } from './FindDialog';
import { InstrumentDialog } from './InstrumentDialog';
import { LyricsQuickDialog } from './LyricsQuickDialog';
import { MidiImportDialog } from './MidiImportDialog';
import { PerformanceSetupDialog } from './PerformanceSetupDialog';
import { SettingsDialog } from './SettingsDialog';
import { ShortcutsDialog } from './ShortcutsDialog';

/** What every dialog surface receives from the host. */
export interface DialogViewProps {
	entry: DialogEntry;
	onClose: () => void;
}

const VIEWS: Record<string, ComponentType<DialogViewProps>> = {
	about: AboutDialog,
	shortcuts: ShortcutsDialog,
	preferences: SettingsDialog,
	settings: SettingsDialog,
	instruments: InstrumentDialog,
	'midi-import': MidiImportDialog,
	'performance-setup': PerformanceSetupDialog,
	confirm: ConfirmDialog,
	find: FindDialog,
	'lyrics-quick': LyricsQuickDialog,
	'audio-import': AudioImportDialog,
};

export function DialogHost() {
	const stack = dialogs.value;
	if (stack.length === 0) return null;
	return (
		<>
			{stack.map((entry) => (
				<HostedDialog key={entry.id} entry={entry} />
			))}
		</>
	);
}

function HostedDialog({ entry }: { entry: DialogEntry }) {
	const View = VIEWS[entry.kind] ?? UnknownDialog;
	return <View entry={entry} onClose={() => closeDialog(entry.id)} />;
}

function UnknownDialog({ onClose }: DialogViewProps) {
	return (
		<Dialog
			title={t('dialog.unknown.title')}
			onClose={onClose}
			closeLabel={t('dialog.close')}
			footer={
				<Button variant="primary" onClick={onClose}>
					{t('dialog.close')}
				</Button>
			}
		>
			<p class="dlg-text">{t('dialog.unknown.body')}</p>
		</Dialog>
	);
}
