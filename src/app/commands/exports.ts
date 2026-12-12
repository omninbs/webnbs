/**
 * The export doors behind the file popup: lyrics, a song, a project pack, a chart, a mix, a session.
 *
 * Every command serializes or renders the open document and hands the bytes to the download helper,
 * so a format has one implementation no matter which surface names it. The previous editor asked for
 * a layer, a title or an audio style in a dialog before most of these; those dialogs are not part of
 * this build, so each command writes the dialog's own defaults — its first non-empty layer, its first
 * format and bitrate, the open song's name — rather than inventing a surface here. The lyrics file
 * reuses the lyric panel's writer, because both doors export the same JSON.
 *
 * The pack and the chart carry what the document owns: lyrics and segment windows leave through
 * `core/project/json-io`, the same shapes the project file writes. Custom sample bytes are not
 * carried, because a session keeps decoded buffers and not the files they came from.
 */

import { settledText } from '@/core/lyrics';
import { serializeNbs } from '@/core/nbs';
import { buildLyricsJson, buildSegmentsJson } from '@/core/project/json-io';
import type { LyricsJson, SegmentsJson } from '@/core/project/json-io';
import type { Segment } from '@/core/segments/types';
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
import { activeId, documents, titleOf } from '../store/documents';
import { lyricClips, lyricLanesForFile } from '../store/lyrics';
import { segments } from '../store/segments';
import { toast } from '../store/ui';
import { defineCommands } from './index';
import { exportLyricsMetadata } from './lyrics2';

/** Suffixes a download stem never repeats, so `song.nbs` does not become `song.nbs.nbs`. */
const NAME_SUFFIX = /\.(nbs|mnb|mid|midi|rsnbs|mgsong|zip)$/i;
/** Bitrate the previous editor's audio dialog opened on. */
const MP3_BITRATE = 192;
/** Gap between two downloads of the sequential fallback, matching the previous editor. */
const SEQUENTIAL_GAP_MS = 350;
const BATCH_FILE_NAME = 'rsnbs_batch.zip';
const ZIP_MIME = 'application/zip';
const MP3_MIME = 'audio/mpeg';

/** One lyric row as the batch and the pack read it: the extras are absent on older lines. */
interface StoredLine {
	tick: number;
	text: string;
	duration?: number;
	lane?: number;
}

/** One tab as an export source: its song and the extras a pack may carry beside it. */
interface BatchSource {
	title: string;
	song: Song;
	lines: readonly StoredLine[];
	windows: readonly Segment[];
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

/** Writes the windows only when the song is split, matching the previous editor's batch. */
function segmentsFile(windows: readonly Segment[]): SegmentsJson | null {
	return windows.length > 1 ? buildSegmentsJson(windows) : null;
}

/** Every open tab as one export source, in tab order; the active one reads the live document. */
function batchSources(): BatchSource[] {
	const active = activeId.value;
	return documents.value.flatMap((tab) => {
		if (tab.id === active) {
			return [{ title: titleOf(tab), song: song.value, lines: lyricClips.value, windows: segments.value }];
		}
		const snapshot = tab.snapshot;
		if (!snapshot) return [];
		return [{ title: titleOf(tab), song: snapshot.song, lines: snapshot.lyrics, windows: snapshot.segments }];
	});
}

/** The batch rows the engine writes: one `.nbs` per tab, its lyrics and its windows beside it. */
function batchSongs(): BatchSong[] {
	return batchSources().map((source) => ({
		title: source.title,
		song: source.song,
		lyrics: lyricsFile(source.lines, source.song.tempo),
		segments: segmentsFile(source.windows),
	}));
}

/** Writes the open song as a plain `.nbs`; lyrics need the project pack or the lyrics file. */
async function exportNbs(): Promise<void> {
	if (song.value.notes.length === 0) {
		toast(t('没有可导出的歌曲'), 'error');
		return;
	}
	try {
		const bytes = await serializeNbs(song.value, {
			onWarning: (message) => console.info('rsnbs nbs:', message),
		});
		const name = `${fileStem()}.nbs`;
		downloadFile(bytes, name);
		toast(`${t('已导出')}: ${name}`, 'success');
	} catch (error) {
		console.error(error);
		toast(`${t('导出失败')}: ${messageOf(error)}`, 'error');
	}
}

/** Writes the open document as a `.mnb` project pack: the song, its lyrics and its windows. */
async function exportMnb(): Promise<void> {
	if (song.value.notes.length === 0) {
		toast(t('没有可导出的歌曲'), 'error');
		return;
	}
	try {
		const pack = await exportSongPack({
			song: song.value,
			lyrics: lyricsFile(lyricClips.value, song.value.tempo, lyricLanesForFile()),
			segments: segmentsFile(segments.value),
			extension: 'mnb',
			onWarning: (message) => console.info('rsnbs mnb:', message),
		});
		downloadFile(pack.bytes, pack.fileName, ZIP_MIME);
		toast(`${t('已导出')}: ${pack.fileName}`, 'success');
	} catch (error) {
		console.error(error);
		toast(t('ZIP 打包库未加载，暂时无法导出作品包。请刷新页面重试。'), 'error');
	}
}

/** The lowest layer that holds notes, which is the layer the chart dialog opened on. */
function chartLayer(current: Song): number {
	return current.notes.reduce((lowest, note) => Math.min(lowest, note.layer), Number.POSITIVE_INFINITY);
}

/** Writes one layer as a MusicGroove chart; the dialog's layer and grid defaults are used. */
async function exportMgsongFile(): Promise<void> {
	const current = song.value;
	const layer = chartLayer(current);
	if (!Number.isFinite(layer)) {
		toast(t('当前没有可导出的音符，请先编写谱面。'), 'error');
		return;
	}
	const tps = Math.min(MGSONG_TPS_MAX, Math.max(1, current.tempo));
	const chart = buildMgsongChart({
		notes: current.notes.filter((note) => note.layer === layer),
		tempo: current.tempo,
		tps,
		chordFix: 'none',
	});
	if (chart.notes.length === 0) {
		toast(t('当前没有可导出的音符，请先编写谱面。'), 'error');
		return;
	}
	try {
		const pack = await exportMgsong({ title: fileStem(), artist: current.author, chart, tps });
		downloadFile(pack.bytes, pack.fileName, ZIP_MIME);
		toast(`${t('已导出')}: ${pack.fileName}`, 'success');
	} catch (error) {
		console.error(error);
		toast(`${t('导出失败')}: ${messageOf(error)}`, 'error');
	}
}

/** Renders the open song and saves it as MP3, the format and bitrate the audio dialog opened on. */
async function exportAudio(): Promise<void> {
	if (song.value.notes.length === 0) {
		toast(t('没有可导出的歌曲'), 'error');
		return;
	}
	toast(t('渲染中…'));
	try {
		const bytes = await exportSongToMp3(song.value, { bitrate: MP3_BITRATE });
		const name = `${fileStem()}.mp3`;
		downloadFile(bytes, name, MP3_MIME);
		toast(`${t('音频已导出：')}${name}`, 'success');
	} catch (error) {
		console.error(error);
		toast(`${t('音频导出失败：')}${messageOf(error)}`, 'error');
	}
}

/** Saves each batch row on its own, for a browser that will not assemble the archive. */
async function downloadEach(songs: readonly BatchSong[]): Promise<void> {
	for (const [index, entry] of songs.entries()) {
		try {
			const bytes = await serializeNbs(entry.song, {
				onWarning: (message) => console.info('rsnbs batch:', message),
			});
			downloadFile(bytes, `${safeFileName(entry.title, 'song')}.nbs`);
		} catch (error) {
			console.error(error);
		}
		if (index < songs.length - 1) await delay(SEQUENTIAL_GAP_MS);
	}
}

/** Writes every tab as its own `.nbs` in one archive, falling back to one download per tab. */
async function exportAllTabs(): Promise<void> {
	const songs = batchSongs();
	if (songs.length === 0) {
		toast(t('没有可导出的歌曲'), 'error');
		return;
	}
	toast(t('批量导出'));
	try {
		const pack = await exportBatch(songs, {
			fileName: BATCH_FILE_NAME,
			onWarning: (message) => console.info('rsnbs batch:', message),
		});
		downloadFile(pack.bytes, pack.fileName, ZIP_MIME);
		toast(`${t('批量导出')}: ${pack.items.length} ${t('个文件')}`, 'success');
	} catch (error) {
		console.error(error);
		toast(t('ZIP 打包库未加载，已改为逐个下载。'));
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
		{ id: 'export.nbs', labelKey: '导出为 NBS', run: exportNbs },
		{ id: 'export.mnb', labelKey: '导出为 MNB 工程', run: exportMnb },
		{ id: 'export.lyrics', labelKey: '导出歌词元数据', run: exportLyricsMetadata },
		{ id: 'export.mgsong', labelKey: '导出 MusicGroove 曲谱 (.mgsong)', run: exportMgsongFile },
		{ id: 'export.audio', labelKey: '导出为音频', run: exportAudio },
		{ id: 'export.batch', labelKey: '批量导出…', run: exportAllTabs },
	]);
}
