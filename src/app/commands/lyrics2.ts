/**
 * Lyric lane and clip commands: the extra rows, the clip under the playhead and the JSON door.
 *
 * Everything a clip command changes goes through `app/store/lyrics.ts`, which commits one document
 * revision, so a clip edit, a quick-add batch or a JSON import undoes like any other edit. The
 * dialog itself is opened by kind; this module knows no UI component, which keeps the command layer
 * free of presentation.
 *
 * The JSON file is the reference build's `lyrics.json` shape through `core/project/json-io.ts`:
 * lanes keep their names and placement, clips keep their lane, start, length and words.
 */

import { settledText } from '@/core/lyrics';
import {
	buildLyricsJson,
	parseLyricsJson,
	writeJsonText,
} from '@/core/project/json-io';
import { downloadFile, pickFile } from '@/engine/io/files';
import { t } from '../i18n';
import { fileName, song } from '../store/document';
import {
	addLyricClipAt,
	addLyricLane,
	adoptLyricsJson,
	deleteLyricClipById,
	lyricClipAtPlayhead,
	lyricClips,
	lyricLanesForFile,
	selectedLyric,
	selectedLyricLane,
} from '../store/lyrics';
import { position } from '../store/transport';
import { openDialog, toast } from '../store/ui';
import { defineCommands } from './index';

const JSON_ACCEPT = '.json,application/json';
const JSON_MIME = 'application/json';
const NAME_SUFFIX = /\.(nbs|wnbs|mnb|json|txt)$/i;

/** The export name: the open song's stem with a lyric suffix, never a doubled extension. */
function jsonFileName(): string {
	const base = fileName.value ?? song.value.name ?? 'song';
	const stem = base.replace(NAME_SUFFIX, '');
	return `${stem || 'song'}-lyrics.json`;
}

/** Adds one empty lane; the store reports the ceiling with `-1`. */
function addLane(): void {
	if (addLyricLane() < 0) toast(t('lyrics.lyricLaneLimitReached'));
}

/** Adds an empty clip on the picked lane at the playhead, creating the first lane if needed. */
function addClipAtPlayhead(): void {
	if (!addLyricClipAt(position.value)) toast(t('lyrics.addALyricLane'));
}

/** Opens the quick-add surface; it reads the selection and the picked lane from the stores. */
function quickAdd(): void {
	openDialog('lyrics-quick', { lane: selectedLyricLane.value });
}

/** Drops the picked clip, or the one under the playhead when nothing is picked. */
function deleteClip(): void {
	const id = selectedLyric.value ?? lyricClipAtPlayhead.value?.id ?? null;
	if (id === null) {
		toast(t('lyrics.selectALyricClip'));
		return;
	}
	deleteLyricClipById(id);
}

/** Writes every lane and clip as a single `lyrics.json` file. */
export function exportLyricsMetadata(): void {
	if (lyricClips.value.length === 0) {
		toast(t('lyrics.noLyricsToExport'));
		return;
	}
	const lines = lyricClips.value.map((clip) => ({
		tick: clip.tick,
		text: settledText(clip.text),
		duration: clip.duration,
		lane: clip.lane,
	}));
	const payload = buildLyricsJson(lines, {
		tempo: song.value.tempo,
		laneOf: (line) => laneOf(line),
		lanes: lyricLanesForFile(),
	});
	downloadFile(
		new TextEncoder().encode(writeJsonText(payload)),
		jsonFileName(),
		JSON_MIME,
	);
	toast(t('lyrics.lyricMetadataExported'), 'success');
}

/** The lane a written line came from; `buildLyricsJson` only gives back the line values. */
function laneOf(line: { tick: number; text: string; duration: number }): number {
	const located = line as { lane?: number };
	return typeof located.lane === 'number' ? located.lane : 0;
}

/** Reads a `lyrics.json` file and replaces the open clips, asking first when there are any. */
async function importJson(): Promise<void> {
	const picked = await pickFile(JSON_ACCEPT);
	if (!picked) return;
	let read: ReturnType<typeof parseLyricsJson>;
	try {
		read = parseLyricsJson(new TextDecoder().decode(picked.bytes));
	} catch (error) {
		console.error(error);
		toast(t('lyrics.lyricsImportFailed'), 'error');
		return;
	}
	if (read.entries.length === 0) {
		toast(t('lyrics.theLyricsFileContains'), 'error');
		return;
	}
	const apply = (): void => {
		adoptLyricsJson(read.entries, read.lanes);
		toast(t('lyrics.lyricsImported'), 'success');
	};
	if (lyricClips.value.length === 0) {
		apply();
		return;
	}
	openDialog('confirm', {
		title: t('lyrics.importLyrics'),
		body: t('lyrics.importingWillOverwriteThe'),
		confirmLabel: t('lyrics.importLyrics'),
		onConfirm: apply,
	});
}

/** The command ids and labels the menus, the palette and the keymap may name. */
export function registerLyrics2Commands(): void {
	defineCommands([
		{ id: 'lyrics.addLane', labelKey: 'lyrics.addLyricLane', run: addLane },
		{ id: 'lyrics.addClip', labelKey: 'lyrics.addALyricClip', run: addClipAtPlayhead },
		{ id: 'lyrics.quickAdd', labelKey: 'lyrics.quickAddLyrics', run: quickAdd },
		{
			id: 'lyrics.deleteClip',
			labelKey: 'common.delete',
			run: deleteClip,
			enabled: () => selectedLyric.value !== null || lyricClipAtPlayhead.value !== null,
		},
		{ id: 'lyrics.importJson', labelKey: 'lyrics.importLyricsJson', run: importJson },
		{
			id: 'lyrics.exportJson',
			labelKey: 'menu.exportLyricMetadata',
			run: exportLyricsMetadata,
			enabled: () => lyricClips.value.length > 0,
		},
	]);
}
