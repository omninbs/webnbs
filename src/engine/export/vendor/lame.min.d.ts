/**
 * The slice of lamejs this build calls: one constant-bitrate encoder, fed in 16-bit chunks.
 *
 * The library is vendored as it ships — a minified script that declares a `lamejs` function on the
 * global object and hangs the encoder on it — so these declarations describe that one shape.
 *
 * Samples go in as signed 16-bit integers per channel and come back as a frame-aligned MP3 chunk,
 * which a caller concatenates and closes with `flush`.
 */

/** One stream encoder, opened for a fixed channel count, rate and bitrate. */
export interface Mp3Encoder {
	/** Encodes one block of samples; a mono encoder ignores nothing and takes only the left channel. */
	encodeBuffer(left: Int16Array, right?: Int16Array): Int8Array;
	/** Writes the closing frames; call once, after the last block. */
	flush(): Int8Array;
}

/** The global object the bundle installs. */
export interface Lamejs {
	/** `channels` is `1` or `2`; `sampleRate` is in Hz and `kbps` the constant bitrate. */
	Mp3Encoder: new (channels: number, sampleRate: number, kbps: number) => Mp3Encoder;
}
