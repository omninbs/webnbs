/**
 * The floating tool bar over the canvas.
 *
 * Five tools, in the previous editor's order and with its icons, because the pointer behaviour each
 * one selects is that editor's pointer behaviour. The active tool is a store value, so the bar is a
 * projection and a keyboard shortcut lights the same button a click does.
 */

import { runCommand } from '@/app/commands';
import { tool, type Tool } from '@/app/store/tool';
import { COMMAND_BINDINGS, formatBinding } from '@/app/keymap';
import { t } from '@/app/i18n';
import type { TextKey } from '@/app/i18n';
import type { IconName } from '@/app/icons';
import { Icon } from '@/ui/primitives';

interface ToolEntry {
	tool: Tool;
	icon: IconName;
	label: TextKey;
	command: string;
}

const TOOL_ENTRIES: readonly ToolEntry[] = [
	{ tool: 'default', icon: 'MousePointer2', label: 'tool.default', command: 'tool.default' },
	{ tool: 'select', icon: 'VectorSquare', label: 'tool.select', command: 'tool.select' },
	{ tool: 'eraser', icon: 'Eraser', label: 'tool.eraser', command: 'tool.eraser' },
	{ tool: 'brush', icon: 'Paintbrush', label: 'tool.brush', command: 'tool.brush' },
	{ tool: 'performance', icon: 'Music', label: 'tool.performance', command: 'tool.performance' },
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
						onClick={() => runCommand(entry.command)}
					>
						<Icon name={entry.icon} />
					</button>
				);
			})}
		</div>
	);
}
