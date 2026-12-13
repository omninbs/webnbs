/**
 * The frame-rate badge, toggled with F3.
 *
 * The counter watches the browser's animation frames instead of any one canvas, so the reading
 * describes the whole page and survives switching surfaces. The switch is a session flag: every
 * launch starts with the badge hidden, and the reading is refreshed twice a second so it does not
 * flicker with each frame.
 */

import { signal } from '@preact/signals';

export const showFps = signal(false);
/** Frames per second over the last half second, or 0 while nothing has been measured yet. */
export const fps = signal(0);

export function toggleFps(): void {
	showFps.value = !showFps.value;
	if (!showFps.value) fps.value = 0;
}

/** Starts counting frames; the returned hook stops the counter. */
export function installFpsMeter(): () => void {
	let frames = 0;
	let since = performance.now();
	let handle = requestAnimationFrame(count);
	const timer = window.setInterval(() => {
		if (!showFps.value) {
			frames = 0;
			since = performance.now();
			return;
		}
		const now = performance.now();
		const elapsed = now - since;
		fps.value = elapsed > 0 ? Math.round((frames * 1000) / elapsed) : 0;
		frames = 0;
		since = now;
	}, 500);
	function count(): void {
		frames += 1;
		handle = requestAnimationFrame(count);
	}
	return () => {
		cancelAnimationFrame(handle);
		clearInterval(timer);
	};
}
