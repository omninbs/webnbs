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

interface Entry {
	action: string;
	icon: string;
	label: string;
	command?: string;
}

const ENTRIES: readonly Entry[] = [
	{ action: 'compress-song', icon: 'fa-compress', label: '歌曲压缩', command: 'compress.song' },
	{ action: 'scale-precision', icon: 'fa-up-right-and-down-left-from-center', label: '缩放精度', command: 'tools.scalePrecision' },
	{ action: 'transpose-octave', icon: 'fa-arrow-up', label: '转8度内', command: 'tools.foldOctave' },
	{ action: 'range-process', icon: 'fa-sliders', label: '音域处理', command: 'tools.rangeProcess' },
	{ action: 'snap-notes', icon: 'fa-magnet', label: '音符吸附', command: 'tools.snapNotes' },
	{ action: 'find-notes', icon: 'fa-magnifying-glass', label: '查找', command: 'find.open' },
	{ action: 'replace-notes', icon: 'fa-right-left', label: '替换', command: 'find.open' },
	{ action: 'lyrics-quick-add', icon: 'fa-wand-magic-sparkles', label: '快速添加歌词', command: 'lyrics.quickAdd' },
	{ action: 'split-segments', icon: 'fa-scissors', label: '片段分割', command: 'segment.splitAuto' },
	{ action: 'piano-view', icon: 'fa-piano-keyboard', label: '钢琴窗', command: 'view.pianoWindow' },
	{ action: 'remove-empty-tracks', icon: 'fa-trash-can', label: '清除空轨道', command: 'tools.removeEmptyTracks' },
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
