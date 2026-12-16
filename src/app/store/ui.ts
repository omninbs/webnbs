/**
 * Transient UI state: dialogs and toasts.
 *
 * Dialogs are a stack rather than a pile of booleans, so Escape always closes the topmost one and
 * a modal can open another modal without the two fighting over the backdrop. Everything here dies
 * with the tab; persisted preferences live in `preferences.ts`.
 */

import { signal } from '@preact/signals';

export interface DialogEntry {
	/** Stable id used for closing a specific dialog. */
	id: string;
	/** Renderer key resolved by the dialog host. */
	kind: string;
	/** Arbitrary payload for the renderer. */
	payload?: unknown;
}

export interface Toast {
	id: number;
	text: string;
	tone: 'info' | 'success' | 'error';
}

export const dialogs = signal<DialogEntry[]>([]);
export const toasts = signal<Toast[]>([]);

let toastId = 1;

export function openDialog(kind: string, payload?: unknown): string {
	const id = `${kind}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
	dialogs.value = [...dialogs.value, { id, kind, payload }];
	return id;
}

export function closeDialog(id?: string): void {
	const stack = dialogs.value;
	dialogs.value = id ? stack.filter((entry) => entry.id !== id) : stack.slice(0, -1);
}

export function toast(text: string, tone: Toast['tone'] = 'info', ms = 2600): void {
	const entry = { id: toastId++, text, tone };
	toasts.value = [...toasts.value, entry];
	setTimeout(() => {
		toasts.value = toasts.value.filter((item) => item.id !== entry.id);
	}, ms);
}
