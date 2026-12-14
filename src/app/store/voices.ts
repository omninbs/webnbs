/**
 * The voice badge: how many note samples are sounding right now.
 *
 * The sampler owns the count, so the app samples its reading instead of inferring voice lifetimes
 * from note events; a tail keeps counting until its sample ends. The badge renders this signal and
 * never talks to the engine.
 */

import { signal } from '@preact/signals';
import { engine } from '../playback';

/** Sources currently sounding, tails included; `0` before the first reading. */
export const activeVoices = signal(0);

/** How often the reading is taken; the legacy status item polled at this rate. */
const REPORT_MS = 200;

/** Starts sampling the sampler's voice count; the returned hook stops the meter. */
export function installVoiceMeter(): () => void {
	const timer = window.setInterval(() => {
		activeVoices.value = engine.activeVoices();
	}, REPORT_MS);
	return () => {
		window.clearInterval(timer);
		activeVoices.value = 0;
	};
}
