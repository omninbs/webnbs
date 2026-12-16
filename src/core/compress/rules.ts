/**
 * The rule set: one routine per way a note can be redundant, and the table that names them.
 *
 * Rules propose removals; they never decide them. A proposal is a group of notes that sound
 * together or in sequence, so a rule can say "this octave doubling goes" as one thing rather than
 * note by note, which is what lets the selection weigh a group against a group.
 *
 * No proposal ever contains an anchored note (the first attack of a layer, a bar line, the end of a
 * phrase, the kick, an even-beat snare), whatever the rule believes: the filter sits in
 * `deriveCandidates`, the one place candidates are made.
 *
 * | Rule | Fires at quality | What it takes away | Why that is redundant |
 * | --- | --- | --- | --- |
 * | `duplicate` | every level | the quieter twin of an identical note | the two are one sound |
 * | `ghost` | `0.95` and below | notes under the hearing floor | inaudible |
 * | `retrigger` | `0.90` and below | a note hit again while the first still rings | one sustained sound |
 * | `octave` | `0.95` and below | inner octaves, keeping the outer voice | the pitch class already sounds |
 * | `ornament` | `0.85` and below | short off-beat notes that are no chord tone | a passing gesture |
 * | `third` | `0.80` and below | the third of a chord of three or more notes | the root and fifth still define it |
 * | `fifth` | `0.75` and below | the fifth of a chord of two or more notes | the root still defines it |
 * | `density` | `0.70` and below | every second onset of a four-beat window | a slower version of the figure |
 * | `percussion` | `0.65` and below | the surplus of a hat or click grid | texture, not rhythm |
 * | `melody` | `0.30` and below | short off-beat melody notes | an ornament on the tune |
 *
 * A song under `SPARSE_NOTES` keeps the four rules that thin a layer's own rhythm (`ornament`,
 * `density`, `percussion`, `melody`) switched off at every level: at that size a layer's notes are
 * the writing itself, not padding around it.
 */

import { volumeLevelFromGain } from '../music/gain';
import type { ViewNote as Note } from '../tracks/view';
import type { CompressModel, CompressRule } from './types';
import {
	BASS_DRUM,
	BASS_INSTRUMENTS,
	DENSITY_WINDOW_BEATS,
	INAUDIBLE_VOLUME_LEVEL,
	PERCUSSION_INSTRUMENTS,
	PERCUSSION_KEEP,
	PERCUSSION_KEEP_DENSE,
	RULE_ACTIVATION,
	SNARE_DRUM,
	SPARSE_SKIPS,
} from './tables';
import {
	groupNotes,
	isChordTone,
	pitchClass,
	retriggerRuns,
	type ChordGroup,
	type Grid,
	type MaskEntry,
	type Structure,
} from './analyse';

/** One proposal: the notes a rule would remove, and the rule that proposed them. */
export interface Candidate {
	rule: CompressRule;
	notes: readonly Note[];
}

/** Everything the rules read, built once per pass. */
export interface RuleContext {
	notes: readonly Note[];
	grid: Grid;
	structure: Structure;
	/** Ids no proposal may contain. */
	anchors: ReadonlySet<number>;
	shortIds: ReadonlySet<number>;
	chords: ReadonlyMap<string, ChordGroup>;
	masking: ReadonlyMap<string, MaskEntry>;
	/** Layer indexes that may lose notes at all. */
	compressible: ReadonlySet<number>;
	/** Layer indexes thinned at half pressure. */
	lightened: ReadonlySet<number>;
	model: CompressModel;
	tempo: number;
	pseudoSustain: boolean;
}

/** Notes a rule may consider, i.e. everything outside an excluded layer. */
export function compressibleNotes(context: RuleContext): Note[] {
	return context.notes.filter((note) => context.compressible.has(note.layer));
}

function duplicateCandidates(context: RuleContext): Candidate[] {
	const groups = groupNotes(compressibleNotes(context), (note) => `${note.tick}:${note.instrument}:${note.key}`);
	const candidates: Candidate[] = [];
	for (const group of groups.values()) {
		if (group.length < 2) continue;
		const survivor = survivorOf(group, context, (note) => note.gain);
		const losers = group.filter((note) => note !== survivor);
		if (losers.length > 0) candidates.push({ rule: 'duplicate', notes: losers });
	}
	return candidates;
}

function ghostCandidates(context: RuleContext): Candidate[] {
	return compressibleNotes(context)
		.filter((note) => volumeLevelFromGain(note.gain) < INAUDIBLE_VOLUME_LEVEL)
		.map((note) => ({ rule: 'ghost' as const, notes: [note] }));
}

function retriggerCandidates(context: RuleContext): Candidate[] {
	if (!context.pseudoSustain) return [];
	return retriggerRuns(compressibleNotes(context), context.tempo).map((run) => ({
		rule: 'retrigger' as const,
		notes: run.slice(1),
	}));
}

function octaveCandidates(context: RuleContext): Candidate[] {
	if (context.structure.funky) return [];
	const groups = groupNotes(
		compressibleNotes(context).filter((note) => !PERCUSSION_INSTRUMENTS.has(note.instrument)),
		(note) => `${note.tick}:${note.instrument}:${pitchClass(note.key)}`,
	);
	const candidates: Candidate[] = [];
	for (const group of groups.values()) {
		if (group.length < 2) continue;
		const survivor = survivorOf(group, context, (note) => note.key);
		const losers = group.filter((note) => note !== survivor);
		if (losers.length > 0) candidates.push({ rule: 'octave', notes: losers });
	}
	return candidates;
}

function ornamentCandidates(context: RuleContext): Candidate[] {
	const candidates: Candidate[] = [];
	for (const note of compressibleNotes(context)) {
		if (isSustainedRole(note) || !context.shortIds.has(note.id)) continue;
		if (isStrongBeat(note, context.grid)) continue;
		if (isChordTone(context.chords, note)) continue;
		candidates.push({ rule: 'ornament', notes: [note] });
	}
	return candidates;
}

function thirdCandidates(context: RuleContext): Candidate[] {
	if (context.structure.atonal) return [];
	const candidates: Candidate[] = [];
	for (const note of compressibleNotes(context)) {
		const group = context.chords.get(`${note.tick}:${note.instrument}`);
		if (!group || group.members.length < 3 || group.root === note) continue;
		if (isStrongBeat(note, context.grid)) continue;
		const interval = pitchClass(note.key - group.root.key);
		if (interval === 3 || interval === 4) candidates.push({ rule: 'third', notes: [note] });
	}
	return candidates;
}

function fifthCandidates(context: RuleContext): Candidate[] {
	if (context.structure.atonal) return [];
	const candidates: Candidate[] = [];
	for (const note of compressibleNotes(context)) {
		const group = context.chords.get(`${note.tick}:${note.instrument}`);
		if (!group || group.members.length < 2 || group.root === note) continue;
		if (pitchClass(note.key - group.root.key) === 7) candidates.push({ rule: 'fifth', notes: [note] });
	}
	return candidates;
}

function densityCandidates(context: RuleContext): Candidate[] {
	const window = context.grid.ticksPerBeat * DENSITY_WINDOW_BEATS;
	const candidates: Candidate[] = [];
	for (const [layer, notes] of groupNotes(compressibleNotes(context), (note) => String(note.layer))) {
		if (Number(layer) === context.structure.melodyLayer) continue;
		for (const bucket of groupNotes(notes, (note) => String(Math.floor(note.tick / window))).values()) {
			const ordered = bucket.sort(byTick);
			const losers = ordered.filter((_, index) => index % 2 === 1);
			if (losers.length > 0) candidates.push({ rule: 'density', notes: losers });
		}
	}
	return candidates;
}

function percussionCandidates(context: RuleContext): Candidate[] {
	const grid = compressibleNotes(context).filter(
		(note) =>
			PERCUSSION_INSTRUMENTS.has(note.instrument) &&
			note.instrument !== BASS_DRUM &&
			note.instrument !== SNARE_DRUM,
	);
	if (grid.length === 0) return [];
	const share = context.structure.densePercussion ? PERCUSSION_KEEP_DENSE : PERCUSSION_KEEP[context.model];
	const ordered = grid.sort(
		(a, b) => (a.tick % context.grid.ticksPerBeat) - (b.tick % context.grid.ticksPerBeat) || a.tick - b.tick,
	);
	const surplus = ordered.slice(Math.ceil(ordered.length * share));
	return surplus.length > 0 ? [{ rule: 'percussion', notes: surplus }] : [];
}

function melodyCandidates(context: RuleContext): Candidate[] {
	const candidates: Candidate[] = [];
	for (const note of compressibleNotes(context)) {
		if (context.structure.melodyLayer >= 0 && note.layer !== context.structure.melodyLayer) continue;
		if (PERCUSSION_INSTRUMENTS.has(note.instrument) || !context.shortIds.has(note.id)) continue;
		if (isStrongBeat(note, context.grid)) continue;
		candidates.push({ rule: 'melody', notes: [note] });
	}
	return candidates;
}

/** Every rule, in the order candidates are proposed. */
const RULE_DERIVERS: Record<CompressRule, (context: RuleContext) => Candidate[]> = {
	duplicate: duplicateCandidates,
	ghost: ghostCandidates,
	retrigger: retriggerCandidates,
	octave: octaveCandidates,
	ornament: ornamentCandidates,
	third: thirdCandidates,
	fifth: fifthCandidates,
	density: densityCandidates,
	percussion: percussionCandidates,
	melody: melodyCandidates,
};

export const RULES: readonly CompressRule[] = Object.keys(RULE_DERIVERS) as CompressRule[];

/**
 * Every proposal the enabled rules make at `quality`, with anchored notes filtered out.
 *
 * A rule is enabled while the level is at or below its activation threshold, so the highest level
 * proposes nothing but duplicates and the strongest proposes everything; a sparse song additionally
 * keeps the rules that thin a layer's own rhythm switched off. A proposal that loses all of its
 * notes to the anchor filter disappears rather than becoming an empty deletion.
 *
 * A duplication is settled before any level-conditional rule is asked about the note: a twin is
 * redundant whatever else it also looks like, and a level must never spend budget on one.
 */
export function deriveCandidates(context: RuleContext, quality: number): Candidate[] {
	const candidates: Candidate[] = [];
	const settled = new Set<number>();
	for (const rule of RULES) {
		if (quality > RULE_ACTIVATION[rule]) continue;
		if (context.structure.sparse && SPARSE_SKIPS.has(rule)) continue;
		for (const proposed of RULE_DERIVERS[rule](context)) {
			const notes = proposed.notes.filter((note) => !context.anchors.has(note.id) && !settled.has(note.id));
			if (notes.length === 0) continue;
			candidates.push({ rule, notes });
			if (rule === 'duplicate') for (const note of notes) settled.add(note.id);
		}
	}
	return candidates;
}

/** The note a group keeps: an anchored one if there is one, otherwise the highest ranked. */
function survivorOf(group: readonly Note[], context: RuleContext, rank: (note: Note) => number): Note {
	let best = group[0];
	for (const note of group) {
		if (context.anchors.has(best.id)) continue;
		if (context.anchors.has(note.id) || rank(note) > rank(best)) best = note;
	}
	return best;
}

/** Whether a note belongs to a role the model never thins as an ornament. */
function isSustainedRole(note: Note): boolean {
	return PERCUSSION_INSTRUMENTS.has(note.instrument) || BASS_INSTRUMENTS.has(note.instrument);
}

/** Whether a note sits on a beat the model treats as structural, i.e. the beat or its half. */
function isStrongBeat(note: Note, grid: Grid): boolean {
	const position = note.tick % grid.ticksPerBeat;
	return position === 0 || position === Math.floor(grid.ticksPerBeat / 2);
}

function byTick(a: Note, b: Note): number {
	return a.tick - b.tick;
}
