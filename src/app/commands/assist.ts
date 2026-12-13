/**
 * Commands for the creative-assist panel and the four operations behind its settings dialogs.
 *
 * The panel is a session surface: `assist.open` and `assist.close` only move its visibility, while
 * the four operation commands open the dialog that edits the hidden parameters. Applying a dialog
 * runs the matching `apply*` function, which builds one batch of edit ops and commits it once, so a
 * sustain fill of two hundred notes, a trim and a pitch shift are each a single undo step.
 *
 * Commands read the song, the selection and the assist settings when they run; they never capture
 * any of them, so a stale dialog cannot write a revision the user has already replaced.
 */

import { signal } from '@preact/signals';
import {
	arpeggioOps,
	clearSustainOps,
	pitchShiftOps,
	sustainFillOps,
	type FillEase,
	type FillVolumeMode,
	type PitchMode,
} from '@/core/edits/assist';
import { createLayer, createNote } from '@/core/song/song';
import type { Note } from '@/core/song/types';
import { commit, song } from '../store/document';
import { reconcileSelection, selectedNotes } from '../store/selection';
import { assistOpen, setAssistOpen } from '../store/assist';
import { toast } from '../store/ui';
import { defineCommands } from './index';

/** The four settings surfaces the panel opens. */
export type AssistDialogKind = 'sustain-fill' | 'clear-sustain' | 'pitch-shift' | 'arpeggio';

/** Which settings dialog is open, or `null`; the panel and the dialogs are one surface. */
export const assistDialog = signal<AssistDialogKind | null>(null);

/** Closes the panel and shows one settings dialog, as every 打开设置… button did. */
export function openAssistDialog(kind: AssistDialogKind): void {
	assistOpen.value = false;
	assistDialog.value = kind;
}

export function closeAssistDialog(): void {
	assistDialog.value = null;
}

export function openAssistPanel(): void {
	setAssistOpen(true);
}

export function closeAssistPanel(): void {
	setAssistOpen(false);
}

function selectedIds(): Set<number> {
	return new Set(selectedNotes.value);
}

/** Refuses an operation that has no usable selection, with the legacy wording. */
function requireSelection(minimum: number, message: string): boolean {
	if (selectedNotes.value.size >= minimum) return true;
	toast(message, 'error');
	return false;
}

export interface SustainFillSettings {
	interval: number;
	gap: number;
	volumeMode: FillVolumeMode;
	ease: FillEase;
	minVelocity: number;
}

/** Fills the selection with sustain notes as one undo step and answers how many were added. */
export function applySustainFill(settings: SustainFillSettings): number {
	const ids = selectedIds();
	if (ids.size < 2) return 0;
	const result = sustainFillOps(
		song.value,
		ids,
		{ ...settings, ticksPerSecond: song.value.tempo },
		createNote,
	);
	if (result.added === 0) {
		toast('没有添加任何音符 (可能选中区间已满)', 'info');
		return 0;
	}
	commit(result.ops);
	return result.added;
}

/** Keeps the first `keep` notes of each consecutive same-pitch run, as one undo step. */
export function applyClearSustain(keep: number): number {
	const ids = selectedIds();
	if (ids.size === 0) return 0;
	const result = clearSustainOps(song.value, ids, keep);
	if (result.removed === 0) return 0;
	commit(result.ops);
	reconcileSelection();
	return result.removed;
}

/** Shifts the selection by semitones or octaves as one undo step. */
export function applyPitchShift(mode: PitchMode, value: number): number {
	const ids = selectedIds();
	if (ids.size === 0) return 0;
	const result = pitchShiftOps(song.value, ids, mode, value);
	if (result.shifted === 0) return 0;
	commit(result.ops);
	return result.shifted;
}

/** Distributes the selected notes over the pattern's layers as one undo step. */
export function applyArpeggioTracks(pattern: readonly number[] | string): number {
	const ids = selectedIds();
	if (ids.size === 0) return 0;
	const steps = typeof pattern === 'string'
		? pattern.split('|').map((part) => Number.parseInt(part.trim(), 10))
		: pattern.map((value) => Math.round(value));
	const positive = steps.filter((value) => Number.isFinite(value) && value > 0);
	if (positive.length === 0) {
		toast('规律格式错误，请使用“|”分隔正整数，例如 1|2|1|3。', 'error');
		return 0;
	}
	const result = arpeggioOps(song.value, ids, positive, createLayer);
	if (result.ops.length === 0) return 0;
	commit(result.ops);
	return result.moved;
}

/** The selected notes in document order, for a dialog that describes what it will process. */
export function selectedNoteList(): Note[] {
	const ids = selectedIds();
	return song.value.notes.filter((note) => ids.has(note.id));
}

export function registerAssistCommands(): void {
	defineCommands([
		{
			id: 'assist.open',
			labelKey: '创作辅助',
			run: openAssistPanel,
		},
		{
			id: 'assist.close',
			labelKey: '关闭创作辅助',
			run: closeAssistPanel,
		},
		{
			id: 'assist.sustainFill',
			labelKey: '延音填充',
			run: () => {
				if (requireSelection(2, '请先框选至少 2 个音符，再使用延音填充。')) {
					openAssistDialog('sustain-fill');
				}
			},
			enabled: () => song.value.notes.length > 0,
		},
		{
			id: 'assist.clearSustain',
			labelKey: '清除延音',
			run: () => {
				if (requireSelection(1, '请先框选至少 1 个音符，再使用清除延音。')) {
					openAssistDialog('clear-sustain');
				}
			},
			enabled: () => song.value.notes.length > 0,
		},
		{
			id: 'assist.pitchShift',
			labelKey: '音调偏移',
			run: () => {
				if (requireSelection(1, '请先选择要偏移的音符')) {
					openAssistDialog('pitch-shift');
				}
			},
			enabled: () => song.value.notes.length > 0,
		},
		{
			id: 'assist.arpeggio',
			labelKey: '上下起伏',
			run: () => {
				if (requireSelection(1, '请先在钢琴卷帘上选择至少 1 个音符再使用上下起伏。')) {
					openAssistDialog('arpeggio');
				}
			},
			enabled: () => song.value.notes.length > 0,
		},
	]);
}

/** `assist.sustainFill` and friends open dialogs; the panel also toggles through this one call. */
export function toggleAssist(): void {
	if (assistOpen.value) closeAssistPanel();
	else openAssistPanel();
}
