/**
 * Repeat analysis: where a lane's material repeats, and where to cut the blocks apart.
 *
 * A lane is read as sounding units — a note and the run of the same pitch that continues it — so a
 * long note stays one unit whatever grid it sits on. Candidate cycles of one, two, four and eight
 * bars are scored by how few distinct blocks a lane would become, and a lane with nothing genuinely
 * repeated stays whole instead of being diced into even pieces. A cut aligns to a bar line and never
 * falls inside a unit's run, so a sustain is not broken in half; a block holding two bars of silence
 * is split at the gap and trimmed to the notes around it.
 *
 * Pure analysis: song notes or MIDI events go in, tick ranges come out. A MIDI file's tick origin is
 * converted through `RepeatTimeMap`, because the file's zero is not the song's zero.
 */

import { TICKS_PER_BEAT } from '../song/time';
import type { Note } from '../song/types';

/** Ticks a bar; the analysis aligns every cut to the four-beat NBS bar. */
const TICKS_PER_BAR = TICKS_PER_BEAT * 4;
/** Cycle lengths a melodic lane may be cut at, in bars. */
const MELODIC_CANDIDATE_BARS = [1, 2, 4, 8];
/** Cycle lengths a percussion lane may be cut at; a groove has no use for an eight-bar phrase. */
const DRUM_CANDIDATE_BARS = [1, 2, 4];
/** Shortest cycle a granularity allows, in bars. */
const GRANULARITY_MIN_BARS: Record<RepeatGranularity, number> = { small: 1, medium: 2, large: 4 };
/** Cycle length a granularity aims for, in bars. */
const GRANULARITY_TARGET_BARS: Record<RepeatGranularity, number> = { small: 2, medium: 4, large: 8 };
/** A block longer than this many bars reads as one undivided passage. */
const MAX_PIECE_BARS = 8;
/** Fewer blocks than this is no cut at all. */
const MIN_PIECES = 2;
/** Average notes per block below this is too fine to be worth cutting. */
const MIN_AVG_NOTES = 2.5;
/** Share of a lane's blocks that must repeat for a cut to be worth it. */
const MIN_REUSE = 0;
/** Reuse a one-bar drum cycle needs before it wins over a coarser cycle. */
const DRUM_REUSE = 0.16;
/** A silent run this long inside a block is a gap worth splitting at, in ticks. */
const GAP_SPLIT_TICKS = TICKS_PER_BAR * 2;

/** How finely a lane may be cut. */
export type RepeatGranularity = 'small' | 'medium' | 'large';

/** One MIDI note event in the file's own ticks, as the import read it. */
export interface RepeatMidiEvent {
	tick: number;
	channel: number;
	note: number;
	durationTicks: number;
	track: number;
}

/** The MIDI file's grid in song terms: where its zero sits and how long one file tick is. */
export interface RepeatTimeMap {
	/** File ticks of silence before the first song tick. */
	silentOffset: number;
	/** File ticks per song tick. */
	deltaPerTick: number;
	/** Song ticks a MIDI grid step rounds to, when the import snapped to a grid. */
	ticksPerGrid?: number;
}

/** A lane the analysis reads: its channel, the span its clip covers and whether it is percussion. */
export interface RepeatLane {
	/** Scene lane index the answer is keyed by. */
	lane: number;
	/** MIDI channel the lane's material sits on, or `null` when it has none. */
	channel: number | null;
	/** The lane carries percussion; a note path says so itself and a MIDI path reads channel 10. */
	isDrum?: boolean;
	start: number;
	end: number;
}

/** One block to keep, in song ticks; blocks of equal content share the same name. */
export interface RepeatRange {
	start: number;
	end: number;
	/** Content label: `A`, `B`, `C`… in order of how often the block occurs. */
	name: string;
}

/** What one lane's cut produced: its blocks and the numbers behind the decision. */
export interface RepeatLaneStats {
	pieces: number;
	kinds: number;
	maxBars: number;
	periodBars: number;
	/** `1 - kinds / pieces`; zero means nothing repeats and the lane is left whole. */
	reuse: number;
}

/** The blocks one lane should be cut into, or nothing when it is not worth cutting. */
export interface LaneAnalysis {
	ranges: RepeatRange[];
	stats: RepeatLaneStats;
}

/** Every lane's blocks, keyed by lane index; a lane with no repetition is absent. */
export interface RepeatAnalysis {
	rangesByLane: Record<number, RepeatRange[]>;
	stats: Record<number, RepeatLaneStats>;
}

/** Everything the analysis reads: a lane list plus either MIDI events or song notes. */
export interface RepeatAnalysisInput {
	/** MIDI events in the file's ticks; when present the notes path is ignored. */
	events?: readonly RepeatMidiEvent[];
	/** Map from the file's ticks to song ticks; required with `events`. */
	time?: RepeatTimeMap;
	/** Song notes, the path a project takes once the MIDI file is gone. */
	notes?: readonly Note[];
	/** Song layer → MIDI channel, for the notes path. */
	channelOf?: Readonly<Record<number, number>>;
	lanes: readonly RepeatLane[];
	/** MIDI tracks the user excluded from the import. */
	excludedTracks?: readonly number[];
	granularity?: RepeatGranularity;
}

/** One sounding event in song ticks: where it starts, where the run ends, and its pitch. */
export interface RepeatEvent {
	tick: number;
	end: number;
	note: number;
	tag?: string;
}

/** One sounding unit: a note and the run of the same pitch that continues it. */
interface RepeatUnit {
	note: number;
	tag?: string;
	/** Every tick the run sounds on, ascending. */
	ticks: number[];
	startTick: number;
	endTick: number;
}

/** One scored cycle: the blocks it would produce and the numbers it is judged by. */
interface Cycle {
	ranges: RepeatRange[];
	pieces: number;
	kinds: number;
	maxBars: number;
	periodBars: number;
	reuse: number;
}

/** What a lane's kind and the chosen granularity settle before any cycle is tried. */
interface CycleProfile {
	periods: number[];
	targetPieces: number;
	minAccept: number;
	maxAccept: number;
}

/**
 * Analyses every lane and answers the blocks worth cutting it into.
 *
 * A MIDI path reads percussion as channel 10, while a note path trusts `isDrum` on the lane, because
 * a song split by layer uses the layer index as its channel and layer 9 is not a drum kit. A lane the
 * analysis leaves whole is simply absent from the answer.
 */
export function analyseRepeats(input: RepeatAnalysisInput): RepeatAnalysis {
	const result: RepeatAnalysis = { rangesByLane: {}, stats: {} };
	const granularity = input.granularity ?? 'medium';
	const excluded = new Set(input.excludedTracks ?? []);
	const events = input.events;
	const time = input.time;
	if (events !== undefined && (time === undefined || !(time.deltaPerTick > 0))) return result;
	for (const lane of input.lanes) {
		if (lane.channel === null) continue;
		const laneEvents =
			events !== undefined && time !== undefined
				? midiLaneEvents(events, lane, time, excluded)
				: noteLaneEvents(input.notes ?? [], lane, input.channelOf ?? {});
		const isDrum = events !== undefined ? lane.channel === 9 : lane.isDrum === true;
		const analysis = analyseLane(laneEvents, { ...lane, isDrum }, granularity);
		if (analysis === null || analysis.ranges.length < 2) continue;
		result.rangesByLane[lane.lane] = analysis.ranges;
		result.stats[lane.lane] = analysis.stats;
	}
	return result;
}

/**
 * The blocks one lane should be cut into, or `null` when it holds nothing worth cutting.
 *
 * The span is trimmed to the bars the material actually occupies, then each candidate cycle is cut,
 * scored and filtered; the winner is the cycle with the fewest distinct blocks, then the block count
 * closest to the target, then the shortest block.
 *
 * The winning blocks are finally split at any long silence inside them, and a lane whose blocks no
 * longer repeat is abandoned.
 */
export function analyseLane(
	events: readonly RepeatEvent[],
	lane: RepeatLane,
	granularity: RepeatGranularity = 'medium',
): LaneAnalysis | null {
	if (events.length < 2) return null;
	const units = buildUnits(events);
	if (units.length < 2) return null;
	const laneStart = Number.isFinite(lane.start) ? Math.max(0, Math.floor(lane.start)) : 0;
	let lastEnd = 0;
	for (const unit of units) lastEnd = Math.max(lastEnd, unit.endTick);
	const firstBar = Math.floor(units[0].startTick / TICKS_PER_BAR) * TICKS_PER_BAR;
	const trimmedStart = Math.max(laneStart, firstBar);
	if (lastEnd <= trimmedStart) return null;
	const totalBars = Math.max(1, Math.ceil(lastEnd / TICKS_PER_BAR));
	const endTick = totalBars * TICKS_PER_BAR;
	if (endTick <= trimmedStart) return null;
	const drum = lane.isDrum === true;
	const profile = cycleProfile(totalBars, drum, granularity);
	const candidates: Cycle[] = [];
	for (const period of profile.periods) {
		const cycle = evaluateCycle(units, period, totalBars, endTick, trimmedStart, profile);
		if (cycle !== null) candidates.push(cycle);
	}
	if (candidates.length === 0) return null;
	candidates.sort((a, b) => compareCycles(a, b, profile.targetPieces));
	const best = pickCycle(candidates, drum);
	if (best.pieces < MIN_PIECES) return null;
	const finalRanges: RepeatRange[] = [];
	for (const range of best.ranges) finalRanges.push(...splitRangeByGaps(units, range));
	if (finalRanges.length < MIN_PIECES) return null;
	const signatures = finalRanges.map((range) => signatureOf(units, range.start, range.end));
	const kinds = countUnique(signatures);
	const reuse = 1 - kinds / finalRanges.length;
	if (reuse <= MIN_REUSE) return null;
	const names = nameSignatures(signatures);
	const ranges = finalRanges.map((range, index) => ({ ...range, name: names[index] }));
	return {
		ranges,
		stats: {
			pieces: ranges.length,
			kinds,
			maxBars: maxPieceBars(ranges),
			periodBars: best.periodBars,
			reuse,
		},
	};
}

/** The events of one lane read from a MIDI file, converted to song ticks and sorted. */
function midiLaneEvents(
	events: readonly RepeatMidiEvent[],
	lane: RepeatLane,
	time: RepeatTimeMap,
	excluded: ReadonlySet<number>,
): RepeatEvent[] {
	const out: RepeatEvent[] = [];
	if (lane.channel === null) return out;
	for (const event of events) {
		if (excluded.has(event.track) || event.channel !== lane.channel) continue;
		const tick = toSongTick(event.tick, time);
		const end = Math.max(toSongEnd(event.tick, event.durationTicks, time), tick + 1);
		out.push({ tick, end, note: event.note });
	}
	out.sort((a, b) => a.tick - b.tick || b.note - a.note);
	return out;
}

/** The events of one lane read from song notes, grouped by channel or by layer when unmapped. */
function noteLaneEvents(
	notes: readonly Note[],
	lane: RepeatLane,
	channelOf: Readonly<Record<number, number>>,
): RepeatEvent[] {
	const out: RepeatEvent[] = [];
	if (lane.channel === null) return out;
	const wanted = String(lane.channel);
	for (const note of notes) {
		if (!Number.isFinite(note.tick)) continue;
		const layerChannel = channelOf[note.layer];
		if (layerChannel === undefined) {
			if (String(note.layer) !== wanted) continue;
		} else if (String(layerChannel) !== wanted) {
			continue;
		}
		const tick = Math.max(0, Math.floor(note.tick));
		out.push({
			tick,
			end: tick + 1,
			note: Number.isFinite(note.key) ? note.key : 0,
			tag: Number.isFinite(note.instrument) ? String(note.instrument) : '',
		});
	}
	out.sort((a, b) => a.tick - b.tick || b.note - a.note || compareTags(a.tag, b.tag));
	return out;
}

/** A file tick as a song tick, snapped to the grid the import used when it had one. */
function toSongTick(midiTick: number, time: RepeatTimeMap): number {
	const raw = (midiTick - time.silentOffset) / time.deltaPerTick;
	if (!Number.isFinite(raw)) return 0;
	const grid = time.ticksPerGrid ?? 1;
	if (grid > 1) return Math.floor(Math.round(raw / grid) * grid);
	return Math.floor(raw);
}

/** The end of a file note as a song tick; a note with no duration still lasts one tick. */
function toSongEnd(midiTick: number, durationTicks: number, time: RepeatTimeMap): number {
	const duration = Number.isFinite(durationTicks) && durationTicks > 0 ? durationTicks : 1;
	const raw = (midiTick + duration - time.silentOffset) / time.deltaPerTick;
	if (!Number.isFinite(raw)) return toSongTick(midiTick, time) + 1;
	return Math.floor(raw);
}

/** Merges the runs of one pitch that touch end to start into one sounding unit. */
function buildUnits(events: readonly RepeatEvent[]): RepeatUnit[] {
	const units: RepeatUnit[] = [];
	let current: RepeatUnit | null = null;
	for (const event of events) {
		if (
			current !== null &&
			event.note === current.note &&
			event.tag === current.tag &&
			event.tick === current.endTick
		) {
			current.ticks.push(event.tick);
			current.endTick = event.end;
			continue;
		}
		current = {
			note: event.note,
			tag: event.tag,
			ticks: [event.tick],
			startTick: event.tick,
			endTick: event.end,
		};
		units.push(current);
	}
	return units;
}

/** First unit index whose start is at or past a tick, the binary search every scan begins with. */
function lowerBound(units: readonly RepeatUnit[], tick: number): number {
	let low = 0;
	let high = units.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (units[middle].startTick < tick) low = middle + 1;
		else high = middle;
	}
	return low;
}

/** Every sounding tick inside a window, with its pitch and the end of the run it belongs to. */
function ticksIn(
	units: readonly RepeatUnit[],
	start: number,
	end: number,
): { tick: number; end: number; note: number; tag?: string }[] {
	const found: { tick: number; end: number; note: number; tag?: string }[] = [];
	let index = lowerBound(units, start);
	if (index > 0 && units[index - 1].endTick > start) index -= 1;
	for (; index < units.length; index += 1) {
		const unit = units[index];
		if (unit.startTick >= end) break;
		for (const tick of unit.ticks) {
			if (tick >= start && tick < end) {
				found.push({ tick, end: unit.endTick, note: unit.note, tag: unit.tag });
			}
		}
	}
	return found;
}

/** Cut ticks for one cycle: the trimmed start, every bar the cycle crosses, then the song end. */
function buildCutsForPeriod(
	totalBars: number,
	periodBars: number,
	endTick: number,
	startTick: number,
): number[] {
	const start = Math.max(0, Math.floor(startTick));
	const cuts = [start];
	const startBar = Math.floor(start / TICKS_PER_BAR);
	for (let bar = startBar + periodBars; bar < totalBars; bar += periodBars) {
		cuts.push(bar * TICKS_PER_BAR);
	}
	if (cuts[cuts.length - 1] < endTick) cuts.push(endTick);
	return cuts;
}

/** The content of one block: its length plus every sounding tick relative to its start. */
function signatureOf(units: readonly RepeatUnit[], start: number, end: number): string {
	const parts = [String(end - start)];
	for (const note of ticksIn(units, start, end)) {
		parts.push(`${note.tick - start}:${note.note}${note.tag ? `@${note.tag}` : ''}`);
	}
	return parts.join(',');
}

/** Blocks for one cycle, dropping the ones no note sounds in. */
function nonEmptyRanges(units: readonly RepeatUnit[], cuts: readonly number[]): RepeatRange[] {
	const ranges: RepeatRange[] = [];
	for (let index = 0; index + 1 < cuts.length; index += 1) {
		const start = cuts[index];
		const end = cuts[index + 1];
		if (end <= start || ticksIn(units, start, end).length === 0) continue;
		ranges.push({ start, end, name: '' });
	}
	return ranges;
}

/** The longest block of a list, in bars. */
function maxPieceBars(ranges: readonly RepeatRange[]): number {
	let bars = 0;
	for (const range of ranges) bars = Math.max(bars, range.end - range.start);
	return bars / TICKS_PER_BAR;
}

/** Splits one block at any long silence inside it and trims each part to its notes' bars. */
function splitRangeByGaps(units: readonly RepeatUnit[], range: RepeatRange): RepeatRange[] {
	if (range.end <= range.start) return [];
	const notes = ticksIn(units, range.start, range.end).sort((a, b) => a.tick - b.tick);
	if (notes.length === 0) return [];
	const segments: { first: number; lastEnd: number }[] = [];
	let current = { first: notes[0].tick, lastEnd: notes[0].end };
	for (const note of notes.slice(1)) {
		if (note.tick - current.lastEnd >= GAP_SPLIT_TICKS) {
			segments.push(current);
			current = { first: note.tick, lastEnd: note.end };
			continue;
		}
		current.lastEnd = Math.max(current.lastEnd, note.end);
	}
	segments.push(current);
	const out: RepeatRange[] = [];
	for (const segment of segments) {
		const start = Math.max(range.start, Math.floor(segment.first / TICKS_PER_BAR) * TICKS_PER_BAR);
		let end = Math.min(range.end, Math.ceil(segment.lastEnd / TICKS_PER_BAR) * TICKS_PER_BAR);
		if (end <= start) end = Math.min(range.end, start + TICKS_PER_BAR);
		if (end > start) out.push({ start, end, name: '' });
	}
	return out;
}

/** The number of distinct signatures a list holds. */
function countUnique(signatures: readonly string[]): number {
	return new Set(signatures).size;
}

/** Labels blocks by content: the most frequent block is `A`, the next `B`, and so on. */
function nameSignatures(signatures: readonly string[]): string[] {
	const counts = new Map<string, number>();
	for (const signature of signatures) counts.set(signature, (counts.get(signature) ?? 0) + 1);
	const ordered = [...counts.keys()].sort(
		(a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || compareTags(a, b),
	);
	const labels = new Map(ordered.map((signature, index) => [signature, kindLabel(index)]));
	return signatures.map((signature) => labels.get(signature) ?? 'A');
}

/** Spreadsheet-style label of a kind: `0` is `A`, `25` is `Z`, `26` is `AA`. */
function kindLabel(index: number): string {
	let label = '';
	let value = index;
	do {
		label = String.fromCharCode(65 + (value % 26)) + label;
		value = Math.floor(value / 26) - 1;
	} while (value >= 0);
	return label;
}

/** What a lane's kind and the chosen granularity settle before any cycle is tried. */
function cycleProfile(
	totalBars: number,
	drum: boolean,
	granularity: RepeatGranularity,
): CycleProfile {
	const minBars = drum ? 1 : GRANULARITY_MIN_BARS[granularity];
	const allowed = drum ? DRUM_CANDIDATE_BARS : MELODIC_CANDIDATE_BARS;
	const periods = allowed.filter((bars) => bars >= minBars);
	const targetPieces = drum
		? clamp(Math.round(totalBars), 4, 512)
		: clamp(Math.round(totalBars / GRANULARITY_TARGET_BARS[granularity]), 4, 96);
	const maxPieces = drum
		? Math.min(600, Math.max(8, totalBars + 4))
		: Math.min(256, Math.max(8, totalBars));
	const minAccept = Math.max(MIN_PIECES, Math.round(targetPieces * 0.4));
	const preferred = Math.max(Math.round(targetPieces * 2), 8);
	const maxAccept = Math.max(minAccept, Math.min(maxPieces, preferred));
	return {
		periods: periods.length > 0 ? periods : [Math.max(1, minBars)],
		targetPieces,
		minAccept,
		maxAccept,
	};
}

/** Cuts a lane at one cycle length and scores the blocks, or rejects the cycle. */
function evaluateCycle(
	units: readonly RepeatUnit[],
	period: number,
	totalBars: number,
	endTick: number,
	startTick: number,
	profile: CycleProfile,
): Cycle | null {
	if (period > totalBars) return null;
	const cuts = buildCutsForPeriod(totalBars, period, endTick, startTick);
	const ranges = nonEmptyRanges(units, cuts);
	const pieces = ranges.length;
	if (pieces < profile.minAccept || pieces > profile.maxAccept) return null;
	const signatures = ranges.map((range) => signatureOf(units, range.start, range.end));
	let noteCount = 0;
	for (const range of ranges) noteCount += ticksIn(units, range.start, range.end).length;
	const kinds = countUnique(signatures);
	const maxBars = maxPieceBars(ranges);
	const avgNotes = noteCount / pieces;
	const reuse = 1 - kinds / pieces;
	if (maxBars > MAX_PIECE_BARS * 1.5) return null;
	if (avgNotes < MIN_AVG_NOTES * 0.4) return null;
	if (reuse <= MIN_REUSE) return null;
	return { ranges, pieces, kinds, maxBars, periodBars: period, reuse };
}

/** Fewest distinct blocks first, then the block count closest to the target, then the shortest. */
function compareCycles(a: Cycle, b: Cycle, targetPieces: number): number {
	if (a.kinds !== b.kinds) return a.kinds - b.kinds;
	const distance = Math.abs(a.pieces - targetPieces) - Math.abs(b.pieces - targetPieces);
	if (distance !== 0) return distance;
	if (a.maxBars !== b.maxBars) return a.maxBars - b.maxBars;
	return a.periodBars - b.periodBars;
}

/** A drum kit keeps its one-bar groove when that cycle already repeats, else takes the winner. */
function pickCycle(candidates: readonly Cycle[], drum: boolean): Cycle {
	if (!drum) return candidates[0];
	const oneBar = candidates.find((candidate) => candidate.periodBars === 1);
	if (oneBar === undefined) return candidates[0];
	return oneBar.reuse >= DRUM_REUSE ? oneBar : candidates[0];
}

/** Total order on two tags, with a missing tag sorting before every instrument. */
function compareTags(a: string | undefined, b: string | undefined): number {
	const left = a ?? '';
	const right = b ?? '';
	if (left === right) return 0;
	return left < right ? -1 : 1;
}

/** A value settled into a closed range. */
function clamp(value: number, low: number, high: number): number {
	return value < low ? low : value > high ? high : value;
}
