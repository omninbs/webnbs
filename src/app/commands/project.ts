/**
 * Commands for the rsnbs project file, the format that carries what `.nbs` cannot.
 *
 * Opening a project replaces the document exactly as opening a `.nbs` does, so the two file kinds
 * differ only in what they can hold. Saving writes the open song plus the extras the document owns;
 * that is the same `extras` shape it has always written, and an undo of a lyric or segment edit
 * shows up in the file because both stores read the document's revision.
 *
 * `openExtras` keeps only what no store owns: the extras bag carries keys this build does not read,
 * and a save hands them back untouched, while lyrics and segments come from the document itself.
 */

import { parseProject, serializeProject } from '@/core/project/codec';
import { createProjectDocument, type ProjectExtras } from '@/core/project/format';
import { PROJECT_EXTENSION, downloadProject, pickProjectFile } from '@/engine/io/project';
import { fileName, loadDocument, song } from '../store/document';
import { frameSong } from '../follow';
import { adoptProjectLines, toProjectLyrics } from '../store/lyrics';
import { adoptProjectSegments, segments } from '../store/segments';
import { toast } from '../store/ui';
import { t } from '../i18n';
import { defineCommands } from './index';
import { guardDiscard } from './actions';

const NAME_SUFFIX = /\.(nbs|rsnbs|json)$/i;

let openExtras: ProjectExtras = { lyrics: [] };

/** The save name: the open file's stem with the project extension, never a doubled extension. */
function projectFileName(): string {
	const base = fileName.value ?? song.value.name;
	const stem = base.replace(NAME_SUFFIX, '');
	return `${stem || 'song'}${PROJECT_EXTENSION}`;
}

function saveProject(): void {
	const name = projectFileName();
	const extras: ProjectExtras = {
		...openExtras,
		lyrics: toProjectLyrics(),
		segments: [...segments.value],
	};
	downloadProject(serializeProject(createProjectDocument(song.value, extras)), name);
	toast(t('toast.saved', { name }), 'success');
}

async function openProject(): Promise<void> {
	const picked = await pickProjectFile();
	if (!picked) return;
	guardDiscard(() => openProjectText(picked.text, picked.name));
}

/** Loads a parsed project document, replacing the open one; shared by the picker and drag-drop. */
export function openProjectText(text: string, name: string): void {
	try {
		const { document, warnings } = parseProject(text);
		loadDocument(
			document.song,
			{
				lyrics: adoptProjectLines(document.extras.lyrics ?? []),
				segments: adoptProjectSegments(document.extras.segments ?? []),
			},
			name,
		);
		openExtras = document.extras;
		frameSong();
		toast(t('toast.opened', { name }), 'success');
		for (const warning of warnings.slice(0, 3)) console.info('rsnbs project:', warning);
	} catch (error) {
		console.error(error);
		toast(t('toast.openFailed', { name }), 'error');
	}
}

export function registerProjectCommands(): void {
	defineCommands([
		{ id: 'project.save', labelKey: 'menu.file.saveProject', run: saveProject },
		{ id: 'project.open', labelKey: 'menu.file.openProject', run: openProject },
	]);
}
