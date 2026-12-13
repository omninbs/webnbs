/**
 * The floating tool bar over the canvas, plus the voice counter that sits above it.
 *
 * Five tools, in the previous editor's order and with its icons, because the pointer behaviour each
 * one selects is that editor's pointer behaviour. The active tool is a store value, so the bar is a
 * projection and a keyboard shortcut lights the same button a click does.
 */

import { setTool, tool, type Tool } from '@/app/store/tool';
import { COMMAND_BINDINGS, formatBinding } from '@/app/keymap';
import { t } from '@/app/i18n';
import type { TextKey } from '@/app/i18n';

interface ToolEntry {
	tool: Tool;
	icon: string;
	label: TextKey;
	command: string;
}

const TOOL_ENTRIES: readonly ToolEntry[] = [
	{ tool: 'default', icon: 'fa-arrow-pointer', label: 'tool.default', command: 'tool.default' },
	{ tool: 'select', icon: 'fa-vector-square', label: 'tool.select', command: 'tool.select' },
	{ tool: 'eraser', icon: 'fa-eraser', label: 'tool.eraser', command: 'tool.eraser' },
	{ tool: 'brush', icon: 'fa-paintbrush', label: 'tool.brush', command: 'tool.brush' },
	{ tool: 'performance', icon: 'fa-music', label: 'tool.performance', command: 'tool.performance' },
];

export function CanvasToolBar() {
	return (
		<div class="tool-bar" id="tool-bar">
			{TOOL_ENTRIES.map((entry) => {
				const binding = COMMAND_BINDINGS[entry.command]?.[0];
				const label = t(entry.label);
				return (
					<button
						key={entry.tool}
						class={`tool-btn${entry.tool === tool.value ? ' active' : ''}`}
						data-tool={entry.tool}
						title={binding ? `${label} (${formatBinding(binding)})` : label}
						onClick={() => setTool(entry.tool)}
					>
						<i class={`fa-solid ${entry.icon}`} />
					</button>
				);
			})}
		</div>
	);
}
