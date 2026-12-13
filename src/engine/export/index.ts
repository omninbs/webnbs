/**
 * The export surface: one call per file a user can produce, each handing back bytes worth saving.
 *
 * A song leaves the editor as audio, as a playable pack or as a chart, and every path has the same
 * shape — render or serialize, wrap in the container the format wants, return the bytes — so a caller
 * never has to know that a buffer, a zip or an encoder stands in between. Downloading, naming the
 * file and the progress UI stay with the app, which is the only layer that knows about files and
 * dialogs; nothing here reads or writes a store.
 *
 * The options are plain data and the results are plain values: a render rejects with an `AbortError`
 * when it is cancelled and with `RenderLimitError` before a buffer is allocated for a song past the
 * ceiling. Packs are built by `zip.ts` from the shapes `core/project/json-io` writes, so a pack this
 * build produces reads back in the reference build and in this one.
 */

import type { Song } from '@/core/song/types';

import { renderSong, type RenderOptions } from './render';
import { encodeWav } from './wav';

export { MAX_RENDER_SECONDS, RENDER_SAMPLE_RATE, RenderLimitError, renderSong } from './render';
export { encodeMp3, exportSongToMp3 } from './mp3';
export { exportSongPack } from './song-pack';
export { exportBatch } from './batch';
export { buildMgsongChart, buildMgsongManifest, exportMgsong, MgsongExportError } from './mgsong';
export { exportInstrumentBackup } from './instrument-backup';
export { zipBlob } from './zip';

export type { RenderOptions } from './render';
export type { Mp3Options } from './mp3';
export type {
	SongPack,
	SongPackAudio,
	SongPackAudioBuffer,
	SongPackInstrument,
	SongPackInstrumentMeta,
	SongPackMetadata,
	SongPackOptions,
} from './song-pack';
export type {
	BatchItem,
	BatchManifest,
	BatchManifestFile,
	BatchPack,
	BatchPackOptions,
	BatchSong,
} from './batch';
export type {
	MgsongBgm,
	MgsongChart,
	MgsongChartNote,
	MgsongChartOptions,
	MgsongChordFix,
	MgsongIssue,
	MgsongManifest,
	MgsongPack,
	MgsongPackOptions,
} from './mgsong';
export type {
	BackupInstrument,
	BackupInstrumentMeta,
	InstrumentBackup,
	InstrumentBackupMetadata,
} from './instrument-backup';
export type { ZipEntry } from './zip';

/** Renders a song and encodes it as a complete RIFF WAV file. */
export async function exportSongToWav(song: Song, options: RenderOptions = {}): Promise<Uint8Array> {
	const buffer = await renderSong(song, options);
	const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
		buffer.getChannelData(index),
	);
	return encodeWav(channels, buffer.sampleRate);
}

/** Wraps WAV bytes as a download payload; naming the file and clicking an anchor is the app's job. */
export function wavBlob(bytes: Uint8Array): Blob {
	return new Blob([bytes as BlobPart], { type: 'audio/wav' });
}
