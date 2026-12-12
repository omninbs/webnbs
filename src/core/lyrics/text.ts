/**
 * Plain-text lyrics: one sung line per text line, `mm:ss.mmm words`.
 *
 * A text file is what a lyric sheet or a subtitle tool hands over, so the writer stamps every line
 * with its time and the reader also accepts a line with no stamp at all. Times count seconds from the
 * song start, written as minutes, two-digit seconds and three-digit milliseconds.
 *
 * Reading what the writer produced returns the same ticks and the same words; reading bare lines
 * spreads them evenly over the span the caller passes, so a pasted sheet lands on the timeline in
 * order even though it carries no timing. A blank line separates stanzas and becomes no line.
 */

import { addLine, createLyricLine, settledText, type LyricLine } from './lines';

/** What the reader needs to place a text file on the timeline. */
export interface LyricsTextOptions {
	/** Ticks per second, the song's tempo, so a stamp becomes a tick. */
	tempo: number;
	/** Ticks a bare line spreads over, normally the spanned length of the song. */
	span: number;
}

const STAMP = /^\[?(\d{1,3}):(\d{1,2})(?:\.(\d{1,3}))?\]?[ \t]*(.*)$/;

/** Writes the list as timestamped lines, sorted, exactly as `parseLyricsText` reads it back. */
export function formatLyricsText(lines: readonly LyricLine[], tempo: number): string {
	const ticksPerSecond = tempo > 0 ? tempo : 1;
	return [...lines]
		.map((line) => `${formatLyricTime(line.tick, ticksPerSecond)} ${line.text}`.trimEnd())
		.join('\n');
}

/** Reads a text file into lines; a stamp keeps its time and a bare line takes an even slot. */
export function parseLyricsText(text: string, options: LyricsTextOptions): LyricLine[] {
	const ticksPerSecond = options.tempo > 0 ? options.tempo : 1;
	const parsed: { tick: number | null; text: string }[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const body = raw.trim();
		if (body === '') continue;
		const stamp = STAMP.exec(body);
		if (!stamp) {
			parsed.push({ tick: null, text: settledText(body) });
			continue;
		}
		const seconds = Number(stamp[1]) * 60 + Number(stamp[2]) + fraction(stamp[3]);
		parsed.push({ tick: Math.round(seconds * ticksPerSecond), text: settledText(stamp[4] ?? '') });
	}
	return place(parsed, options.span);
}

/** One time in the written form, so the dock and the text file show the same stamp. */
export function formatLyricTime(tick: number, tempo: number): string {
	const ticksPerSecond = tempo > 0 ? tempo : 1;
	const total = Math.max(0, Math.round((tick * 1000) / ticksPerSecond));
	const seconds = Math.floor(total / 1000);
	return `${pad(Math.floor(seconds / 60), 2)}:${pad(seconds % 60, 2)}.${pad(total % 1000, 3)}`;
}

/** Bare lines take evenly spaced slots over `span`; a stamped line always keeps its own time. */
function place(parsed: readonly { tick: number | null; text: string }[], span: number): LyricLine[] {
	const bare = parsed.filter((line) => line.tick === null).length;
	const slot = bare > 1 ? Math.max(1, Math.round(Math.max(0, span) / bare)) : 0;
	let placed = 0;
	let lines: LyricLine[] = [];
	for (const line of parsed) {
		const tick = line.tick ?? placed++ * slot;
		lines = addLine(lines, createLyricLine(tick, line.text));
	}
	return lines;
}

/** The digits after the dot are a decimal fraction of a second: `.5` is half, `.05` a twentieth. */
function fraction(digits: string | undefined): number {
	return digits ? Number(`0.${digits}`) : 0;
}

function pad(value: number, width: number): string {
	return String(value).padStart(width, '0');
}
