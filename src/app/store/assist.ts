/**
 * Creative-assist settings: the values the floating panel edits and the roll reads.
 *
 * The defaults and the storage key are the previous editor's, so a configuration saved there keeps
 * working through the legacy keys read here; new writes use explicit percent and gain names. Every
 * setter clamps to the range its control shows and writes through to storage once, then hands the
 * new object to the editing surface.
 *
 * Open state is a session value rather than a preference: the panel starts closed on every load.
 */

import { signal } from '@preact/signals';
import { setAssistEngineConfig } from '@/engine/roll/interactions';

export type BrushMode = 'normal' | 'sustain';
export type SustainOverlap = 'overwrite' | 'shrink' | 'skip';
export type SustainVolumeMode = 'off' | 'custom' | 'timbre';
export type SustainEase = 'linear' | 'easeIn' | 'easeOut' | 'quadIn' | 'quadOut';
export type EraserMode = 'single' | 'area' | 'chain';
export type AreaShape = 'circle' | 'square';
export type ChainSimilarityKey = 'instrument' | 'key' | 'gain';

export interface ChainSimilarity {
	instrument: boolean;
	key: boolean;
	gain: boolean;
}

export interface AssistConfig {
	brush: {
		mode: BrushMode;
		normal: { volumePercent: number };
		sustain: {
			preview: boolean;
			length: number;
			overlap: SustainOverlap;
			gap: number;
			/** Legacy compatibility flag; `custom` is the mode that makes it true. */
			fade: boolean;
			minVolumePercent: number;
			ease: SustainEase;
			volumeMode: SustainVolumeMode;
		};
	};
	eraser: {
		mode: EraserMode;
		area: { radius: number; shape: AreaShape };
		chain: { sim: ChainSimilarity; limit: number };
	};
}

/** Storage key shared with the legacy editor. */
export const ASSIST_STORAGE_KEY = 'noteblock.assistConfig.v1';

/** The configuration a fresh session starts with. */
export function defaultAssistConfig(): AssistConfig {
	return {
		brush: {
			mode: 'normal',
			normal: { volumePercent: 100 },
			sustain: {
				preview: true,
				length: 5,
				overlap: 'overwrite',
				gap: 0,
				fade: false,
				minVolumePercent: 10,
				ease: 'linear',
				volumeMode: 'off',
			},
		},
		eraser: {
			mode: 'single',
			area: { radius: 3, shape: 'circle' },
			chain: { sim: { instrument: false, key: false, gain: false }, limit: 64 },
		},
	};
}

function readConfig(): AssistConfig {
	let raw: unknown = null;
	try {
		const stored = localStorage.getItem(ASSIST_STORAGE_KEY);
		raw = stored ? JSON.parse(stored) : null;
	} catch {
		// A corrupt or unavailable entry falls back to the defaults.
	}
	return normalizeConfig(raw);
}

/** Reads a stored configuration, keeping only values the panel can express. */
function normalizeConfig(raw: unknown): AssistConfig {
	const config = defaultAssistConfig();
	if (!raw || typeof raw !== 'object') return config;
	const saved = raw as Partial<AssistConfig>;

	if (saved.brush && typeof saved.brush === 'object') {
		const source = saved.brush;
		if (source.mode === 'normal' || source.mode === 'sustain') config.brush.mode = source.mode;
		if (source.normal && typeof source.normal === 'object') {
			const legacy = source.normal as { volumePercent?: unknown; volume?: unknown; velocity?: unknown };
			config.brush.normal.volumePercent = clampInt(legacy.volumePercent ?? legacy.volume ?? legacy.velocity, 0, 100, 100);
		}
		if (source.sustain && typeof source.sustain === 'object') {
			const sustain = source.sustain;
			if (typeof sustain.preview === 'boolean') config.brush.sustain.preview = sustain.preview;
			config.brush.sustain.length = clampInt(sustain.length, 0, 64, 5);
			config.brush.sustain.gap = clampInt(sustain.gap, 0, 64, 0);
			const legacy = sustain as { minVolumePercent?: unknown; minVolume?: unknown; minVel?: unknown };
			config.brush.sustain.minVolumePercent = clampInt(legacy.minVolumePercent ?? legacy.minVolume ?? legacy.minVel, 0, 100, 10);
			if (sustain.overlap === 'overwrite' || sustain.overlap === 'shrink' || sustain.overlap === 'skip') {
				config.brush.sustain.overlap = sustain.overlap;
			}
			if (sustain.ease === 'linear' || sustain.ease === 'easeIn' || sustain.ease === 'easeOut'
				|| sustain.ease === 'quadIn' || sustain.ease === 'quadOut') {
				config.brush.sustain.ease = sustain.ease;
			}
			// A legacy entry only had the fade switch; a current entry names the volume mode.
			if (sustain.volumeMode === 'off' || sustain.volumeMode === 'custom' || sustain.volumeMode === 'timbre') {
				config.brush.sustain.volumeMode = sustain.volumeMode;
			} else {
				config.brush.sustain.volumeMode = sustain.fade ? 'custom' : 'off';
			}
			config.brush.sustain.fade = config.brush.sustain.volumeMode === 'custom';
		}
	}

	if (saved.eraser && typeof saved.eraser === 'object') {
		const source = saved.eraser;
		if (source.mode === 'single' || source.mode === 'area' || source.mode === 'chain') {
			config.eraser.mode = source.mode;
		}
		if (source.area && typeof source.area === 'object') {
			config.eraser.area.radius = clampInt(source.area.radius, 0, 32, 3);
			if (source.area.shape === 'circle' || source.area.shape === 'square') {
				config.eraser.area.shape = source.area.shape;
			}
		}
		if (source.chain && typeof source.chain === 'object') {
			if (source.chain.sim && typeof source.chain.sim === 'object') {
				const sim = source.chain.sim as { instrument?: unknown; key?: unknown; gain?: unknown; volume?: unknown; velocity?: unknown };
				config.eraser.chain.sim.instrument = !!sim.instrument;
				config.eraser.chain.sim.key = !!sim.key;
				config.eraser.chain.sim.gain = !!(sim.gain ?? sim.volume ?? sim.velocity);
			}
			config.eraser.chain.limit = clampInt(source.chain.limit, 1, 1024, 64);
		}
	}

	return config;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	const parsed = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.max(min, Math.min(max, Math.round(parsed)));
}

/** The current panel configuration; a new object on every change so readers repaint. */
export const assistConfig = signal<AssistConfig>(readConfig());

/** Whether the floating panel is shown; not persisted. */
export const assistOpen = signal(false);

setAssistEngineConfig(assistConfig.value);

function write(next: AssistConfig): void {
	assistConfig.value = next;
	setAssistEngineConfig(next);
	try {
		localStorage.setItem(ASSIST_STORAGE_KEY, JSON.stringify(next));
	} catch {
		// Private mode: the configuration stays in memory.
	}
}

function update(mutate: (draft: AssistConfig) => void): void {
	const draft = structuredClone(assistConfig.value);
	mutate(draft);
	write(draft);
}

/** Persists the current object again, e.g. after a numeric field lost focus. */
export function saveAssistConfig(): void {
	write(assistConfig.value);
}

export function setAssistOpen(open: boolean): void {
	assistOpen.value = open;
}

export function toggleAssistPanel(): void {
	setAssistOpen(!assistOpen.value);
}

export function setBrushMode(mode: BrushMode): void {
	update((config) => { config.brush.mode = mode; });
}

export function setNormalVolumePercent(volumePercent: number): void {
	update((config) => { config.brush.normal.volumePercent = clampInt(volumePercent, 0, 100, 100); });
}

export function setSustainPreview(on: boolean): void {
	update((config) => { config.brush.sustain.preview = on; });
}

export function setSustainLength(length: number): void {
	update((config) => { config.brush.sustain.length = clampInt(length, 0, 64, 5); });
}

export function setSustainGap(gap: number): void {
	update((config) => { config.brush.sustain.gap = clampInt(gap, 0, 64, 0); });
}

export function setSustainOverlap(overlap: SustainOverlap): void {
	update((config) => { config.brush.sustain.overlap = overlap; });
}

export function setSustainVolumeMode(mode: SustainVolumeMode): void {
	update((config) => {
		config.brush.sustain.volumeMode = mode;
		config.brush.sustain.fade = mode === 'custom';
	});
}

export function setSustainMinVolumePercent(minVolumePercent: number): void {
	update((config) => { config.brush.sustain.minVolumePercent = clampInt(minVolumePercent, 0, 100, 10); });
}

export function setSustainEase(ease: SustainEase): void {
	update((config) => { config.brush.sustain.ease = ease; });
}

export function setEraserMode(mode: EraserMode): void {
	update((config) => { config.eraser.mode = mode; });
}

export function setAreaRadius(radius: number): void {
	update((config) => { config.eraser.area.radius = clampInt(radius, 0, 32, 3); });
}

export function setAreaShape(shape: AreaShape): void {
	update((config) => { config.eraser.area.shape = shape; });
}

export function setChainSimilarity(key: ChainSimilarityKey, on: boolean): void {
	update((config) => { config.eraser.chain.sim[key] = on; });
}

export function setChainLimit(limit: number): void {
	update((config) => { config.eraser.chain.limit = clampInt(limit, 1, 1024, 64); });
}
