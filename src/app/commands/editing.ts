/**
 * Editing commands: clipboard, pitch, timing, dynamics and cleanup.
 *
 * Each command is a thin translation of the current selection into the ops a pure edit path
 * returns, so a menu entry, a shortcut and a palette row all run the same code and commit one
 * undo step per gesture.
 *
 * Registration is all this module does; the shell decides when to call it and which key or menu
 * entry reaches which command.
 */

import type { EditOp } from '@/core/edit/ops';
import { TICKS_PER_BEAT } from '@/core/music';
import { copySelection, cutSelection, hasClipboard, pasteSelection } from '../editing/clipboard';
import { auditionSelectionAnchor, selectedNotesInScope } from '../editing/notes';
import { survivingIds } from '../editing/selection';
import { dropDuplicates, nudge, quantise, scaleVelocity, transpose } from '../editing/transform';
import { commit, song } from '../store/document';
import { activeTrack, clearSelection, selectedNotes, setSelection } from '../store/selection';
import { position } from '../store/transport';
import { t } from '../i18n';
import { defineCommands, type Command } from './index';

/** Grid the quantise command snaps to: half a beat, the finest grid a phrase usually needs. */
const QUANTISE_STEP = TICKS_PER_BEAT / 2;

/** One semitone per transpose, and the factor a velocity step multiplies by. */
const SEMITONE = 1;
const VELOCITY_FACTOR = 1.25;

function commitOps(ops: readonly EditOp[]): void {
	if (ops.length > 0) commit(ops);
}

export function registerEditingCommands(): void {
	const hasSelection = (): boolean => selectedNotesInScope(song.value).length > 0;
	const commands: Command[] = [
		{
			id: 'edit.copy',
			labelKey: 'menu.edit.copy',
			run: () => copySelection(song.value, new Set(selectedNotesInScope(song.value).map((note) => note.id))),
			enabled: hasSelection,
			blockedKey: 'hint.noSelection',
			hint: { icon: 'Copy' },
			subject: 'focus',
		},
		{
			id: 'edit.cut',
			labelKey: 'menu.edit.cut',
			run() {
				const ids = new Set(selectedNotesInScope(song.value).map((note) => note.id));
				commitOps(cutSelection(song.value, ids));
				clearSelection();
			},
			enabled: hasSelection,
			blockedKey: 'hint.noSelection',
			hint: { icon: 'Scissors' },
			subject: 'focus',
		},
		{
			id: 'edit.paste',
			labelKey: 'menu.edit.paste',
			run() {
				const pasted = pasteSelection(song.value, { tick: position.value, track: activeTrack.value });
				// A paste that replaces occupied slots is one gesture, so it is one undo step.
				commit(pasted.ops);
				setSelection(new Set(pasted.notes.map((note) => note.id)));
			},
			enabled: hasClipboard,
			blockedKey: 'hint.clipboardEmpty',
			hint: { icon: 'ClipboardPaste' },
			subject: 'focus',
		},
		{
			id: 'edit.transposeUp',
			labelKey: 'menu.edit.transposeUp',
			run() {
				const ops = transpose(selectedNotesInScope(song.value), SEMITONE);
				if (ops.length === 0) return;
				commitOps(ops);
				auditionSelectionAnchor();
			},
			enabled: hasSelection,
			blockedKey: 'hint.noSelection',
			hint: {
				icon: 'ArrowUp',
				value: () => ({ text: `+${SEMITONE}`, tone: 'increase' }),
			},
			subject: 'focus',
		},
		{
			id: 'edit.transposeDown',
			labelKey: 'menu.edit.transposeDown',
			run() {
				const ops = transpose(selectedNotesInScope(song.value), -SEMITONE);
				if (ops.length === 0) return;
				commitOps(ops);
				auditionSelectionAnchor();
			},
			enabled: hasSelection,
			blockedKey: 'hint.noSelection',
			hint: {
				icon: 'ArrowDown',
				value: () => ({ text: `-${SEMITONE}`, tone: 'decrease' }),
			},
			subject: 'focus',
		},
		{
			id: 'edit.nudgeLeft',
			labelKey: 'menu.edit.nudgeLeft',
			run: () => commitOps(nudge(selectedNotesInScope(song.value), -1, 0)),
			enabled: hasSelection,
			blockedKey: 'hint.noSelection',
			hint: {
				icon: 'ArrowLeft',
				value: () => ({ text: `-1 ${t('hint.tickUnit')}`, tone: 'decrease' }),
			},
			subject: 'focus',
		},
		{
			id: 'edit.nudgeRight',
			labelKey: 'menu.edit.nudgeRight',
			run: () => commitOps(nudge(selectedNotesInScope(song.value), 1, 0)),
			enabled: hasSelection,
			blockedKey: 'hint.noSelection',
			hint: {
				icon: 'ArrowRight',
				value: () => ({ text: `+1 ${t('hint.tickUnit')}`, tone: 'increase' }),
			},
			subject: 'focus',
		},
		{
			id: 'edit.quantise',
			labelKey: 'menu.edit.quantise',
			run: () => commitOps(quantise(selectedNotesInScope(song.value), QUANTISE_STEP)),
			enabled: hasSelection,
			blockedKey: 'hint.noSelection',
			hint: {
				icon: 'Magnet',
				value: () => ({ text: `${QUANTISE_STEP} ${t('hint.tickUnit')}`, tone: 'normal' }),
			},
			subject: 'focus',
		},
		{
			id: 'edit.velocityUp',
			labelKey: 'menu.edit.velocityUp',
			run: () => commitOps(scaleVelocity(selectedNotesInScope(song.value), VELOCITY_FACTOR)),
			enabled: hasSelection,
			blockedKey: 'hint.noSelection',
			hint: {
				icon: 'Volume2',
				value: () => ({ text: `×${VELOCITY_FACTOR}`, tone: 'increase' }),
			},
			subject: 'focus',
		},
		{
			id: 'edit.velocityDown',
			labelKey: 'menu.edit.velocityDown',
			run: () => commitOps(scaleVelocity(selectedNotesInScope(song.value), 1 / VELOCITY_FACTOR)),
			enabled: hasSelection,
			blockedKey: 'hint.noSelection',
			hint: {
				icon: 'Volume1',
				value: () => ({ text: `×${1 / VELOCITY_FACTOR}`, tone: 'decrease' }),
			},
			subject: 'focus',
		},
		{
			id: 'edit.deleteDuplicates',
			labelKey: 'menu.edit.deleteDuplicates',
			run() {
				commitOps(dropDuplicates(song.value));
				setSelection(survivingIds(song.value, selectedNotes.value));
			},
			enabled: () => dropDuplicates(song.value).length > 0,
			blockedKey: 'hint.noChange',
			hint: { icon: 'CopyX' },
			subject: 'focus',
		},
	];
	defineCommands(commands);
}
