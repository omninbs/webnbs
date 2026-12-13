/**
 * Commands for the stored files behind the history submenu, and for saving the whole session.
 *
 * A stored row is addressed by the submenu through `selectHistoryFile`, because a command carries no
 * argument; `history.load` and `history.delete` then act on that row exactly as the segment commands
 * act on the window under the playhead. Loading opens the file in a tab of its own, so the document
 * on screen is captured into its tab first and nothing is discarded. Renaming a row stays in the
 * submenu, where the typed name exists and a command argument could not.
 *
 * Saving all writes every open tab to local storage, which is the previous editor's "save all
 * files": one metadata row in `nbs_history` per file, and that file's body under `nbs_file_<id>`.
 */

import { frameSong } from '../follow';
import { t } from '../i18n';
import {
	deleteStored,
	openStored,
	recentDocuments,
	saveAllDocuments,
	type StoredDocument,
} from '../store/documents';
import { openDialog, toast } from '../store/ui';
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

/** Opens the picked stored file in its own tab; a body that is gone only reports. */
function loadHistoryFile(): void {
	const entry = selectedEntry();
	if (!entry) {
		toast(t('无法加载文件'), 'error');
		return;
	}
	if (!openStored(entry.id)) {
		toast(t('文件数据不存在，可能已被清理'), 'error');
		return;
	}
	frameSong();
	toast(`${t('已加载')}: ${entry.name}`, 'success');
}

/** Asks before dropping the picked file, then removes its metadata row and its body. */
function deleteHistoryFile(): void {
	const entry = selectedEntry();
	if (!entry) return;
	openDialog('confirm', {
		title: t('删除'),
		body: t('删除历史文件「{name}」？', { name: entry.name }),
		confirmLabel: t('删除'),
		onConfirm: () => {
			if (!deleteStored(entry.id)) {
				toast(`${t('删除失败')}: ${entry.name}`, 'error');
				return;
			}
			selection = null;
			toast(`${t('已删除')}: ${entry.name}`, 'success');
		},
	});
}

/** Writes every tab into its stored file and reports how many of them now own one. */
function saveAllFiles(): void {
	const { saved, total } = saveAllDocuments();
	toast(`${t('保存成功')} ${saved} / ${total}`, 'success');
}

/** The command ids and labels the file menu, the palette and the keymap may name. */
export function registerHistoryCommands(): void {
	defineCommands([
		{ id: 'file.saveAll', labelKey: '保存全部文件', run: saveAllFiles },
		{
			id: 'history.load',
			labelKey: '加载',
			run: loadHistoryFile,
			enabled: () => selection !== null,
		},
		{
			id: 'history.delete',
			labelKey: '删除',
			run: deleteHistoryFile,
			enabled: () => selection !== null,
		},
	]);
}
