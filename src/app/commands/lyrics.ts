/**
 * Lyric commands: add a line at the playhead, delete or retime the picked one, and move the whole list
 * in and out of plain text.
 *
 * Every command that changes the list goes through `app/store/lyrics.ts`, which commits one document
 * operation, so an imported sheet or a retyped line undoes with the same Ctrl+Z as a note. Import and
 * export share the one text form in `core/lyrics`, so a sheet edited elsewhere comes back with its
 * times.
 *
 * The module registers on import, because the dock panel that runs these commands is the boot path
 * that names them; registering only there keeps the ids and the buttons from drifting apart.
 */

import { formatLyricsText, parseLyricsText } from '@/core/lyrics';
import { contentLength } from '@/core/song/song';
import { downloadFile, pickFile } from '@/engine/io/files';
import { t } from '../i18n';
import { song } from '../store/document';
import {
	addLyricAt,
	deleteSelectedLyric,
	lyrics,
	retimeSelectedLyric,
	selectedLyric,
	setLyrics,
} from '../store/lyrics';
import { toast } from '../store/ui';
import { position } from '../store/transport';
import { defineCommands } from './index';

const TEXT_ACCEPT = '.txt,text/plain';
const TEXT_MIME = 'text/plain';
const NAME_SUFFIX = /\.(nbs|rsnbs|json|txt)$/i;

/** The export name: the open song's stem with a lyric suffix, never a doubled extension. */
function textFileName(): string {
	const stem = (song.value.name || 'song').replace(NAME_SUFFIX, '');
	return `${stem}-lyrics.txt`;
}

function addAtPlayhead(): void {
	addLyricAt(position.value);
}

function retimeToPlayhead(): void {
	retimeSelectedLyric(position.value);
}

/** Writes every line as a timestamped text file, so a subtitle tool can read the timing back. */
function exportText(): void {
	if (lyrics.value.length === 0) {
		toast(t('toast.lyricsEmpty'));
		return;
	}
	const text = `${formatLyricsText(lyrics.value, song.value.tempo)}\n`;
	downloadFile(new TextEncoder().encode(text), textFileName(), TEXT_MIME);
	toast(t('toast.lyricsExported', { count: lyrics.value.length }), 'success');
}

/** Replaces the list with a text file: stamped lines keep their time, bare ones spread over the song. */
async function importText(): Promise<void> {
	const picked = await pickFile(TEXT_ACCEPT);
	if (!picked) return;
	const text = new TextDecoder().decode(picked.bytes);
	setLyrics(parseLyricsText(text, { tempo: song.value.tempo, span: contentLength(song.value) }));
	toast(t('toast.lyricsImported', { count: lyrics.value.length }), 'success');
}

function hasSelection(): boolean {
	return selectedLyric.value !== null;
}

export function registerLyricsCommands(): void {
	defineCommands([
		{ id: 'lyrics.add', labelKey: 'lyrics.add', run: addAtPlayhead },
		{ id: 'lyrics.delete', labelKey: 'lyrics.delete', run: deleteSelectedLyric, enabled: hasSelection },
		{ id: 'lyrics.retime', labelKey: 'lyrics.retime', run: retimeToPlayhead, enabled: hasSelection },
		{ id: 'lyrics.import', labelKey: 'lyrics.import', run: importText },
		{
			id: 'lyrics.export',
			labelKey: 'lyrics.export',
			run: exportText,
			enabled: () => lyrics.value.length > 0,
		},
	]);
}

registerLyricsCommands();
