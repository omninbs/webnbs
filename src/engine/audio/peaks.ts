/**
 * Waveform peaks: the min/max envelope an audio clip's block paints, read from its decoded buffer.
 *
 * A bucket is one pixel column of a clip: the lowest and highest sample in its slice of the buffer,
 * with both channels contributing so a right-only signal is not drawn blank. Extraction samples at
 * most a fixed number of points per bucket, so a several-minute file costs no more than a short
 * one, and the result is cached per buffer id and window so a repaint never rescans the samples.
 *
 * The bucket count for a width is the reference painter's own rule — about one bucket per 1.5 px,
 * inside its clamp — so a block drawn at the same width gets the same silhouette it had there.
 */

/** One painted column of a waveform. */
export interface PeakBucket {
	min: number;
	max: number;
}

/** The buckets of one window, plus the loudest absolute sample for normalisation. */
export type WaveformPeaks = PeakBucket[] & { maxAbs: number };

/** Fewest buckets extraction accepts; a narrower request is widened to keep a visible shape. */
const MIN_BUCKETS = 4;

/** Most buckets extraction accepts; a wider request is narrowed to bound the scan. */
const MAX_BUCKETS = 4000;

/** Fewest buckets a painted block uses, the reference painter's lower clamp. */
const DRAW_MIN_BUCKETS = 6;

/** Most buckets a painted block uses, the reference painter's upper clamp. */
const DRAW_MAX_BUCKETS = 2000;

/** Pixels one bucket spans in the reference painter. */
const PIXELS_PER_BUCKET = 1.5;

/** Padding the reference painter leaves at each side of a block before its waveform. */
const WAVE_PADDING = 2;

/** Samples one bucket reads at most, however long its slice is. */
const SAMPLES_PER_BUCKET = 160;

/** Windows one buffer may cache before the oldest entries are dropped. */
const CACHE_LIMIT = 64;

interface BufferCache {
	buffer: AudioBuffer;
	windows: Map<string, WaveformPeaks | null>;
}

const cache = new Map<string, BufferCache>();

/**
 * Buckets the reference painter used for a block `pixelWidth` pixels wide.
 *
 * The width loses the painter's two-pixel margins at both sides first, then divides by the pixel
 * spacing it used; the result is clamped so a sliver still has a shape and a very wide block does
 * not blow up the scan.
 */
export function peakBucketCount(pixelWidth: number): number {
	const waveWidth = Math.max(0, pixelWidth - WAVE_PADDING * 2);
	const width = Number.isFinite(waveWidth) ? waveWidth : 0;
	const buckets = Math.round(width / PIXELS_PER_BUCKET);
	return Math.max(DRAW_MIN_BUCKETS, Math.min(DRAW_MAX_BUCKETS, buckets));
}

/**
 * Reads the min/max envelope of one buffer window.
 *
 * `startSec`/`endSec` are absolute seconds into the file; a window is clamped to the buffer, and a
 * window with fewer than two samples reads as `null` rather than as an empty waveform. The returned
 * array also carries `maxAbs`, the loudest absolute sample any bucket saw, so a quiet clip can be
 * normalised by the caller.
 */
export function extractPeaks(
	buffer: AudioBuffer,
	buckets: number,
	startSec = 0,
	endSec = buffer.duration,
): WaveformPeaks | null {
	if (!buffer || !(buffer.length > 1) || buffer.numberOfChannels < 1) return null;
	const sampleRate = buffer.sampleRate > 0 ? buffer.sampleRate : 44100;
	const start = Number.isFinite(startSec) ? startSec : 0;
	const end = Number.isFinite(endSec) ? endSec : buffer.duration;
	const rawFrom = Math.floor(start * sampleRate);
	const from = rawFrom > 0 ? rawFrom : 0;
	if (from > buffer.length - 2) return null;
	const rawTo = Math.floor(end * sampleRate);
	const to = rawTo > buffer.length ? buffer.length : rawTo;
	if (to - from < 2) return null;

	const count = clamp(Math.round(buckets) || 60, MIN_BUCKETS, MAX_BUCKETS);
	const left = buffer.getChannelData(0);
	const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
	const step = (to - from) / count;
	const peaks = [] as unknown as WaveformPeaks;
	let maxAbs = 0;

	for (let bucket = 0; bucket < count; bucket += 1) {
		const start = from + Math.floor(bucket * step);
		const end = Math.min(to, Math.max(start + 1, from + Math.floor((bucket + 1) * step)));
		const { min, max } = bucketRange(left, right, start, end);
		peaks.push({ min, max });
		maxAbs = Math.max(maxAbs, max, -min);
	}

	peaks.maxAbs = maxAbs;
	return peaks;
}

/**
 * The cached peaks of one buffer window, computed once per buffer id and bucket count.
 *
 * A cache hit is returned by reference, so a painter can call this every frame without allocating.
 * A different buffer under the same id replaces the entry, and a failed read is cached as `null`
 * so a missing or damaged buffer is not retried per frame.
 */
export function cachedPeaks(
	bufferId: string,
	buffer: AudioBuffer,
	buckets: number,
	startSec = 0,
	endSec = buffer.duration,
): WaveformPeaks | null {
	const count = clamp(Math.round(buckets) || 60, MIN_BUCKETS, MAX_BUCKETS);
	const start = Number.isFinite(startSec) ? startSec : 0;
	const end = Number.isFinite(endSec) ? endSec : buffer.duration;
	let entry = cache.get(bufferId);
	if (!entry || entry.buffer !== buffer) {
		entry = { buffer, windows: new Map() };
		cache.set(bufferId, entry);
	}
	const key = `${count}:${start.toFixed(4)}:${end.toFixed(4)}`;
	if (entry.windows.has(key)) return entry.windows.get(key) ?? null;
	if (entry.windows.size >= CACHE_LIMIT) entry.windows.clear();
	const peaks = extractPeaks(buffer, count, start, end);
	entry.windows.set(key, peaks);
	return peaks;
}

/** Drops one buffer's cached windows, or the whole cache when no id is named. */
export function clearPeakCache(bufferId?: string): void {
	if (bufferId === undefined) {
		cache.clear();
		return;
	}
	cache.delete(bufferId);
}

/** The lowest and highest sample in `[start, end)`, reading the tail even when the stride skips it. */
function bucketRange(
	left: Float32Array,
	right: Float32Array | null,
	start: number,
	end: number,
): { min: number; max: number } {
	const span = end - start;
	const stride = Math.max(1, Math.floor(span / SAMPLES_PER_BUCKET));
	let min = 1;
	let max = -1;
	for (let index = start; index < end; index += stride) {
		const sample = left[index] ?? 0;
		if (sample < min) min = sample;
		if (sample > max) max = sample;
		if (!right) continue;
		const other = right[index] ?? 0;
		if (other < min) min = other;
		if (other > max) max = other;
	}
	const last = end - 1;
	if (last >= start) {
		const sample = left[last] ?? 0;
		if (sample < min) min = sample;
		if (sample > max) max = sample;
		if (right) {
			const other = right[last] ?? 0;
			if (other < min) min = other;
			if (other > max) max = other;
		}
	}
	return min > max ? { min: 0, max: 0 } : { min, max };
}

/** A finite number inside `[min, max]`, falling back to `min` when the value is not a number. */
function clamp(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) return min;
	return Math.max(min, Math.min(max, value));
}
