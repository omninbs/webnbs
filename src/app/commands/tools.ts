/**
 * Commands for the pointer tool, so the tool switch is a command like every other control.
 *
 * The tool is session state: choosing one edits nothing and never enters the undo history. The
 * status-bar switch, the keymap and the canvas cursors all read the same signal, so a shortcut and
 * a button can never disagree about which tool is active.
 */

import { setTool, type Tool } from '../store/tool';
import { defineCommands } from './index';

const TOOLS: readonly { tool: Tool; id: string; label: string }[] = [
	{ tool: 'default', id: 'tool.default', label: '默认工具' },
	{ tool: 'select', id: 'tool.select', label: '选择工具' },
	{ tool: 'eraser', id: 'tool.eraser', label: '橡皮擦' },
	{ tool: 'brush', id: 'tool.brush', label: '画笔' },
	{ tool: 'performance', id: 'tool.performance', label: '演奏模式' },
];

export function registerToolCommands(): void {
	defineCommands(
		TOOLS.map(({ tool, id, label }) => ({
			id,
			labelKey: label,
			run: () => setTool(tool),
		})),
	);
}
