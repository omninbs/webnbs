/**
 * Performance mode's commands and wiring: the setup dialog, the record switch and the piano input.
 *
 * Selecting the performance tool is the same gesture as opening its setup, so the tool button is
 * never a dead end; `performance.setup` names that path and `performance.toggleRecord` stops a
 * running count-in or pass instead. While the tool is selected, Space opens the setup and Space or
 * Escape ends a running session, which is the shortcut pair the legacy editor used.
 *
 * Registration also installs the computer-keyboard listener, because the shell calls this module
 * once; nothing here touches the document, which stays `app/performance.ts`'s job.
 */

import { effect, untracked } from '@preact/signals';
import { installKeyboardPiano } from '../keyboard-piano';
import { performancePhase, stopPerformance } from '../performance';
import { setTool, tool } from '../store/tool';
import { dialogs, openDialog } from '../store/ui';
import { defineCommands } from './index';

let wired = false;

/** Opens the setup once, even when a tool swap and a command both ask for it. */
function openSetup(): void {
	if (dialogs.value.some((entry) => entry.kind === 'performance-setup')) return;
	openDialog('performance-setup');
}

/** Selects the performance tool; the watcher below opens the setup on the transition. */
function selectPerformance(): void {
	if (tool.value === 'performance') openSetup();
	else setTool('performance');
}

/** Opens the setup whenever the performance tool becomes active, however it was selected. */
function watchPerformanceTool(): void {
	effect(() => {
		const selected = tool.value;
		if (selected !== 'performance') return;
		untracked(openSetup);
	});
}

/** Space and Escape belong to the session while the performance tool or a pass owns them. */
function installSessionKeys(): void {
	const onKeyDown = (event: KeyboardEvent): void => {
		if (event.defaultPrevented || isEditable(event.target) || dialogs.value.length > 0) return;
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const isSpace = event.code === 'Space';
		const isEscape = event.code === 'Escape';
		if (!isSpace && !isEscape) return;
		// Only a live session owns the key; an idle performance tool must not steal Space from the
		// transport, which is the one shortcut every other surface shares.
		if (performancePhase.value === 'idle') return;
		event.preventDefault();
		stopPerformance();
	};
	window.addEventListener('keydown', onKeyDown, true);
}

function isEditable(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	return (
		target.isContentEditable ||
		target instanceof HTMLInputElement ||
		target instanceof HTMLTextAreaElement ||
		target instanceof HTMLSelectElement
	);
}

export function registerPerformanceCommands(): void {
	if (!wired) {
		wired = true;
		installKeyboardPiano();
		watchPerformanceTool();
		installSessionKeys();
	}
	defineCommands([
		{
			id: 'performance.setup',
			labelKey: 'cmd.performanceModeSettings',
			run: selectPerformance,
		},
		{
			id: 'performance.toggleRecord',
			labelKey: 'cmd.startPerformanceRecording',
			run() {
				if (performancePhase.value !== 'idle') stopPerformance();
				else selectPerformance();
			},
		},
	]);
}
