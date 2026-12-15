/**
 * What a proposal costs the listener, on the five axes the model weighs.
 *
 * A cost is not a measurement: it only has to order two proposals against each other and decide
 * which side of a level's ceiling one sits on, so the axes are weighed from a table and added.
 *
 * The `heuristic` strategy reads the axes alone. The `perceptual` strategy discounts a note a
 * louder neighbour already masks and a note played on a quiet instrument, and charges more for a
 * layer the caller asked to lighten — the same candidates, ordered differently, which is the whole
 * difference between the two models.
 */

import type { ViewNote as Note } from '../tracks/view';
import type { CompressModel } from './types';
import { isChordTone, isMasked, type ChordGroup } from './analyse';
import {
	AUDIBLE_FEE,
	BASS_INSTRUMENTS,
	COST_WEIGHTS,
	DEFAULT_PRESENCE,
	HARMONIC_DAMAGE,
	HEURISTIC_SCALE,
	INSTRUMENT_PRESENCE,
	LIGHTEN_PENALTY,
	MASK_DISCOUNT,
	MELODY_DAMAGE,
	PERCUSSION_INSTRUMENTS,
	PRESENCE_WEIGHT,
	RHYTHMIC_DAMAGE,
	TEXTURAL_DAMAGE,
	TIEBREAK,
	TIMBRAL_DAMAGE,
} from './tables';
import type { Candidate, RuleContext } from './rules';

/** What a proposal takes away, one number per axis the weights combine. */
interface Damage {
	harmonic: number;
	rhythmic: number;
	melodic: number;
	textural: number;
	timbral: number;
}

/**
 * The damage a proposal does, weighed but not yet read through a strategy.
 *
 * This is the number a level admits or refuses, so both strategies admit the same proposals out of
 * the same candidate set and differ only in the order they spend the budget — the legacy contract,
 * where the two models remove the same amount and the difference is which notes they take.
 */
export function damageCost(candidate: Candidate, context: RuleContext): number {
	return weighted(damageOf(candidate, context));
}

/**
 * The cost of accepting a whole proposal, as one strategy reads it.
 *
 * A group proposal is charged once and the axes are read off the first note it removes — the note
 * the listener would miss first — while an audible proposal carries a flat fee that an inaudible
 * one does not.
 */
export function candidateCost(candidate: Candidate, context: RuleContext, model: CompressModel): number {
	const fee = candidate.rule === 'ghost' ? 0 : AUDIBLE_FEE;
	if (model === 'heuristic') return damageCost(candidate, context) * HEURISTIC_SCALE + fee;
	const base = damageCost(candidate, context);
	const reference = candidate.notes[0];
	const masked = isMasked(context.masking, reference) ? MASK_DISCOUNT : 0;
	const lightened = context.lightened.has(reference.layer) ? LIGHTEN_PENALTY : 0;
	const presence = INSTRUMENT_PRESENCE[reference.instrument] ?? DEFAULT_PRESENCE;
	return base - masked - PRESENCE_WEIGHT * (1 - presence) + lightened + fee;
}

/**
 * The cost of a proposal per note it removes.
 *
 * A group that takes twelve notes for the price of two is a better buy than a single note at the
 * same cost, which is what makes the selection prefer whole figures over scattered deletions. The
 * tiebreak only orders proposals the two strategies would otherwise rank identically.
 */
export function unitCost(candidate: Candidate, context: RuleContext, model: CompressModel): number {
	const reference = candidate.notes[0];
	const jitter = model === 'perceptual' ? reference.tick % 17 : reference.layer % 11;
	return candidateCost(candidate, context, model) / candidate.notes.length + jitter * TIEBREAK;
}

function damageOf(candidate: Candidate, context: RuleContext): Damage {
	const reference = candidate.notes[0];
	const position = reference.tick % context.grid.ticksPerBeat;
	const group = context.chords.get(`${reference.tick}:${reference.instrument}`);
	return {
		harmonic: harmonicDamage(candidate, context, position, group),
		rhythmic: rhythmicDamage(context, position),
		melodic: melodicDamage(context, reference),
		textural: clearsTick(candidate, context) ? TEXTURAL_DAMAGE.clearsTick : TEXTURAL_DAMAGE.keepsTick,
		timbral: carriedRole(reference) ? TIMBRAL_DAMAGE.carriedRole : TIMBRAL_DAMAGE.plain,
	};
}

function harmonicDamage(
	candidate: Candidate,
	context: RuleContext,
	position: number,
	group: ChordGroup | undefined,
): number {
	if (candidate.rule === 'ghost') return HARMONIC_DAMAGE.inaudible;
	if (candidate.rule === 'retrigger') return HARMONIC_DAMAGE.retrigger;
	if (candidate.rule === 'fifth') {
		return context.structure.funky ? HARMONIC_DAMAGE.fifthInChords : HARMONIC_DAMAGE.fifth;
	}
	const half = Math.floor(context.grid.ticksPerBeat / 2);
	const weak = position !== 0 && position !== half;
	if (weak && !(group && isChordTone(context.chords, candidate.notes[0]))) {
		return HARMONIC_DAMAGE.weakAccompaniment;
	}
	return HARMONIC_DAMAGE.structural;
}

function rhythmicDamage(context: RuleContext, position: number): number {
	if (!context.structure.gridConfident) return RHYTHMIC_DAMAGE.uncertainGrid;
	if (position === 0) return RHYTHMIC_DAMAGE.downbeat;
	if (position === Math.floor(context.grid.ticksPerBeat / 2)) return RHYTHMIC_DAMAGE.halfBeat;
	return RHYTHMIC_DAMAGE.syncopated;
}

/** The melody costs more than the accompaniment only when a layer actually carries the tune. */
function melodicDamage(context: RuleContext, reference: Note): number {
	if (context.structure.melodyLayer < 0) return MELODY_DAMAGE.accompaniment;
	return reference.layer === context.structure.melodyLayer ? MELODY_DAMAGE.melody : MELODY_DAMAGE.accompaniment;
}

/** Whether accepting the proposal would leave its moment silent. */
function clearsTick(candidate: Candidate, context: RuleContext): boolean {
	const doomed = new Set(candidate.notes.map((note) => note.id));
	const tick = candidate.notes[0].tick;
	return context.notes.every((note) => note.tick !== tick || doomed.has(note.id));
}

/** Whether an instrument carries a role the mix leans on, which is dearer to lose. */
function carriedRole(note: Note): boolean {
	return PERCUSSION_INSTRUMENTS.has(note.instrument) || BASS_INSTRUMENTS.has(note.instrument);
}

function weighted(damage: Damage): number {
	return (
		damage.harmonic * COST_WEIGHTS.harmonic +
		damage.rhythmic * COST_WEIGHTS.rhythmic +
		damage.melodic * COST_WEIGHTS.melodic +
		damage.textural * COST_WEIGHTS.textural +
		damage.timbral * COST_WEIGHTS.timbral
	);
}
