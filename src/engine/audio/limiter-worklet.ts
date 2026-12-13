/**
 * Audio worklet that runs the game's output limiter on the live mix.
 *
 * The render thread cannot run per-sample DSP, so the limiter is hosted here instead: the node takes
 * the whole mixed bus and hands the device exactly what the export writes.
 */

import { OutputLimiter } from './mastering';

declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
	readonly port: MessagePort;
	constructor();
}

class LimiterProcessor extends AudioWorkletProcessor {
	private readonly limiter = new OutputLimiter(sampleRate, 2);

	process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
		const input = inputs[0] ?? [];
		const output = outputs[0] ?? [];
		if (input.length === 0) return true;
		for (let channel = 0; channel < output.length; channel += 1) {
			output[channel].set(input[channel] ?? input[0]);
		}
		this.limiter.process(output);
		return true;
	}
}

registerProcessor('webnbs-limiter', LimiterProcessor);
