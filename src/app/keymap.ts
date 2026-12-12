/**
 * Global keyboard mapping from physical keys to command ids.
 *
 * The map is data so a shortcut can be shown, remapped or documented without touching an event
 * handler; the listener is installed once and ignores keys typed into editable fields.
 *
 * A mapping may list several combos (`mod+z`, `ctrl+z`); the first match wins. While a dialog is
 * open no binding runs, so a modal owns Escape instead of stopping playback on its way out.
 */

import { runCommand } from './commands/index';
import { dialogs } from './store/ui';

const isApple = navigator.platform.toLowerCase().includes('mac');

const BINDINGS: Record<string, string> = {
	'mod+z': 'edit.undo',
	'mod+shift+z': 'edit.redo',
	'mod+y': 'edit.redo',
	'mod+s': 'file.save',
	'mod+o': 'file.open',
	'mod+n': 'file.new',
	'mod+a': 'edit.selectAll',
	'mod+c': 'edit.copy',
	'mod+x': 'edit.cut',
	'mod+v': 'edit.paste',
	'mod+arrowup': 'edit.transposeUp',
	'mod+arrowdown': 'edit.transposeDown',
	'alt+arrowleft': 'edit.nudgeLeft',
	'alt+arrowright': 'edit.nudgeRight',
	'mod+q': 'edit.quantise',
	'mod+,': 'app.preferences',
	'alt+1': 'tool.default',
	'alt+2': 'tool.select',
	'alt+3': 'tool.eraser',
	'alt+4': 'tool.brush',
	'alt+5': 'tool.performance',
	delete: 'edit.delete',
	backspace: 'edit.delete',
	// The roll takes Space while the canvas has focus, where it is the pan modifier.
	space: 'transport.toggle',
	'shift+space': 'transport.stop',
	home: 'transport.seekStart',
	end: 'transport.seekEnd',
	l: 'transport.toggleLoop',
	escape: 'transport.stop',
	'mod+=': 'view.zoomIn',
	'mod+-': 'view.zoomOut',
	f: 'view.fit',
};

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
		const command = BINDINGS[combo(event)];
		if (!command) return;
		event.preventDefault();
		runCommand(command);
	};
	window.addEventListener('keydown', onKeyDown);
	return () => window.removeEventListener('keydown', onKeyDown);
}

/** Shortcut list for the help dialog, resolved through the active locale. */
export function bindingList(): { combo: string; command: string }[] {
	return Object.entries(BINDINGS).map(([comboKey, command]) => ({ combo: comboKey, command }));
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
	delete: 'Del',
	backspace: '⌫',
	home: 'Home',
	end: 'End',
};

/** The keys a combo is drawn with in menus and the shortcut dialog. */
export function comboLabel(combo: string): string {
	const parts = combo.split('+');
	const key = parts.pop() ?? '';
	const labels = parts.map((part) => MODIFIER_LABELS[part] ?? part);
	labels.push(KEY_LABELS[key] ?? key.toUpperCase());
	return labels.join(' ');
}
