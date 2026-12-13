/**
 * Which pointer tool the editor uses: place notes, select them, erase them, paint a stroke or play
 * the keyboard.
 *
 * The tool is a session preference, not part of the song or the undo history, so switching tools
 * never edits anything. The names are the previous editor's, so its stylesheet, its canvas hit
 * tests and the tool bar all speak of the same five tools.
 */

import { signal } from '@preact/signals';

export type Tool = 'default' | 'select' | 'eraser' | 'brush' | 'performance';

/** Tool tab order, matching the tool bar and the Alt+1…5 bindings. */
export const TOOLS: readonly Tool[] = ['default', 'select', 'eraser', 'brush', 'performance'];

export const tool = signal<Tool>('default');

export function setTool(next: Tool): void {
	tool.value = next;
}
