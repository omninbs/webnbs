/**
 * The export doors behind the file popup: lyrics, a song, a project pack, a chart, a mix, a session.
 *
 * Every command serializes or renders the open document and hands the bytes to the download helper,
 * so a format has one implementation no matter which surface names it. The previous editor asked for
 * a layer, a title or an audio style in a dialog before most of these; those dialogs are not part of
 * this build, so each command writes the dialog's own defaults — its first non-empty track, its first
 * format and bitrate, the open song's name. The lyrics file
 * reuses the lyric panel's writer, because both doors export the same JSON.
 *
 * The pack and the chart carry what the document owns: lyrics leave through
 * `core/project/json-io`, the same shapes the project file writes. Custom sample bytes are not
 * carried, because a session keeps decoded buffers and not the files they came from.
 */

import { settledText } from '@/core/lyrics';
import { serializeNbs } from '@/core/nbs';
import { flatNotes } from '@/core/song/song';
import { resolveTrack } from '@/core/tracks/resolve';
import { buildLyricsJson } from '@/core/project/json-io';
import type { LyricsJson } from '@/core/project/json-io';
import type { Song } from '@/core/song/types';
import {
	buildMgsongChart,
	exportBatch,
	exportMgsong,
	exportSongPack,
	exportSongToMp3,
} from '@/engine/export';
import type { BatchSong } from '@/engine/export';
import { safeFileName } from '@/engine/export/assets';
import { MGSONG_TPS_MAX } from '@/engine/export/mgsong';
import { downloadFile } from '@/engine/io/files';
import { t } from '../i18n';
import { fileName, song } from '../store/document';
import { lyricClips, lyricLanesForFile } from '../store/lyrics';
import { toast } from '../store/ui';
import { defineCommands } from './index';
import { hasNotes } from './availability';
import { exportLyricsMetadata } from './lyrics2';

/** Suffixes a download stem never repeats, so `song.nbs` does not become `song.nbs.nbs`. */
const NAME_SUFFIX = /\.(nbs|mnb|mid|midi|wnbs|mgsong|zip)$/i;
/** Bitrate the previous editor's audio dialog opened on. */
const MP3_BITRATE = 192;
/** Gap between two downloads of the sequential fallback, matching the previous editor. */
const SEQUENTIAL_GAP_MS = 350;
const BATCH_FILE_NAME = 'webnbs_batch.zip';
const ZIP_MIME = 'application/zip';
const MP3_MIME = 'audio/mpeg';

/** One lyric row as the batch and the pack read it: the extras are absent on older lines. */
interface StoredLine {
	tick: number;
	text: string;
	duration?: number;
	lane?: number;
}

/** One export source: the open document's song and the extras a pack may carry beside it. */
interface BatchSource {
	title: string;
	song: Song;
	lines: readonly StoredLine[];
}

/** The download stem: the open file's name without a song suffix, safe for a file system. */
function fileStem(): string {
	const base = fileName.value ?? song.value.name;
	return safeFileName(base.replace(NAME_SUFFIX, ''), 'song');
}

/** Reads message text off an unknown rejection without asserting its type. */
function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Writes the lyrics as the shape `lyrics.json` and a pack carry; `null` when there are none. */
function lyricsFile(
	lines: readonly StoredLine[],
	tempo: number,
	lanes: readonly { name: string; after: number | null }[] = [],
): LyricsJson | null {
	if (lines.length === 0) return null;
	const written = lines.map((line) => ({
		tick: line.tick,
		text: settledText(line.text),
		duration: line.duration ?? 0,
		lane: line.lane ?? 0,
	}));
	return buildLyricsJson(written, {
		tempo,
		laneOf: (line) => (line as { lane?: number }).lane ?? 0,
		lanes,
	});
}

/** The open document's title, which a batch row uses as its file name. */
function documentTitle(): string {
	return song.value.name.trim() || 'Untitled';
}

/** The open document as the only export source a batch has. */
function batchSources(): BatchSource[] {
	return [
		{
			title: documentTitle(),
			song: song.value,
			lines: lyricClips.value,
		},
	];
}

/** The batch rows the engine writes: the open document as a `.nbs` and its lyrics. */
function batchSongs(): BatchSong[] {
	return batchSources().map((source) => ({
		title: source.title,
		song: source.song,
		lyrics: lyricsFile(source.lines, source.song.tempo),
	}));
}

/** Writes the open song as a plain `.nbs`; lyrics need the project pack or the lyrics file. */
async function exportNbs(): Promise<void> {
	if (flatNotes(song.value).length === 0) {
		toast(t('toast.noSongToExport'), 'error');
		return;
	}
	try {
		const bytes = await serializeNbs(song.value, {
			onWarning: (message) => console.info('webnbs nbs:', message),
		});
		const name = `${fileStem()}.nbs`;
		downloadFile(bytes, name);
		toast(`${t('toast.exportedDone')}: ${name}`, 'success');
	} catch (error) {
		console.error(error);
		toast(`${t('menu.exportFailed')}: ${messageOf(error)}`, 'error');
	}
}

/** Writes the open document as a `.mnb` project pack: the song and its lyrics. */
async function exportMnb(): Promise<void> {
	if (flatNotes(song.value).length === 0) {
		toast(t('toast.noSongToExport'), 'error');
		return;
	}
	try {
		const pack = await exportSongPack({
			song: song.value,
			lyrics: lyricsFile(lyricClips.value, song.value.tempo, lyricLanesForFile()),
			extension: 'mnb',
			onWarning: (message) => console.info('webnbs mnb:', message),
		});
		downloadFile(pack.bytes, pack.fileName, ZIP_MIME);
		toast(`${t('toast.exportedDone')}: ${pack.fileName}`, 'success');
	} catch (error) {
		console.error(error);
		toast(t('toast.zipUnavailable'), 'error');
	}
}

/** The first exposed track that holds notes, which is the track the chart exports. */
function chartTrack(current: Song): number | null {
	const track = current.tracks.find((item) => item.exposed && (item.notes.length > 0 || item.clips.length > 0));
	return track ? track.id : null;
}

/** Writes one track as a MusicGroove chart; the dialog's track and grid defaults are used. */
async function exportMgsongFile(): Promise<void> {
	const current = song.value;
	const track = chartTrack(current);
	if (track === null) {
		toast(t('toast.nothingToExport'), 'error');
		return;
	}
	const tps = Math.min(MGSONG_TPS_MAX, Math.max(1, current.tempo));
	const chart = buildMgsongChart({
		notes: resolveTrack(current, track),
		tempo: current.tempo,
		tps,
		chordFix: 'none',
	});
	if (chart.notes.length === 0) {
		toast(t('toast.nothingToExport'), 'error');
		return;
	}
	try {
		const pack = await exportMgsong({ title: fileStem(), artist: current.author, chart, tps });
		downloadFile(pack.bytes, pack.fileName, ZIP_MIME);
		toast(`${t('toast.exportedDone')}: ${pack.fileName}`, 'success');
	} catch (error) {
		console.error(error);
		toast(`${t('menu.exportFailed')}: ${messageOf(error)}`, 'error');
	}
}

/** Renders the open song and saves it as MP3, the format and bitrate the audio dialog opened on. */
async function exportAudio(): Promise<void> {
	if (flatNotes(song.value).length === 0) {
		toast(t('toast.noSongToExport'), 'error');
		return;
	}
	toast(t('menu.rendering'));
	try {
		const bytes = await exportSongToMp3(song.value, { bitrate: MP3_BITRATE });
		const name = `${fileStem()}.mp3`;
		downloadFile(bytes, name, MP3_MIME);
		toast(`${t('menu.audioExported')}${name}`, 'success');
	} catch (error) {
		console.error(error);
		toast(`${t('menu.audioExportFailed')}${messageOf(error)}`, 'error');
	}
}

/** Saves each batch row on its own, for a browser that will not assemble the archive. */
async function downloadEach(songs: readonly BatchSong[]): Promise<void> {
	for (const [index, entry] of songs.entries()) {
		try {
			const bytes = await serializeNbs(entry.song, {
				onWarning: (message) => console.info('webnbs batch:', message),
			});
			downloadFile(bytes, `${safeFileName(entry.title, 'song')}.nbs`);
		} catch (error) {
			console.error(error);
		}
		if (index < songs.length - 1) await delay(SEQUENTIAL_GAP_MS);
	}
}

/** Writes the batch rows as one archive, falling back to one download per row. */
async function exportBatchSongs(): Promise<void> {
	const songs = batchSongs();
	if (songs.length === 0) {
		toast(t('toast.noSongToExport'), 'error');
		return;
	}
	toast(t('toast.batchExport'));
	try {
		const pack = await exportBatch(songs, {
			fileName: BATCH_FILE_NAME,
			onWarning: (message) => console.info('rsnbs batch:', message),
		});
		downloadFile(pack.bytes, pack.fileName, ZIP_MIME);
		toast(`${t('toast.batchExport')}: ${pack.items.length} ${t('unit.files')}`, 'success');
	} catch (error) {
		console.error(error);
		toast(t('toast.zipFallback'));
		await downloadEach(songs);
	}
}

/** Waits between two sequential downloads, so a browser does not drop all but the first. */
function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The command ids and labels the file menu, the palette and the keymap may name. */
export function registerExportCommands(): void {
	defineCommands([
		{ id: 'export.nbs', labelKey: 'menu.exportAsNbs', run: exportNbs, visible: () => hasNotes.value },
		{ id: 'export.mnb', labelKey: 'menu.exportAsMnbProject', run: exportMnb, visible: () => hasNotes.value },
		{
			id: 'export.lyrics',
			labelKey: 'menu.exportLyricMetadata',
			run: exportLyricsMetadata,
			visible: () => hasNotes.value,
		},
		{
			id: 'export.mgsong',
			labelKey: 'menu.exportMgSong',
			run: exportMgsongFile,
			visible: () => hasNotes.value,
		},
		{
			id: 'export.audio',
			labelKey: 'menu.exportAsAudio',
			run: exportAudio,
			visible: () => hasNotes.value,
		},
		{
			id: 'export.batch',
			labelKey: 'menu.batchExport',
			run: exportBatchSongs,
			visible: () => hasNotes.value,
		},
	]);
}
