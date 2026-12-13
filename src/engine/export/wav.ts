/**
 * Encoder for 16-bit PCM RIFF WAV files, written by hand.
 *
 * An export must not pull in a codec dependency, so the container is assembled here: a canonical
 * 44-byte header followed by interleaved signed 16-bit samples, little-endian, which every player
 * and editor reads without a probe.
 *
 * The channel count and sample rate written into the header are the ones handed in, and one frame
 * is one sample per channel in argument order. Values outside `-1`–`1` are clipped rather than
 * wrapped, so a hot mix distorts instead of clicking.
 */

const BITS_PER_SAMPLE = 16;

const BYTES_PER_SAMPLE = BITS_PER_SAMPLE / 8;

const HEADER_BYTES = 44;

export function encodeWav(channels: readonly Float32Array[], sampleRate: number): Uint8Array {
	const channelCount = Math.max(1, channels.length);
	const frames = channels[0]?.length ?? 0;
	const blockAlign = channelCount * BYTES_PER_SAMPLE;
	const bytes = new Uint8Array(HEADER_BYTES + frames * blockAlign);
	const view = new DataView(bytes.buffer);
	writeHeader(view, { channels: channelCount, sampleRate, frames, blockAlign });
	let offset = HEADER_BYTES;
	for (let frame = 0; frame < frames; frame += 1) {
		for (const channel of channels) {
			view.setInt16(offset, toPcm(channel[frame]), true);
			offset += BYTES_PER_SAMPLE;
		}
	}
	return bytes;
}

interface HeaderFields {
	channels: number;
	sampleRate: number;
	frames: number;
	blockAlign: number;
}

function writeHeader(view: DataView, fields: HeaderFields): void {
	const dataBytes = fields.frames * fields.blockAlign;
	writeTag(view, 0, 'RIFF');
	view.setUint32(4, HEADER_BYTES - 8 + dataBytes, true);
	writeTag(view, 8, 'WAVE');
	writeTag(view, 12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, fields.channels, true);
	view.setUint32(24, fields.sampleRate, true);
	view.setUint32(28, fields.sampleRate * fields.blockAlign, true);
	view.setUint16(32, fields.blockAlign, true);
	view.setUint16(34, BITS_PER_SAMPLE, true);
	writeTag(view, 36, 'data');
	view.setUint32(40, dataBytes, true);
}

function writeTag(view: DataView, offset: number, tag: string): void {
	for (let index = 0; index < tag.length; index += 1) {
		view.setUint8(offset + index, tag.charCodeAt(index));
	}
}

function toPcm(value: number): number {
	const sample = Math.max(-1, Math.min(1, Number.isFinite(value) ? value : 0));
	return Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff);
}
