/**
 * The time and beat readouts the toolbar and the status bar share.
 *
 * One formatting law per position, so the clock at the top and the tick counter at the bottom never
 * disagree about the same instant. Times are seconds; ticks are converted by the caller.
 */

/** `hh:mm:ss;mmm`, the shape the previous editor printed. */
export function formatClock(seconds: number): string {
	const totalMs = Math.round(Math.max(0, seconds) * 1000);
	const ms = totalMs % 1000;
	const totalSec = (totalMs - ms) / 1000;
	return `${pad(Math.floor(totalSec / 3600))}:${pad(Math.floor(totalSec / 60) % 60)}:${pad(totalSec % 60)};${padMs(ms)}`;
}

/** Whole, quarter and sixteenth within the song, one-based like every musical readout. */
export function formatBeatProgress(tick: number): { whole: number; quarter: number; sixteenth: number } {
	const at = Math.floor(Math.max(0, tick));
	return {
		whole: Math.floor(at / 16) + 1,
		quarter: Math.floor((at % 16) / 4) + 1,
		sixteenth: (at % 4) + 1,
	};
}

function pad(value: number): string {
	return String(value).padStart(2, '0');
}

function padMs(value: number): string {
	return String(value).padStart(3, '0');
}
