/**
 * Commands for the pointer tool, so the tool switch is a command like every other control.
 *
 * The tool is session state: choosing one edits nothing and never enters the undo history. The
 * status-bar switch, the keymap and the canvas cursors all read the same signal, so a shortcut and
 * a button can never disagree about which tool is active.
 */

import { setTool, type Tool } from '../store/tool';
import type { IconName } from '../icons';
import type { TextKey } from '../i18n';
import { defineCommands } from './index';

const TOOLS: readonly { tool: Tool; id: string; label: TextKey; icon: IconName }[] = [
	{ tool: 'default', id: 'tool.default', label: 'tool.default', icon: 'MousePointer2' },
	{ tool: 'select', id: 'tool.select', label: 'tool.select', icon: 'VectorSquare' },
	{ tool: 'eraser', id: 'tool.eraser', label: 'tool.eraser', icon: 'Eraser' },
	{ tool: 'brush', id: 'tool.brush', label: 'tool.brush', icon: 'Paintbrush' },
	{ tool: 'performance', id: 'tool.performance', label: 'tool.performance', icon: 'Piano' },
];

export function registerToolCommands(): void {
	defineCommands(
		TOOLS.map(({ tool, id, label, icon }) => ({
			id,
			labelKey: label,
			run: () => setTool(tool),
			hint: { icon },
		})),
	);
}
