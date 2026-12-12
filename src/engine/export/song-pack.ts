/**
 * The song pack: one archive holding a `.nbs`, the group data beside it and the samples it needs.
 *
 * A pack is what a song becomes when it has to arrive complete on someone else's machine. The `.nbs`
 * alone cannot carry a lyric track, the segment windows, an audio lane or a custom sample, so they
 * travel as members of one archive and `metadata.json` names each of them, with the SHA-256 of the
 * song so an import can tell a damaged pack from an intact one. The reference build reads and writes
 * exactly this layout, so a pack this build writes opens there.
 *
 * The caller supplies the parts it holds and this module decides only how they are named and
 * described: a custom sample becomes `<name>.wav` beside a slot in the manifest, an audio lane's
 * buffer becomes `audio/<id>.wav` described by `audio.json`, and lyrics and segments are written by
 * `core/project/json-io`. Nothing here decides which of them a project has.
 *
 * The bytes are a complete zip; naming the download and writing the file stays with the app.
 */

import { serializeNbs } from '@/core/nbs';
import {
	buildAudioJson,
	writeJsonText,
	type AudioBufferJson,
	type AudioClipJson,
	type AudioJson,
	type AudioLaneJson,
	type LyricsJson,
	type SegmentsJson,
} from '@/core/project/json-io';
import type { Song } from '@/core/song/types';

import {
	describeSample,
	safeFileName,
	sha256Ref,
	stripSongExtension,
	type SampleAsset,
	type SampleMeta,
} from './assets';
import { encodeWav } from './wav';
import { zipEntries, type ZipEntry } from './zip';

export const SONG_PACK_TYPE = 'noteblock-web-song-pack';
export const SONG_PACK_FORMAT_VERSION = 2;

/** Member name of the song itself, which the manifest names rather than assumes. */
export const SONG_PACK_SONG_FILE = 'song.nbs';
export const SONG_PACK_METADATA_FILE = 'metadata.json';

/** One custom sample the pack carries, in the slot the song's notes address. */
export interface SongPackInstrument extends SampleAsset {
	/** Slot the sample occupies; the note instrument id is `20 + slot`. */
	slot: number;
}

/** One decoded audio lane file; it is written as a WAV inside the archive. */
export interface SongPackAudioBuffer {
	bufferId: string;
	/** Name the audio was imported under. */
	name?: string;
	buffer: AudioBuffer;
}

/** The audio lane graph a pack carries: its windows, its clips and the files they play. */
export interface SongPackAudio {
	lanes?: readonly AudioLaneJson[];
	clips?: readonly AudioClipJson[];
	buffers: readonly SongPackAudioBuffer[];
}

/** What a caller supplies for a pack: the song, and everything the `.nbs` cannot hold. */
export interface SongPackOptions {
	/**
	 * The song to write, with the name, author and description the `.nbs` inside the pack records.
	 *
	 * Rendering the export's own metadata into the document is the caller's decision, because only it
	 * knows whether the pack should carry the provisional or the published title.
	 */
	song: Song;
	/** Custom samples the song's notes use; the caller decides which ones are worth carrying. */
	instruments?: readonly SongPackInstrument[];
	/** Lyrics as `core/project/json-io` writes them; omitted when the project has none. */
	lyrics?: LyricsJson | null;
	/** Segment windows as `core/project/json-io` writes them; omitted when the song is one piece. */
	segments?: SegmentsJson | null;
	/** Audio lanes to carry; omitted when the project has no audio. */
	audio?: SongPackAudio | null;
	/** Container suffix: `.mnb` for a project, `.zip` for a plain pack. Defaults to `.mnb`. */
	extension?: 'mnb' | 'zip';
	/** Called once per note the `.nbs` writer cannot hold. */
	onWarning?: (message: string) => void;
}

/** One custom sample as `metadata.json` describes it, under the slot it fills. */
export interface SongPackInstrumentMeta extends SampleMeta {
	slot: number;
}

/** Describes every member of the archive; this is what an import reads first. */
export interface SongPackMetadata {
	type: typeof SONG_PACK_TYPE;
	formatVersion: number;
	song: string;
	instruments: SongPackInstrumentMeta[];
	nbsHash?: string;
	lyrics?: string;
	segments?: string;
	audio?: string;
}

export interface SongPack {
	bytes: Uint8Array;
	/** `<song name>.mnb`, or `.zip` when the caller asked for the plain container. */
	fileName: string;
	metadata: SongPackMetadata;
}

/** Writes the pack: song, lyrics, segments, audio, samples, then the manifest that names them. */
export async function exportSongPack(options: SongPackOptions): Promise<SongPack> {
	const nbs = await serializeNbs(options.song, { onWarning: options.onWarning });
	const entries: ZipEntry[] = [{ name: SONG_PACK_SONG_FILE, data: nbs }];
	const metadata = await describePack(options, nbs, entries);
	entries.push({ name: SONG_PACK_METADATA_FILE, data: writeJsonText(metadata) });
	const suffix = options.extension === 'zip' ? 'zip' : 'mnb';
	return {
		bytes: await zipEntries(entries),
		fileName: `${safeFileName(stripSongExtension(options.song.name))}.${suffix}`,
		metadata,
	};
}

/** Adds the group data and the samples to the archive and returns the manifest that names them. */
async function describePack(
	options: SongPackOptions,
	nbs: Uint8Array,
	entries: ZipEntry[],
): Promise<SongPackMetadata> {
	const metadata: SongPackMetadata = {
		type: SONG_PACK_TYPE,
		formatVersion: SONG_PACK_FORMAT_VERSION,
		song: SONG_PACK_SONG_FILE,
		instruments: [],
	};
	if (options.lyrics) {
		entries.push({ name: 'lyrics.json', data: writeJsonText(options.lyrics) });
		metadata.lyrics = 'lyrics.json';
	}
	if (options.segments) {
		entries.push({ name: 'segments.json', data: writeJsonText(options.segments) });
		metadata.segments = 'segments.json';
	}
	if (options.audio) packAudio(options.audio, entries, metadata);
	metadata.instruments = await packInstruments(options.instruments ?? [], entries);
	const hash = await sha256Ref(nbs);
	if (hash) metadata.nbsHash = hash;
	return metadata;
}

/** Writes one WAV per audio file and the `audio.json` that describes the lanes playing them. */
function packAudio(audio: SongPackAudio, entries: ZipEntry[], metadata: SongPackMetadata): void {
	const described: AudioBufferJson[] = [];
	for (const source of audio.buffers) {
		const fileName = `audio/${safeFileName(source.bufferId, 'audio')}.wav`;
		entries.push({ name: fileName, data: wavOf(source.buffer) });
		described.push({
			bufferId: source.bufferId,
			name: source.name || `${source.bufferId}.wav`,
			fileName,
			duration: source.buffer.duration,
		});
	}
	if (described.length === 0) return;
	const graph: AudioJson = buildAudioJson({ lanes: audio.lanes, clips: audio.clips, buffers: described });
	entries.push({ name: 'audio.json', data: writeJsonText(graph) });
	metadata.audio = 'audio.json';
}

/** Writes every custom sample under a name no earlier sample took, hashed for import dedup. */
async function packInstruments(
	instruments: readonly SongPackInstrument[],
	entries: ZipEntry[],
): Promise<SongPackInstrumentMeta[]> {
	const taken = new Set<string>();
	const described: SongPackInstrumentMeta[] = [];
	for (const instrument of instruments) {
		const { fileName, meta } = await describeSample(instrument, taken, String(20 + instrument.slot));
		entries.push({ name: fileName, data: instrument.data });
		described.push({ ...meta, slot: instrument.slot });
	}
	return described;
}

/** The channels of a buffer as the WAV encoder wants them. */
function wavOf(buffer: AudioBuffer): Uint8Array {
	const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
		buffer.getChannelData(index),
	);
	return encodeWav(channels, buffer.sampleRate);
}
