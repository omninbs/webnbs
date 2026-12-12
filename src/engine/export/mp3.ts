/**
 * MP3 encoding of a rendered buffer, with lame as the only codec in the build.
 *
 * The encoder is fed the buffer float samples as signed 16-bit blocks of one MP3 frame's worth each,
 * which is what lame's streaming API expects, and the frames it returns are concatenated into one
 * file. Nothing is normalised or limited on the way in: a sample outside `-1`–`1` is clipped, exactly
 * as the WAV encoder clips it, so the two files of one render sound the same.
 *
 * `exportSongToMp3` is the app's one call: it renders through `render.ts` and encodes the result, so
 * a caller never sees the buffer between the document and the file. Bitrate is constant and the
 * channel count is the render's own, two unless a caller rendered otherwise.
 */

import type { Song } from '@/core/song/types';

import { renderSong, type RenderOptions } from './render';
import { loadLame, type Mp3Encoder } from './vendor';

export interface Mp3Options {
	/**
	 * Constant bitrate in kbit/s, `32`–`320`.
	 *
	 * `192` is the default the reference build shipped, high enough that the note-block samples are
	 * not audibly different from the render below it, and low enough for a ten minute song to fit.
	 */
	bitrate?: number;
}

/** MP3 frames carry 1152 samples per channel; a block of four frames keeps the call count low. */
const SAMPLES_PER_FRAME = 1152;

const BLOCK_FRAMES = 4;

const DEFAULT_BITRATE = 192;

const MIN_BITRATE = 32;

const MAX_BITRATE = 320;

/** Renders a song and encodes it as an MP3 file's bytes. */
export async function exportSongToMp3(
	song: Song,
	options: RenderOptions & Mp3Options = {},
): Promise<Uint8Array> {
	const buffer = await renderSong(song, options);
	return encodeMp3(buffer, options);
}

/** Encodes one rendered buffer as MP3 bytes; channels past the first two are ignored, as in the WAV. */
export async function encodeMp3(buffer: AudioBuffer, options: Mp3Options = {}): Promise<Uint8Array> {
	const lame = await loadLame();
	const channels = Math.max(1, Math.min(2, buffer.numberOfChannels));
	const encoder = new lame.Mp3Encoder(channels, buffer.sampleRate, settleBitrate(options.bitrate));
	const frames = collectFrames(encoder, buffer, channels);
	return concatChunks(frames);
}

function settleBitrate(bitrate: number | undefined): number {
	if (bitrate === undefined || !Number.isFinite(bitrate)) return DEFAULT_BITRATE;
	return Math.round(Math.min(MAX_BITRATE, Math.max(MIN_BITRATE, bitrate)));
}

/** Feeds the buffer to the encoder block by block and closes the stream with the last frame. */
function collectFrames(
	encoder: Mp3Encoder,
	buffer: AudioBuffer,
	channels: number,
): Int8Array[] {
	const left = buffer.getChannelData(0);
	const right = channels > 1 ? buffer.getChannelData(1) : left;
	const block = SAMPLES_PER_FRAME * BLOCK_FRAMES;
	const left16 = new Int16Array(block);
	const right16 = new Int16Array(block);
	const frames: Int8Array[] = [];
	for (let start = 0; start < buffer.length; start += block) {
		const count = Math.min(block, buffer.length - start);
		for (let index = 0; index < count; index += 1) {
			left16[index] = toPcm(left[start + index]);
			right16[index] = toPcm(right[start + index]);
		}
		const encoded =
			channels > 1
				? encoder.encodeBuffer(left16.subarray(0, count), right16.subarray(0, count))
				: encoder.encodeBuffer(left16.subarray(0, count));
		if (encoded.length > 0) frames.push(encoded);
	}
	const tail = encoder.flush();
	if (tail.length > 0) frames.push(tail);
	return frames;
}

function concatChunks(chunks: readonly Int8Array[]): Uint8Array {
	const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength), offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

function toPcm(value: number): number {
	const sample = Math.max(-1, Math.min(1, Number.isFinite(value) ? value : 0));
	return Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff);
}
