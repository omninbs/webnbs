/**
 * Global keyboard mapping and the one table that renders a shortcut.
 *
 * The table maps a command id to the combos that reach it, so the listener, the shortcut help, the
 * canvas tool bar and the context menus all read the same binding instead of keeping a local copy.
 * The listener is installed once and ignores keys typed into editable fields.
 *
 * A command may list several combos (`delete`, `backspace`), and any of them runs it. While a
 * dialog is open no binding runs, so a modal owns Escape instead of stopping playback on its way
 * out.
 */

import { runCommand } from './commands/index';
import { t } from './i18n';
import { showHint } from './store/hint';
import { dialogs } from './store/ui';

export const COMMAND_BINDINGS: Readonly<Record<string, readonly string[]>> = {
	'edit.undo': ['mod+z'],
	'edit.redo': ['mod+shift+z', 'mod+y'],
	'file.save': ['mod+s'],
	'file.open': ['mod+o'],
	'file.new': ['mod+n'],
	'edit.selectAll': ['mod+a'],
	'edit.copy': ['mod+c'],
	'edit.cut': ['mod+x'],
	'edit.paste': ['mod+v'],
	'edit.transposeUp': ['mod+arrowup'],
	'edit.transposeDown': ['mod+arrowdown'],
	'edit.nudgeLeft': ['alt+arrowleft'],
	'edit.nudgeRight': ['alt+arrowright'],
	'edit.quantise': ['mod+q'],
	'app.preferences': ['mod+,'],
	'layer.add': ['shift+a'],
	'tool.default': ['alt+1'],
	'tool.select': ['alt+2'],
	'tool.eraser': ['alt+3'],
	'tool.brush': ['alt+4'],
	'tool.performance': ['alt+5'],
	'edit.delete': ['delete', 'backspace'],
	'transport.toggle': ['space'],
	'transport.stop': ['shift+space', 'escape'],
	'transport.seekStart': ['home'],
	'transport.seekEnd': ['end'],
	'transport.toggleLoop': ['l'],
	'view.zoomIn': ['mod+='],
	'view.page.library': ['mod+1'],
	'view.page.nbs': ['mod+2'],
	'view.page.piano': ['mod+3'],
	'view.page.settings': ['mod+4'],
	'view.zoomOut': ['mod+-'],
	'view.fit': ['f'],
	'view.fps': ['f3'],
};

const BINDINGS: Readonly<Record<string, string>> = bindingsByCombo();

/** Inverts the command table once, so a key press is one lookup. */
function bindingsByCombo(): Record<string, string> {
	const map: Record<string, string> = {};
	for (const [command, combos] of Object.entries(COMMAND_BINDINGS)) {
		for (const combo of combos) map[combo] = command;
	}
	return map;
}

/** macOS detection with a safe fallback for browsers that expose neither platform source. */
function detectApple(): boolean {
	if (typeof navigator === 'undefined') return false;
	try {
		const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
		const platform = data?.platform || navigator.platform || navigator.userAgent || '';
		return /mac|iphone|ipad|ipod/i.test(platform);
	} catch {
		return false;
	}
}

const isApple = detectApple();

function combo(event: KeyboardEvent): string {
	const parts: string[] = [];
	if (event.ctrlKey || (isApple && event.metaKey)) parts.push('mod');
	if (event.shiftKey) parts.push('shift');
	if (event.altKey) parts.push('alt');
	const key = event.key.toLowerCase();
	if (!['control', 'meta', 'shift', 'alt'].includes(key)) parts.push(key === ' ' ? 'space' : key);
	return parts.join('+');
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

export function installKeymap(): () => void {
	const onKeyDown = (event: KeyboardEvent): void => {
		// A modal owns every key while it is open, and a handler that already took the key keeps it —
		// which is what a dialog closing on Escape looks like by the time the event reaches here.
		if (isEditable(event.target) || event.defaultPrevented || dialogs.value.length > 0) return;
		const id = combo(event);
		const command = BINDINGS[id];
		if (!command) {
			if (!id) return;
			// Another handler may consume the key later in this event; only a truly unhandled key is reported.
			queueMicrotask(() => {
				if (event.defaultPrevented) return;
				showHint(
					{
						key: `key.${id}`,
						icon: 'Keyboard',
						label: t('hint.unbound'),
						value: formatBinding(id),
						tone: 'error',
					},
					'keyboard',
				);
			});
			return;
		}
		event.preventDefault();
		runCommand(command, 'keyboard');
	};
	window.addEventListener('keydown', onKeyDown);
	return () => window.removeEventListener('keydown', onKeyDown);
}

/** Keys a combo is drawn with: modifier names and arrow glyphs, in the order they are pressed. */
const MODIFIER_LABELS: Record<string, string> = {
	mod: isApple ? '⌘' : 'Ctrl',
	shift: isApple ? '⇧' : 'Shift',
	alt: isApple ? '⌥' : 'Alt',
};

const KEY_LABELS: Record<string, string> = {
	arrowup: '↑',
	arrowdown: '↓',
	arrowleft: '←',
	arrowright: '→',
	space: 'Space',
	escape: 'Esc',
	delete: isApple ? 'Del' : 'Delete',
	backspace: isApple ? '⌫' : 'Backspace',
	home: 'Home',
	end: 'End',
};

/** The one rendering of a binding, shared by every surface that shows a shortcut. */
export function formatBinding(combo: string): string {
	const parts = combo.split('+');
	const key = parts.pop() ?? '';
	const labels = parts.map((part) => MODIFIER_LABELS[part] ?? part);
	labels.push(KEY_LABELS[key] ?? key.toUpperCase());
	return labels.join('+');
}
