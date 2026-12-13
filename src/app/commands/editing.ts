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
import type { Note, Song } from '@/core/song/types';
import { TICKS_PER_BEAT } from '@/core/song/time';
import { copySelection, cutSelection, hasClipboard, pasteSelection } from '../editing/clipboard';
import { survivingIds } from '../editing/selection';
import { dropDuplicates, nudge, quantise, scaleVelocity, transpose } from '../editing/transform';
import { commit, song } from '../store/document';
import { activeLayer, clearSelection, selectedNotes, setSelection } from '../store/selection';
import { position } from '../store/transport';
import { defineCommands, type Command } from './index';

/** Grid the quantise command snaps to: half a beat, the finest grid a phrase usually needs. */
const QUANTISE_STEP = TICKS_PER_BEAT / 2;

/** One semitone per transpose, and the factor a velocity step multiplies by. */
const SEMITONE = 1;
const VELOCITY_FACTOR = 1.25;

function selectedIn(source: Song): Note[] {
	const ids = selectedNotes.value;
	return source.notes.filter((note) => ids.has(note.id));
}

function commitOps(ops: readonly EditOp[]): void {
	for (const op of ops) commit(op);
}

export function registerEditingCommands(): void {
	const hasSelection = (): boolean => selectedNotes.value.size > 0;
	const commands: Command[] = [
		{
			id: 'edit.copy',
			labelKey: 'menu.edit.copy',
			run: () => copySelection(song.value, selectedNotes.value),
			enabled: hasSelection,
		},
		{
			id: 'edit.cut',
			labelKey: 'menu.edit.cut',
			run() {
				commitOps(cutSelection(song.value, selectedNotes.value));
				clearSelection();
			},
			enabled: hasSelection,
		},
		{
			id: 'edit.paste',
			labelKey: 'menu.edit.paste',
			run() {
				const pasted = pasteSelection(song.value, { tick: position.value, layer: activeLayer.value });
				// A paste that replaces occupied slots is one gesture, so it is one undo step.
				commit(pasted.ops);
				setSelection(new Set(pasted.notes.map((note) => note.id)));
			},
			enabled: hasClipboard,
		},
		{
			id: 'edit.transposeUp',
			labelKey: 'menu.edit.transposeUp',
			run: () => commitOps(transpose(selectedIn(song.value), SEMITONE)),
			enabled: hasSelection,
		},
		{
			id: 'edit.transposeDown',
			labelKey: 'menu.edit.transposeDown',
			run: () => commitOps(transpose(selectedIn(song.value), -SEMITONE)),
			enabled: hasSelection,
		},
		{
			id: 'edit.nudgeLeft',
			labelKey: 'menu.edit.nudgeLeft',
			run: () => commitOps(nudge(selectedIn(song.value), -1, 0)),
			enabled: hasSelection,
		},
		{
			id: 'edit.nudgeRight',
			labelKey: 'menu.edit.nudgeRight',
			run: () => commitOps(nudge(selectedIn(song.value), 1, 0)),
			enabled: hasSelection,
		},
		{
			id: 'edit.quantise',
			labelKey: 'menu.edit.quantise',
			run: () => commitOps(quantise(selectedIn(song.value), QUANTISE_STEP)),
			enabled: hasSelection,
		},
		{
			id: 'edit.velocityUp',
			labelKey: 'menu.edit.velocityUp',
			run: () => commitOps(scaleVelocity(selectedIn(song.value), VELOCITY_FACTOR)),
			enabled: hasSelection,
		},
		{
			id: 'edit.velocityDown',
			labelKey: 'menu.edit.velocityDown',
			run: () => commitOps(scaleVelocity(selectedIn(song.value), 1 / VELOCITY_FACTOR)),
			enabled: hasSelection,
		},
		{
			id: 'edit.deleteDuplicates',
			labelKey: 'menu.edit.deleteDuplicates',
			run() {
				commitOps(dropDuplicates(song.value));
				setSelection(survivingIds(song.value, selectedNotes.value));
			},
			enabled: () => dropDuplicates(song.value).length > 0,
		},
	];
	defineCommands(commands);
}
