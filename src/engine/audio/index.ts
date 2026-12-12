/**
 * The audio layer as one import surface: sampler, transport and the bundled sample table.
 *
 * Callers above `engine/` must not care which file a symbol lives in, so this module is the border
 * they cross; it re-exports and never adds behaviour of its own.
 */

export {
	createAudioEngine,
	type AudioEngine,
	type AudioEngineOptions,
	type NoteEvent,
} from './engine';
export { isCustomInstrument } from './instruments';
export { SAMPLE_NAMES, sampleNameFor } from './samples';
export {
	createTransport,
	type LoopRange,
	type Transport,
	type TransportOptions,
} from './transport';
