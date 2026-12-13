/**
 * Shared vocabulary of the lossy compression transform.
 *
 * Compression trades note count for fidelity: the level says what share of the notes the arranger
 * wants to keep, and the rules decide which notes carry the least information. Nothing here names a
 * surface, a store or a file, so the transform can run in a worker as well as in the app.
 *
 * The counting fields are the whole contract. `kept` plus `removed` is `total`, and `moved` counts
 * notes the hole filler pulled to another layer — a move changes `layer` and nothing else, so pitch,
 * instrument and velocity of every surviving note are identical to what the caller passed in.
 */

import type { EditOp } from '../edit/ops';

/** The two strategies over one candidate set; they differ in what they consider costly. */
export type CompressModel = 'heuristic' | 'perceptual';

/**
 * Ways to remove a note without changing what the listener hears.
 *
 * Each value is one rule in the table of `rules.ts`; the name is what a report tallies, so a caller
 * can explain a pass without knowing which routine proposed what.
 */
export type CompressRule =
	| 'duplicate'
	| 'ghost'
	| 'retrigger'
	| 'octave'
	| 'ornament'
	| 'third'
	| 'fifth'
	| 'density'
	| 'percussion'
	| 'melody';

/** What the caller asks for; only `quality` is required. */
export interface CompressOptions {
	/** Target quality, `0`–`1`: the share of the notes to keep. */
	quality: number;
	/** Strategy, `heuristic` by default. */
	model?: CompressModel;
	/** Layer indexes whose notes are never touched and never counted. */
	excludedLayers?: readonly number[];
	/** Layer indexes whose proposals sort behind every other, so the budget reaches them last. */
	lightenLayers?: readonly number[];
	/** Grid a beat spans; defaults to the model's four ticks. */
	ticksPerBeat?: number;
	/** Collapse a note hit again before it decays into its first hit. */
	pseudoSustain?: boolean;
	/** Pull isolated notes into the holes a removal leaves; `true` by default. */
	reorder?: boolean;
}

/** A dry run of a pass: what it would keep, remove and move. */
export interface CompressEstimate {
	total: number;
	kept: number;
	removed: number;
	moved: number;
	/** Share of the song's audible weight the pass takes away, `0`–`1`. */
	audibleLossRatio: number;
}

/** What a pass did, and why. */
export interface CompressReport extends CompressEstimate {
	quality: number;
	model: CompressModel;
	/** Notes the level asked for; `0` means only redundant notes go. */
	budget: number;
	/** Notes the anchors held back whatever the level said. */
	anchored: number;
	/** Removals per rule, so a caller can say what went. */
	rules: Record<CompressRule, number>;
}

/** The ops to commit as one undo step, plus the report that explains them. */
export interface CompressResult {
	ops: EditOp[];
	report: CompressReport;
}
