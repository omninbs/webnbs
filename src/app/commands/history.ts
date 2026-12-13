/**
 * Commands for the stored files behind the history submenu.
 *
 * A stored row is addressed by the submenu through `selectHistoryFile`, because a command carries no
 * argument; `history.load` and `history.delete` then act on that row. Loading replaces the open
 * document, so it asks first when the document on screen holds unsaved edits. Renaming a row stays in
 * the submenu, where the typed name exists and a command argument could not.
 *
 * A stored file is one metadata row in `nbs_history` and that file's body under `nbs_file_<id>`;
 * `app/store/documents.ts` is the only module that reads or writes either key.
 */

import { frameSong } from '../follow';
import { t } from '../i18n';
import {
	deleteStored,
	openStored,
	recentDocuments,
	type StoredDocument,
} from '../store/documents';
import { openDialog, toast } from '../store/ui';
import { guardDiscard } from './actions';
import { defineCommands } from './index';

/** The stored row the two history commands act on; `null` until the submenu picks one. */
let selection: string | null = null;

/** Points the history commands at one stored row; the submenu calls this before running one. */
export function selectHistoryFile(id: string | null): void {
	selection = id;
}

/** The picked row as the index holds it now, or `null` after it was deleted elsewhere. */
function selectedEntry(): StoredDocument | null {
	if (selection === null) return null;
	return recentDocuments().find((entry) => entry.id === selection) ?? null;
}

/** Loads the picked stored file as the open document; a body that is gone only reports. */
function loadHistoryFile(): void {
	const entry = selectedEntry();
	if (!entry) {
		toast(t('history.couldNotLoadFile'), 'error');
		return;
	}
	guardDiscard(() => {
		if (!openStored(entry.id)) {
			toast(t('history.fileDataDoesNot'), 'error');
			return;
		}
		frameSong();
		toast(`${t('history.loaded')}: ${entry.name}`, 'success');
	});
}

/** Asks before dropping the picked file, then removes its metadata row and its body. */
function deleteHistoryFile(): void {
	const entry = selectedEntry();
	if (!entry) return;
	openDialog('confirm', {
		title: t('common.delete'),
		body: t('history.deleteConfirm', { name: entry.name }),
		confirmLabel: t('common.delete'),
		onConfirm: () => {
			if (!deleteStored(entry.id)) {
				toast(`${t('history.deleteFailed')}: ${entry.name}`, 'error');
				return;
			}
			selection = null;
			toast(`${t('history.deleted')}: ${entry.name}`, 'success');
		},
	});
}

/** The command ids and labels the file menu, the palette and the keymap may name. */
export function registerHistoryCommands(): void {
	defineCommands([
		{
			id: 'history.load',
			labelKey: 'history.load',
			run: loadHistoryFile,
			enabled: () => selection !== null,
		},
		{
			id: 'history.delete',
			labelKey: 'common.delete',
			run: deleteHistoryFile,
			enabled: () => selection !== null,
		},
	]);
}
