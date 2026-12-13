/**
 * The floating tool bar over the canvas, plus the voice counter that sits above it.
 *
 * Five tools, in the previous editor's order and with its icons, because the pointer behaviour each
 * one selects is that editor's pointer behaviour. The active tool is a store value, so the bar is a
 * projection and a keyboard shortcut lights the same button a click does.
 */

import { setTool, tool, type Tool } from '@/app/store/tool';
import { t } from '@/app/i18n';

interface ToolEntry {
	tool: Tool;
	icon: string;
	label: string;
	shortcut: string;
}

const TOOL_ENTRIES: readonly ToolEntry[] = [
	{ tool: 'default', icon: 'fa-arrow-pointer', label: '默认工具', shortcut: 'Alt+1' },
	{ tool: 'select', icon: 'fa-vector-square', label: '选择工具', shortcut: 'Alt+2' },
	{ tool: 'eraser', icon: 'fa-eraser', label: '橡皮擦', shortcut: 'Alt+3' },
	{ tool: 'brush', icon: 'fa-paintbrush', label: '画笔', shortcut: 'Alt+4' },
	{ tool: 'performance', icon: 'fa-music', label: '演奏模式', shortcut: 'Alt+5' },
];

export function CanvasToolBar() {
	return (
		<div class="tool-bar" id="tool-bar">
			{TOOL_ENTRIES.map((entry) => (
				<button
					key={entry.tool}
					class={`tool-btn${entry.tool === tool.value ? ' active' : ''}`}
					data-tool={entry.tool}
					title={`${t(entry.label)} (${entry.shortcut})`}
					onClick={() => setTool(entry.tool)}
				>
					<i class={`fa-solid ${entry.icon}`} />
				</button>
			))}
		</div>
	);
}
