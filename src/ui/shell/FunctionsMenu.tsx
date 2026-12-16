/**
 * The functions popup: the global tool actions grouped behind one toolbar button.
 *
 * Entries are data (icon, label, command id) so the list can grow without touching the popup, and
 * a row with no command yet still renders and is reported instead of vanishing. The popup is the
 * standard Blender menu primitive, closing on any pick and on a press outside itself.
 */

import { useEffect, useRef } from 'preact/hooks';
import { runCommand } from '@/app/commands';
import type { IconName } from '@/app/icons';
import { t } from '@/app/i18n';
import type { TextKey } from '@/app/i18n';
import { Menu, MenuItem } from '@/ui/primitives';

interface Entry {
	action: string;
	icon: IconName;
	label: TextKey;
	command?: string;
}

const ENTRIES: readonly Entry[] = [
	{ action: 'compress-song', icon: 'Minimize2', label: 'cmd.compressSong', command: 'compress.song' },
	{ action: 'scale-precision', icon: 'Scaling', label: 'cmd.scalePrecision', command: 'tools.scalePrecision' },
	{ action: 'transpose-octave', icon: 'ArrowUp', label: 'cmd.foldTo2Octaves', command: 'tools.foldOctave' },
	{ action: 'range-process', icon: 'Sliders', label: 'cmd.pitchRange', command: 'tools.rangeProcess' },
	{ action: 'snap-notes', icon: 'Magnet', label: 'cmd.noteSnap', command: 'tools.snapNotes' },
	{ action: 'find-notes', icon: 'Search', label: 'dialog.find', command: 'find.open' },
	{ action: 'replace-notes', icon: 'ArrowLeftRight', label: 'dialog.replace', command: 'find.open' },
	{ action: 'lyrics-quick-add', icon: 'Sparkles', label: 'lyrics.quickAddLyrics', command: 'lyrics.quickAdd' },
	{ action: 'piano-view', icon: 'Piano', label: 'rail.piano', command: 'view.pianoWindow' },
	{ action: 'remove-empty-tracks', icon: 'Trash2', label: 'cmd.removeEmptyTracks', command: 'tools.removeEmptyTracks' },
];

export function FunctionsMenu(props: { onClose: () => void }) {
	const host = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const away = (event: PointerEvent): void => {
			if (!host.current?.contains(event.target as Node)) props.onClose();
		};
		window.addEventListener('pointerdown', away, true);
		return () => window.removeEventListener('pointerdown', away, true);
	}, []);

	return (
		<Menu id="functions-menu" class="functions-menu" hostRef={host} onClose={props.onClose}>
			{ENTRIES.map((entry) => (
				<MenuItem
					key={entry.action}
					class="functions-menu-item"
					attrs={{ 'data-action': entry.action }}
					icon={entry.icon}
					label={t(entry.label)}
					onSelect={() => {
						if (entry.command) runCommand(entry.command);
						props.onClose();
					}}
				/>
			))}
		</Menu>
	);
}
