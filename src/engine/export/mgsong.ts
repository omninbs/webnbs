/**
 * The `.mgsong` chart pack: one layer of notes as a MusicGroove score, zipped with its manifest.
 *
 * MusicGroove has no notion of a song's layers, pans or tick rate, so a chart is built from one layer
 * and stamped on a grid the caller picks: every note is validated against the format's instrument and
 * key range, resampled from the song's tempo onto the chart's `tps`, and refused where two notes land
 * on one tick, because the format has no chord. Chords may be reduced to their highest or lowest note
 * instead, which is a decision the caller makes and the chart's report records.
 *
 * The archive holds `mgsong.json` and, when the caller has one, `bgm.ogg`. Background audio arrives
 * already encoded — this build has no Ogg encoder — so what a chart sounds over is the caller's
 * bytes, and the manifest only says how loud and how late they start.
 */

import { writeJsonText } from '@/core/project/json-io';
import type { Note } from '@/core/song/types';

import { safeFileName } from './assets';
import { zipEntries, type ZipEntry } from './zip';

export const MGSONG_FORMAT_VERSION = 1;

/** Lowest key the format addresses, written as note `0`. */
export const MGSONG_KEY_MIN = 33;

/** Highest key the format addresses, written as note `24`. */
export const MGSONG_KEY_MAX = 57;

/** Fastest chart the format accepts, in ticks per second. */
export const MGSONG_TPS_MAX = 1000;

/** Instrument names the format writes, index-aligned with the NBS instrument ids `0`–`15`. */
export const MGSONG_INSTRUMENTS = [
	'harp',
	'bass',
	'snare',
	'hat',
	'basedrum',
	'guitar',
	'flute',
	'bell',
	'chime',
	'xylophone',
	'iron_xylophone',
	'cow_bell',
	'didgeridoo',
	'bit',
	'banjo',
	'pling',
] as const;

/** One chart note: a tick, an instrument id and a semitone offset from the format's lowest key. */
export interface MgsongChartNote {
	tick: number;
	/** NBS instrument id, `0`–`15`, written as a name by the manifest. */
	instrument: number;
	/** Semitone offset from `MGSONG_KEY_MIN`, `0`–`24`. */
	note: number;
}

/** A note the chart cannot carry, or a tick that holds more than one. */
export interface MgsongIssue {
	kind: 'tick' | 'instrument' | 'key' | 'chord';
	/** Tick the note sits on; for a chord, the tick that holds several notes. */
	tick: number;
	/** English description for a log or a fallback; the app translates from `kind` and `tick`. */
	message: string;
}

/** What to do with two notes that land on one tick; the format cannot hold both. */
export type MgsongChordFix = 'none' | 'high' | 'low';

export interface MgsongChartOptions {
	/** Notes of the one layer the chart carries. */
	notes: readonly Note[];
	/** Ticks per second the notes are placed on. */
	tempo: number;
	/** Ticks per second the chart is written at; `0 < tps <= MGSONG_TPS_MAX`, `0` reading as the song's. */
	tps: number;
	/** Whether a chord is refused or reduced to one note; the default refuses it. */
	chordFix?: MgsongChordFix;
}

/** The chart, plus everything the build had to refuse or settle. */
export interface MgsongChart {
	notes: MgsongChartNote[];
	issues: MgsongIssue[];
	warnings: string[];
	/** Ticks that held more than one note, whatever the chord fix did with them. */
	collisions: number[];
	/** Notes that were moved onto the chart's grid. */
	resampled: number;
	/** Whether the chart's tick rate was the song's, which skips resampling entirely. */
	sameGrid: boolean;
}

/** What the manifest says about the background audio the archive carries. */
export interface MgsongBgm {
	/** Encoded Ogg Vorbis bytes, written as `bgm.ogg`. */
	data: Uint8Array;
	/** Milliseconds the audio starts late. */
	offsetMs?: number;
	/** Trim, `0`–`2`, `1` leaving the audio untouched. */
	gain?: number;
}

export interface MgsongManifest {
	formatVersion: number;
	title: string;
	artist: string;
	charter: string;
	tps: number;
	notes: { tick: number; inst: string; note: number }[];
	bgm?: { file: string; offsetMs: number; gain: number };
}

/** What a caller supplies to write a chart pack: the score, and the audio it plays over. */
export interface MgsongPackOptions {
	/** File name stem, without the `.mgsong` suffix. */
	title: string;
	artist?: string;
	charter?: string;
	chart: MgsongChart;
	/** Ticks per second the chart was built at; the manifest stamps it. */
	tps: number;
	bgm?: MgsongBgm | null;
}

export interface MgsongPack {
	bytes: Uint8Array;
	fileName: string;
	manifest: MgsongManifest;
	/** Whether the archive carries `bgm.ogg`. */
	bgmIncluded: boolean;
}

/** Raised for a chart rate the format cannot hold, which is refused rather than clamped. */
export class MgsongExportError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'MgsongExportError';
	}
}

/** Builds the chart of one layer: validate, resample, then settle every tick that holds a chord. */
export function buildMgsongChart(options: MgsongChartOptions): MgsongChart {
	const tempo = options.tempo > 0 ? options.tempo : 1;
	const tps = options.tps > 0 ? options.tps : tempo;
	const issues: MgsongIssue[] = [];
	const valid = options.notes.filter((note) => isChartable(note, issues));
	const scaled = valid
		.map((note) => ({ tick: Math.round((note.tick * tps) / tempo), note }))
		.sort(byTick);
	const chart = settleChords(scaled, options.chordFix ?? 'none', tps === tempo);
	chart.issues.unshift(...issues);
	return chart;
}

/** The rate a caller may write, or an error naming the one the format cannot hold. */
export function requireChartTps(tps: number): number {
	if (!(tps > 0 && tps <= MGSONG_TPS_MAX)) {
		throw new MgsongExportError(`mgsong: tps must be above 0 and at most ${MGSONG_TPS_MAX}, got ${tps}`);
	}
	return tps;
}

/** Writes the manifest for a chart, naming each note's instrument as the format spells it. */
export function buildMgsongManifest(
	options: { title: string; artist?: string; charter?: string; chart: MgsongChart; tps: number },
	bgm: MgsongBgm | null = null,
): MgsongManifest {
	const manifest: MgsongManifest = {
		formatVersion: MGSONG_FORMAT_VERSION,
		title: options.title,
		artist: options.artist ?? '',
		charter: options.charter ?? '',
		tps: requireChartTps(options.tps),
		notes: options.chart.notes.map((note) => ({
			tick: note.tick,
			inst: MGSONG_INSTRUMENTS[note.instrument] ?? MGSONG_INSTRUMENTS[0],
			note: note.note,
		})),
	};
	if (bgm) {
		manifest.bgm = {
			file: 'bgm.ogg',
			offsetMs: Math.round(bgm.offsetMs ?? 0),
			gain: clampGain(bgm.gain ?? 1),
		};
	}
	return manifest;
}

/** Writes the chart pack: `mgsong.json` first, then `bgm.ogg` when the caller has audio for it. */
export async function exportMgsong(options: MgsongPackOptions): Promise<MgsongPack> {
	const bgm = options.bgm ?? null;
	const manifest = buildMgsongManifest(options, bgm);
	const entries: ZipEntry[] = [{ name: 'mgsong.json', data: writeJsonText(manifest) }];
	if (bgm) entries.push({ name: 'bgm.ogg', data: bgm.data });
	return {
		bytes: await zipEntries(entries),
		fileName: `${safeFileName(options.title)}.mgsong`,
		manifest,
		bgmIncluded: bgm !== null,
	};
}

/** Whether one note can be charted at all; an issue is recorded for every reason it cannot. */
function isChartable(note: Note, issues: MgsongIssue[]): boolean {
	if (!Number.isFinite(note.tick) || note.tick < 0) {
		issues.push({ kind: 'tick', tick: note.tick, message: `tick ${note.tick} cannot be negative` });
		return false;
	}
	if (!Number.isInteger(note.instrument) || note.instrument < 0 || note.instrument > 15) {
		issues.push({
			kind: 'instrument',
			tick: note.tick,
			message: `instrument ${note.instrument} is not one of 0–15`,
		});
		return false;
	}
	if (note.key < MGSONG_KEY_MIN || note.key > MGSONG_KEY_MAX) {
		issues.push({
			kind: 'key',
			tick: note.tick,
			message: `key ${note.key} is outside the format's ${MGSONG_KEY_MIN}–${MGSONG_KEY_MAX}`,
		});
		return false;
	}
	return true;
}

function byTick(first: { tick: number; note: Note }, second: { tick: number; note: Note }): number {
	return first.tick - second.tick || first.note.key - second.note.key;
}

/** Groups the scaled notes by tick and keeps one note of each chord the caller allows to collapse. */
function settleChords(
	scaled: readonly { tick: number; note: Note }[],
	chordFix: MgsongChordFix,
	sameGrid: boolean,
): MgsongChart {
	const chart: MgsongChart = {
		notes: [],
		issues: [],
		warnings: [],
		collisions: [],
		resampled: sameGrid ? 0 : scaled.length,
		sameGrid,
	};
	if (!sameGrid) chart.warnings.push(`${scaled.length} notes were moved onto the chart's tick rate`);
	for (let index = 0; index < scaled.length; ) {
		const tick = scaled[index].tick;
		const group: Note[] = [];
		while (index < scaled.length && scaled[index].tick === tick) {
			group.push(scaled[index].note);
			index += 1;
		}
		const kept = pickChartNote(tick, group, chordFix, chart);
		if (kept) chart.notes.push(kept);
	}
	return chart;
}

/** One note for a tick, the caller's favourite of a chord, or nothing when the chord is refused. */
function pickChartNote(
	tick: number,
	group: readonly Note[],
	chordFix: MgsongChordFix,
	chart: MgsongChart,
): MgsongChartNote | null {
	if (group.length > 1) {
		chart.collisions.push(tick);
		if (chordFix === 'none') {
			chart.issues.push({
				kind: 'chord',
				tick,
				message: `tick ${tick} holds ${group.length} notes, the format has no chord`,
			});
			return null;
		}
	}
	const kept = group.reduce((best, note) => (beats(best, note, chordFix) ? note : best));
	return { tick, instrument: kept.instrument, note: kept.key - MGSONG_KEY_MIN };
}

/** Whether the second note of a chord wins over the first under the chosen fix. */
function beats(best: Note, note: Note, chordFix: MgsongChordFix): boolean {
	return chordFix === 'low' ? note.key < best.key : note.key > best.key;
}

function clampGain(gain: number): number {
	if (!Number.isFinite(gain)) return 1;
	return Math.min(2, Math.max(0, gain));
}
