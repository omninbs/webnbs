/**
 * Lossy song compression: a pure transform that thins dense passages at a chosen level.
 *
 * The pass reads a song and answers with the ops that would thin it, never touching the document, so
 * an arranger can dry-run a level, undo it as one step, or discard it without a trace. Estimation
 * and application run the same planning pass, which is why the number a slider shows is the number
 * the apply commits.
 *
 * The transform only ever removes notes and moves a note to another layer. A surviving note keeps
 * its pitch, instrument, pan, detune and velocity exactly, and no move lands on a slot a survivor
 * still occupies: what a level changes is note count and layer packing, nothing else. See
 * `rules.ts` for the rule table and `tables.ts` for every threshold it decides by.
 */

import type { EditOp } from '../edit/ops';
import { VELOCITY_MAX, type Note, type Song } from '../song/types';
import {
	anchorIds,
	analyseStructure,
	chordGroups,
	gridFor,
	isMasked,
	maskingIndex,
	shortNoteIds,
	type Grid,
	type MaskEntry,
} from './analyse';
import { fillHoles } from './reorder';
import { deriveCandidates, type RuleContext } from './rules';
import { selectRemovals } from './select';
import { DEFAULT_COMPRESS_MODEL, INAUDIBLE_VELOCITY } from './tables';
import type { CompressEstimate, CompressModel, CompressOptions, CompressReport, CompressResult } from './types';

export { COMPRESS_LEVELS, DEFAULT_COMPRESS_MODEL, DEFAULT_COMPRESS_QUALITY } from './tables';
export type {
	CompressEstimate,
	CompressModel,
	CompressOptions,
	CompressReport,
	CompressResult,
	CompressRule,
} from './types';

/**
 * A dry run of the pass, in the same shape a caller reads after applying it.
 *
 * Estimating costs as much as applying, because the only honest estimate is the pass itself; the
 * caller decides whether to spend it twice.
 */
export function estimate(song: Song, options: CompressOptions): CompressEstimate {
	return plan(song, options).report;
}

/**
 * The ops that thin the song at `options.quality`, plus the report that explains them.
 *
 * The caller commits the whole list as one step, so a compression is one undo away from the dense
 * original. An empty list means the pass would change nothing.
 */
export function compress(song: Song, options: CompressOptions): CompressResult {
	return plan(song, options);
}

function plan(song: Song, options: CompressOptions): CompressResult {
	const quality = clamp(options.quality, 0, 1);
	const model = options.model ?? DEFAULT_COMPRESS_MODEL;
	const context = buildContext(song, gridFor(song, options.ticksPerBeat), model, options);
	const selection = selectRemovals(deriveCandidates(context, quality), context, quality, model);
	const removedIds = new Set(selection.removed.map((note) => note.id));
	const moved =
		options.reorder === false ? [] : fillHoles(song, removedIds, (layer) => context.compressible.has(layer));
	const ops: EditOp[] = [];
	if (removedIds.size > 0) ops.push({ kind: 'remove-notes', ids: [...removedIds] });
	if (moved.length > 0) ops.push({ kind: 'replace-notes', notes: moved });
	const report: CompressReport = {
		total: song.notes.length,
		kept: song.notes.length - removedIds.size,
		removed: removedIds.size,
		moved: moved.length,
		audibleLossRatio: audibleLoss(song.notes, removedIds),
		quality,
		model,
		budget: selection.budget,
		anchored: context.anchors.size,
		rules: selection.rules,
	};
	return { ops, report };
}

function buildContext(song: Song, grid: Grid, model: CompressModel, options: CompressOptions): RuleContext {
	const excluded = new Set(options.excludedLayers ?? []);
	const compressible = new Set<number>();
	for (let layer = 0; layer < song.layers.length; layer++) if (!excluded.has(layer)) compressible.add(layer);
	return {
		notes: song.notes,
		grid,
		structure: analyseStructure(song.notes, grid),
		anchors: anchorIds(song, grid),
		shortIds: shortNoteIds(song.notes),
		chords: chordGroups(song.notes),
		masking: maskingIndex(song.notes),
		compressible,
		lightened: new Set(options.lightenLayers ?? []),
		model,
		tempo: song.tempo,
		pseudoSustain: options.pseudoSustain === true,
	};
}

/**
 * Share of the song's audible weight the pass takes away, `0`–`1`.
 *
 * A note weighs its share of full velocity, discounted to nothing when it sits under the hearing
 * floor or a louder neighbour masks it, so removing a shadowed duplicate or a silent note barely
 * moves the number while removing a lone downbeat costs its full weight.
 */
function audibleLoss(notes: readonly Note[], removedIds: ReadonlySet<number>): number {
	const masking = maskingIndex(notes);
	let total = 0;
	let lost = 0;
	for (const note of notes) {
		const weight = audibleWeight(masking, note);
		total += weight;
		if (removedIds.has(note.id)) lost += weight;
	}
	return total > 0 ? lost / total : 0;
}

function audibleWeight(masking: ReadonlyMap<string, MaskEntry>, note: Note): number {
	if (note.velocity < INAUDIBLE_VELOCITY || isMasked(masking, note)) return 0;
	return note.velocity / VELOCITY_MAX;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}
