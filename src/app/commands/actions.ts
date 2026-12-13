/**
 * The built-in command set: file, edit, view and transport actions.
 *
 * Each command is a thin translation from an intent to a store mutation or an engine call, which
 * keeps menus, shortcuts and the palette sharing one implementation per action.
 *
 * Commands read the current state when they run; they never capture a song or a selection.
 */

import { createLayer, contentLength, emptySong } from '@/core/song/song';
import { parseNbs, serializeNbs } from '@/core/nbs';
import { midiToSong, parseMidi, songToMidi, type MidiFile } from '@/core/midi';
import { importMidiFile, type MidiImportOptions } from '@/core/midi/import';
import type { Song } from '@/core/song/types';
import { exportSongToWav, wavBlob } from '@/engine/export';
import { downloadFile, pickFile, readFile } from '@/engine/io/files';
import { clearDraft } from '@/engine/io/storage';
import { addNoteAt, deleteNotes } from '../editing/notes';
import { pausePlayback, seekTo, startPlayback, stopPlayback } from '../playback';
import { frameSong, holdFollow } from '../follow';
import {
	canRedo,
	canUndo,
	commit,
	dirty,
	fileName,
	loadSong,
	markSaved,
	redo,
	song,
	undo,
} from '../store/document';
import { toggleFps } from '../store/fps';
import { saveDocumentToHistory } from '../store/documents';
import { selectedNotes, setActiveLayer, setSelection } from '../store/selection';
import { playing, position } from '../store/transport';
import { toast } from '../store/ui';
import { setCamera, camera, CAMERA_LIMITS } from '../store/viewport';
import { defineCommands, type Command } from './index';
import { t } from '../i18n';
import { openDialog } from '../store/ui';

/**
 * Runs `next` only when replacing the document costs nothing, and asks before dropping edits.
 *
 * Opening is destructive and undo cannot cross documents, so every path that loads one — picker,
 * drag and drop, project open — passes through this guard instead of deciding on its own.
 */
export function guardDiscard(next: () => void): void {
	if (!dirty.value) {
		next();
		return;
	}
	openDialog('confirm', {
		title: t('dialog.discard.title'),
		body: t('dialog.discard.body'),
		confirmLabel: t('dialog.discard.confirm'),
		onConfirm: next,
	});
}

function zoomBy(factor: number): void {
	const next = Math.min(
		CAMERA_LIMITS.maxPxPerTick,
		Math.max(CAMERA_LIMITS.minPxPerTick, camera.value.pxPerTick * factor),
	);
	holdFollow();
	setCamera({ pxPerTick: next });
}

async function openFile(): Promise<void> {
	const picked = await pickFile('.nbs,application/octet-stream');
	if (!picked) return;
	guardDiscard(() => {
		void applyNbsBytes(picked.bytes, picked.name);
	});
}

async function applyNbsBytes(bytes: Uint8Array, name: string): Promise<void> {
	try {
		loadSong(await parseNbs(bytes), name);
		frameSong();
		toast(t('toast.opened', { name }), 'success');
	} catch (error) {
		console.error(error);
		toast(t('toast.openFailed', { name }), 'error');
	}
}

/**
 * What the `midi-import` dialog receives: the file the picker read and the command that commits it.
 *
 * The dialog owns the choices; replacing the document stays in this module, so the surface never
 * has to know how an imported song becomes the open one.
 */
export interface MidiImportPayload {
	file: MidiFile;
	name: string;
	import(options: MidiImportOptions): void;
}

async function importMidi(): Promise<void> {
	const picked = await pickFile('.mid,.midi,audio/midi');
	if (!picked) return;
	let file: MidiFile;
	try {
		file = parseMidi(picked.bytes);
	} catch (error) {
		console.error(error);
		toast(t('toast.openFailed', { name: picked.name }), 'error');
		return;
	}
	const request = {
		file,
		name: picked.name,
		import: (options: MidiImportOptions) => applyMidiFile(file, picked.name, options),
	} satisfies MidiImportPayload;
	guardDiscard(() => openDialog('midi-import', request));
}

/** Loads a MIDI byte image as a song; the name becomes the suggested `.nbs` save name. */
export function applyMidiBytes(bytes: Uint8Array, name: string): void {
	try {
		const { song: imported, warnings } = midiToSong(bytes);
		finishMidiImport(imported, name, warnings);
	} catch (error) {
		console.error(error);
		toast(t('toast.openFailed', { name }), 'error');
	}
}

/** Loads one parsed MIDI file as the open song, replacing the document in a single revision. */
export function applyMidiFile(file: MidiFile, name: string, options: MidiImportOptions = {}): void {
	try {
		const { song: imported, warnings } = importMidiFile(file, options);
		finishMidiImport(imported, name, warnings);
	} catch (error) {
		console.error(error);
		toast(t('toast.openFailed', { name }), 'error');
	}
}

function finishMidiImport(imported: Song, name: string, warnings: readonly string[]): void {
	// Importing opens a new song, so the whole conversion is one document revision, never a stack of edits.
	loadSong(imported, name.replace(/\.(mid|midi)$/i, '.nbs'));
	frameSong();
	toast(t('toast.opened', { name }), 'success');
	for (const warning of warnings.slice(0, 3)) console.info('rsnbs midi:', warning);
}

function exportMidi(): void {
	try {
		downloadFile(songToMidi(song.value), `${song.value.name || 'song'}.mid`, 'audio/midi');
		toast(t('toast.exported', { name: 'MIDI' }), 'success');
	} catch (error) {
		console.error(error);
		toast(t('toast.exportFailed'), 'error');
	}
}

async function exportWav(): Promise<void> {
	toast(t('toast.rendering'));
	try {
		const bytes = await exportSongToWav(song.value);
		const blob = wavBlob(bytes);
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = `${song.value.name || 'song'}.wav`;
		anchor.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
		toast(t('toast.exported', { name: 'WAV' }), 'success');
	} catch (error) {
		console.error(error);
		toast(t('toast.exportFailed'), 'error');
	}
}

async function saveFile(): Promise<void> {
	const name = fileName.value ?? `${song.value.name || 'song'}.nbs`;
	// A note the format has no slot for is dropped by the writer; the console is where it is reported.
	const bytes = await serializeNbs(song.value, { onWarning: (message) => console.info('rsnbs nbs:', message) });
	downloadFile(bytes, name.endsWith('.nbs') ? name : `${name}.nbs`);
	// The file on disk is now the truth: the dirty mark clears and yesterday's draft stops competing.
	markSaved(name);
	// The stored copy the history submenu offers is the same revision the file just carried.
	saveDocumentToHistory();
	clearDraft();
	toast(t('toast.saved', { name }), 'success');
}

/** Opens a dropped file as if it had been picked from the menu, by extension. */
export async function openDroppedFile(file: File): Promise<void> {
	const { name, bytes } = await readFile(file);
	const lower = name.toLowerCase();
	if (lower.endsWith('.mid') || lower.endsWith('.midi')) {
		guardDiscard(() => applyMidiBytes(bytes, name));
		return;
	}
	if (lower.endsWith('.rsnbs')) {
		const { openProjectText } = await import('./project');
		guardDiscard(() => openProjectText(new TextDecoder().decode(bytes), name));
		return;
	}
	guardDiscard(() => void applyNbsBytes(bytes, name));
}

export function registerActions(): void {
	const commands: Command[] = [
		{
			id: 'file.new',
			labelKey: 'menu.file.new',
			run() {
				loadSong(emptySong());
				frameSong();
				toast(t('toast.newSong'));
			},
		},
		{ id: 'file.open', labelKey: 'menu.file.open', run: openFile },
		{ id: 'file.save', labelKey: 'menu.file.save', run: saveFile },
		{ id: 'file.importMidi', labelKey: 'menu.file.importMidi', run: importMidi },
		{ id: 'file.exportMidi', labelKey: 'menu.file.exportMidi', run: exportMidi },
		{ id: 'file.exportWav', labelKey: 'menu.file.exportWav', run: exportWav },
		{
			id: 'edit.undo',
			labelKey: 'menu.edit.undo',
			run: undo,
			enabled: () => canUndo.value,
		},
		{
			id: 'edit.redo',
			labelKey: 'menu.edit.redo',
			run: redo,
			enabled: () => canRedo.value,
		},
		{
			id: 'edit.delete',
			labelKey: 'menu.edit.delete',
			run: () => deleteNotes([...selectedNotes.value]),
			enabled: () => selectedNotes.value.size > 0,
		},
		{
			id: 'edit.selectAll',
			labelKey: 'menu.edit.selectAll',
			run: () => setSelection(song.value.notes.map((note) => note.id)),
		},
		{
			id: 'transport.toggle',
			labelKey: 'transport.play',
			run() {
				if (playing.value) pausePlayback();
				else startPlayback();
			},
		},
		{ id: 'transport.stop', labelKey: 'transport.stop', run: stopPlayback },
		{
			id: 'transport.seekStart',
			labelKey: 'transport.seekStart',
			run() {
				holdFollow();
				seekTo(0);
			},
		},
		{
			id: 'transport.seekEnd',
			labelKey: 'transport.seekEnd',
			run() {
				holdFollow();
				seekTo(contentLength(song.value));
			},
		},
		{
			id: 'transport.toggleLoop',
			labelKey: 'transport.loop',
			run() {
				// The document owns the loop switch, so toggling it is one undoable edit like any other.
				const loop = song.value.loop;
				commit({ kind: 'set-metadata', patch: { loop: { ...loop, enabled: !loop.enabled } } });
			},
		},
		{ id: 'view.zoomIn', labelKey: 'menu.view.zoomIn', run: () => zoomBy(1.25) },
		{ id: 'view.zoomOut', labelKey: 'menu.view.zoomOut', run: () => zoomBy(0.8) },
		{ id: 'view.fit', labelKey: 'menu.view.fit', run: frameSong },
		{ id: 'view.fps', labelKey: 'menu.view.fps', run: toggleFps },
		{
			id: 'note.add',
			labelKey: 'menu.edit.addNote',
			run: () => addNoteAt(position.value),
		},
		{
			id: 'layer.add',
			labelKey: 'panel.addLayer',
			run() {
				commit({ kind: 'set-layers', layers: [...song.value.layers, createLayer()] });
				setActiveLayer(song.value.layers.length - 1);
			},
		},
	];
	defineCommands(commands);
	void dirty;
}
