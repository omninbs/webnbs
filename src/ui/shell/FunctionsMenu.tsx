/**
 * The functions popup: the tool actions the previous editor grouped under one toolbar button.
 *
 * Entries are data — icon, Chinese label, command id — so the list can grow without touching the
 * popup, and a row with no command yet still renders and is reported instead of vanishing.
 *
 * The menu closes on any pick and on a press outside itself; it owns no state but its own opinion
 * of what is open.
 */

import { useEffect, useRef } from 'preact/hooks';
import { runCommand } from '@/app/commands';
import { t } from '@/app/i18n';
import type { TextKey } from '@/app/i18n';

interface Entry {
	action: string;
	icon: string;
	label: TextKey;
	command?: string;
}

const ENTRIES: readonly Entry[] = [
	{ action: 'compress-song', icon: 'fa-compress', label: 'cmd.compressSong', command: 'compress.song' },
	{ action: 'scale-precision', icon: 'fa-up-right-and-down-left-from-center', label: 'cmd.scalePrecision', command: 'tools.scalePrecision' },
	{ action: 'transpose-octave', icon: 'fa-arrow-up', label: 'cmd.foldTo2Octaves', command: 'tools.foldOctave' },
	{ action: 'range-process', icon: 'fa-sliders', label: 'cmd.pitchRange', command: 'tools.rangeProcess' },
	{ action: 'snap-notes', icon: 'fa-magnet', label: 'cmd.noteSnap', command: 'tools.snapNotes' },
	{ action: 'find-notes', icon: 'fa-magnifying-glass', label: 'dialog.find', command: 'find.open' },
	{ action: 'replace-notes', icon: 'fa-right-left', label: 'dialog.replace', command: 'find.open' },
	{ action: 'lyrics-quick-add', icon: 'fa-wand-magic-sparkles', label: 'lyrics.quickAddLyrics', command: 'lyrics.quickAdd' },
	{ action: 'piano-view', icon: 'fa-piano-keyboard', label: 'rail.piano', command: 'view.pianoWindow' },
	{ action: 'remove-empty-tracks', icon: 'fa-trash-can', label: 'cmd.removeEmptyTracks', command: 'tools.removeEmptyTracks' },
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
		<div class="functions-menu" id="functions-menu" ref={host}>
			{ENTRIES.map((entry) => (
				<div
					class="functions-menu-item"
					key={entry.action}
					data-action={entry.action}
					onClick={() => {
						if (entry.command) runCommand(entry.command);
						props.onClose();
					}}
				>
					<i class={`fa-solid ${entry.icon}`} />
					<span>{t(entry.label)}</span>
				</div>
			))}
		</div>
	);
}
