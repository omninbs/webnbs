/**
 * Which proposals a pass accepts: the greedy walk that turns candidates into a removal set.
 *
 * The walk takes the cheapest proposal per note first and skips every proposal it can no longer
 * charge to the level's budget, but it refuses any proposal that would leave a moment silent or strip
 * a layer past its floor. Both guards are checked before a proposal is accepted, so a refusal costs
 * nothing and the walk never has to undo one.
 *
 * The budget is a ceiling rather than a promise: a song whose every moment is already thin runs out
 * of safe proposals before it runs out of budget, and that is the right answer for it.
 *
 * `duplicate` is exempt from the budget and from both guards, because removing a repeated note is a
 * precondition of every level rather than a choice a level makes, and no guard is protecting
 * anything: the twin of the note that goes is still there. `ghost` is exempt from the budget but
 * still counted against it, because a note under the hearing floor is free to lose but not free to
 * hide behind: the walk keeps scanning past the spent budget rather than ending, so a free proposal
 * that sorts late is still taken.
 */

import type { ViewNote as Note } from '../tracks/view';
import type { CompressModel, CompressRule } from './types';
import {
	COST_CEILING_BASE,
	COST_CEILING_SLOPE,
	MAX_REMOVAL_BASE,
	MAX_REMOVAL_CEILING,
	MAX_REMOVAL_FLOOR,
	MAX_REMOVAL_SLOPE,
	VOICE_FLOOR,
} from './tables';
import { RULES, type Candidate, type RuleContext } from './rules';
import { damageCost, unitCost } from './score';

/** The result of a walk: what it removes, and the level it was measuring against. */
export interface Removal {
	removed: readonly Note[];
	rules: Record<CompressRule, number>;
	/** Notes the level asked for; `0` at the level that only removes redundant notes. */
	budget: number;
}

/**
 * The notes a pass removes, cheapest proposal first.
 *
 * Acceptance is all-or-nothing per proposal so a group either goes together or stays together,
 * which keeps a chord's doubling from ending up half removed.
 */
export function selectRemovals(
	candidates: readonly Candidate[],
	context: RuleContext,
	quality: number,
	model: CompressModel,
): Removal {
	const budget = removalBudget(context, quality);
	const ceiling = COST_CEILING_BASE + COST_CEILING_SLOPE * (1 - quality);
	const maxRemoval = clamp(
		MAX_REMOVAL_BASE + MAX_REMOVAL_SLOPE * (1 - quality),
		MAX_REMOVAL_FLOOR,
		MAX_REMOVAL_CEILING,
	);
	const removed = new Set<number>();
	const rules = emptyTally();
	const layerTotal = countBy(context.notes, (note) => note.layer);
	const layerLeft = new Map(layerTotal);
	const tickLeft = countBy(context.notes, (note) => note.tick);
	const ordered = candidates
		.map((candidate) => ({ candidate, unit: unitCost(candidate, context, model) }))
		.sort((a, b) => a.unit - b.unit);
	let charged = 0;
	for (const { candidate } of ordered) {
		const unguarded = candidate.rule === 'duplicate';
		const budgetless = unguarded || candidate.rule === 'ghost';
		if (!budgetless && charged >= budget) continue;
		if (!unguarded && damageCost(candidate, context) > ceiling) continue;
		const fresh = freshNotes(candidate, removed);
		if (fresh.length === 0) continue;
		if (!unguarded && !fits(candidate, fresh, { tickLeft, layerLeft, layerTotal, maxRemoval })) continue;
		for (const note of fresh) {
			removed.add(note.id);
			layerLeft.set(note.layer, (layerLeft.get(note.layer) ?? 0) - 1);
			tickLeft.set(note.tick, (tickLeft.get(note.tick) ?? 0) - 1);
			rules[candidate.rule]++;
		}
		if (!unguarded) charged += fresh.length;
	}
	return { removed: context.notes.filter((note) => removed.has(note.id)), rules, budget };
}

/** The notes a proposal removes that no earlier proposal already took. */
function freshNotes(candidate: Candidate, removed: ReadonlySet<number>): Note[] {
	return candidate.notes.filter((note) => !removed.has(note.id));
}

interface Guards {
	tickLeft: ReadonlyMap<number, number>;
	layerLeft: ReadonlyMap<number, number>;
	layerTotal: ReadonlyMap<number, number>;
	maxRemoval: number;
}

/**
 * Whether a proposal keeps every moment sounding and every layer above its floor.
 *
 * The floor is both absolute and proportional, so a two-note layer is never emptied by a small
 * proportional allowance and a large layer cannot be halved by accident at a light level.
 */
function fits(candidate: Candidate, fresh: readonly Note[], guards: Guards): boolean {
	const perTick = countBy(fresh, (note) => note.tick);
	const perLayer = countBy(fresh, (note) => note.layer);
	if (candidate.rule !== 'retrigger') {
		for (const [tick, count] of perTick) if ((guards.tickLeft.get(tick) ?? 0) - count < 1) return false;
	}
	for (const [layer, count] of perLayer) {
		const total = guards.layerTotal.get(layer) ?? 0;
		const floor = Math.max(VOICE_FLOOR, Math.round(total * (1 - guards.maxRemoval)));
		if ((guards.layerLeft.get(layer) ?? 0) - count < floor) return false;
	}
	return true;
}

/** How many notes the level may remove, counted over the layers the pass may touch. */
function removalBudget(context: RuleContext, quality: number): number {
	const compressible = context.notes.filter((note) => context.compressible.has(note.layer)).length;
	return Math.min(Math.round(compressible * (1 - quality)), Math.max(0, compressible - 1));
}

function countBy(notes: readonly Note[], keyOf: (note: Note) => number): Map<number, number> {
	const counts = new Map<number, number>();
	for (const note of notes) counts.set(keyOf(note), (counts.get(keyOf(note)) ?? 0) + 1);
	return counts;
}

function emptyTally(): Record<CompressRule, number> {
	const tally = {} as Record<CompressRule, number>;
	for (const rule of RULES) tally[rule] = 0;
	return tally;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}
