/**
 * The game's output limiter: a look-ahead peak limiter across the whole mix.
 *
 * The game asks its audio backend for an output limiter at full scale, and that backend's limiter is
 * not a plain clipper: it holds peaks, adapts its knee, attack, release and make-up gain to the
 * programme, and backs the whole mix off while the mix stays hot. Dense repeated notes therefore sit
 * well below full scale in the game. This reproduces that behaviour sample for sample, so playback and
 * export are limited exactly as the game limits them.
 */

/** Level the limiter starts working at, in natural-log amplitude: full scale for 16-bit samples. */
const THRESHOLD = (Math.log(10) / 20) * (20 * Math.log10(32767 / 32768));

/** Slope applied above the threshold; `-1` is a ratio of infinity, a true limiter. */
const SLOPE = -1;

/** Look-ahead the limiter keeps, in seconds. */
const LOOKAHEAD_SECONDS = 0.001;

/** How long a detected peak is held, in seconds. */
const HOLD_SECONDS = 0.002;

/** Longest attack time, in seconds. */
const ATTACK_SECONDS = 0.02;

/** Longest release time, in seconds. */
const RELEASE_SECONDS = 0.2;

/** Coefficient time constant of the make-up measurement, in seconds. */
const ADAPT_SECONDS = 2;

/** Coefficient time constant of the crest measurement, in seconds. */
const CREST_SECONDS = 0.2;

/** Smallest and largest squared side-chain value the crest measurement accepts. */
const CREST_FLOOR = 0.000001;
const CREST_CEILING = 1000000;

/** One-pole interpolation: `a` at `f = 0`, `b` at `f = 1`. */
function lerp(a: number, b: number, f: number): number {
	return a + (b - a) * f;
}

/** Static gain curve: nothing below the knee, a quadratic knee, the full slope above it. */
function kneeCurve(over: number, half: number): number {
	if (half <= 0) return Math.max(0, over);
	if (over <= -half) return 0;
	if (Math.abs(over) < half) return ((over + half) * (over + half)) / (2 * half);
	return over;
}

export class OutputLimiter {
	private readonly lookAhead: number;
	private readonly holdLength: number;
	private readonly adaptCoeff: number;
	private readonly crestCoeff: number;
	private readonly attack: number;
	private readonly release: number;
	private readonly delay: Float32Array[];
	private readonly holdValues: Float32Array;
	private readonly holdExpiries: Int32Array;
	private readonly gainEstimate = THRESHOLD * -0.5 * SLOPE;
	private delayIndex = 0;
	private lower = 0;
	private upper = 0;
	private counter = 0;
	private lastRelease = 0;
	private lastAttack = 0;
	private lastGainDev = 0;
	private lastPeakSq = 0;
	private lastRmsSq = 0;

	constructor(sampleRate: number, channels: number) {
		this.lookAhead = Math.max(1, Math.round(LOOKAHEAD_SECONDS * sampleRate));
		this.holdLength = Math.max(2, Math.round(HOLD_SECONDS * sampleRate));
		this.adaptCoeff = Math.exp(-1 / (ADAPT_SECONDS * sampleRate));
		this.crestCoeff = Math.exp(-1 / (CREST_SECONDS * sampleRate));
		this.attack = Math.max(1, ATTACK_SECONDS * sampleRate);
		this.release = Math.max(1, RELEASE_SECONDS * sampleRate);
		this.delay = Array.from({ length: channels }, () => new Float32Array(this.lookAhead));
		this.holdValues = new Float32Array(this.holdLength).fill(-Infinity);
		this.holdExpiries = new Int32Array(this.holdLength).fill(this.holdLength);
	}

	/** Limits the channels in place; every channel is linked through the loudest one. */
	process(channels: Float32Array[]): void {
		const frames = channels[0]?.length ?? 0;
		for (let frame = 0; frame < frames; frame += 1) this.frame(channels, frame);
	}

	/** Sliding maximum of the side chain over the hold window, with instant attack. */
	private hold(value: number): number {
		const length = this.holdLength;
		const expiry = this.counter + length;
		if (this.counter >= this.holdExpiries[this.upper]) this.upper = (this.upper + 1) % length;
		if (value >= this.holdValues[this.upper]) {
			this.holdValues[this.upper] = value;
			this.holdExpiries[this.upper] = expiry;
			this.lower = this.upper;
			return this.holdValues[this.upper];
		}
		for (let step = 0; step < length && value < this.holdValues[this.lower]; step += 1) {
			this.lower = (this.lower - 1 + length) % length;
		}
		this.lower = (this.lower + 1) % length;
		this.holdValues[this.lower] = value;
		this.holdExpiries[this.lower] = expiry;
		return this.holdValues[this.upper];
	}

	private frame(channels: Float32Array[], frame: number): void {
		let peak = 0;
		for (const channel of channels) peak = Math.max(peak, Math.abs(channel[frame]));
		const held = this.hold(Math.log(Math.max(CREST_FLOOR, peak)));

		const squared = Math.min(CREST_CEILING, Math.max(CREST_FLOOR, peak * peak));
		this.lastPeakSq = Math.max(squared, lerp(squared, this.lastPeakSq, this.crestCoeff));
		this.lastRmsSq = lerp(squared, this.lastRmsSq, this.crestCoeff);
		const crest = this.lastPeakSq / this.lastRmsSq;

		const knee = Math.max(0, 2.5 * (this.lastGainDev + this.gainEstimate));
		const gainCurve = kneeCurve(held - THRESHOLD, 0.5 * knee);
		const attackTime = (2 * this.attack) / crest;
		const releaseTime = Math.max(1, (2 * this.release) / crest - attackTime);
		const attackCoeff = Math.exp(-1 / attackTime);
		const releaseCoeff = Math.exp(-1 / releaseTime);

		const target = -SLOPE * gainCurve;
		this.lastRelease = Math.max(target, lerp(target, this.lastRelease, releaseCoeff));
		this.lastAttack = lerp(this.lastRelease, this.lastAttack, attackCoeff);
		this.lastGainDev = lerp(-(this.lastAttack + this.gainEstimate), this.lastGainDev, this.adaptCoeff);
		this.lastGainDev = Math.max(this.lastGainDev, held - this.lastAttack - THRESHOLD - this.gainEstimate);

		const gain = Math.exp(-(this.lastGainDev + this.gainEstimate) - this.lastAttack);
		for (let index = 0; index < channels.length; index += 1) {
			const ring = this.delay[index];
			const delayed = ring[this.delayIndex];
			ring[this.delayIndex] = channels[index][frame];
			channels[index][frame] = delayed * gain;
		}
		this.delayIndex = (this.delayIndex + 1) % this.lookAhead;
		this.counter += 1;
	}
}

/** Applies the limiter to a finished mix, channel by channel. */
export function limitBuffer(buffer: AudioBuffer): void {
	const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
		buffer.getChannelData(index),
	);
	new OutputLimiter(buffer.sampleRate, buffer.numberOfChannels).process(channels);
}
