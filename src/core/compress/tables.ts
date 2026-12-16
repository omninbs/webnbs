/**
 * Every number the compression model decides by, as plain data.
 *
 * Legacy line numbers below refer to `../miaunoteblock/src/static/js/nbs_client.js` unless another
 * file is named. A cited value is what the legacy editor used; a value marked derived is this
 * rewrite's own, with the reason beside it, because the legacy engine kept its numbers inline and
 * only some of them were calibrated.
 *
 * Both strategies read these tables over one shared candidate set, so recalibrating the model is an
 * edit here and never a scatter of literals through the rules.
 */

import type { CompressModel, CompressRule } from './types';

/**
 * The level presets, each the share of notes to keep. Legacy `COMPRESS_LEVELS`, `23-json-io.js:954`.
 *
 * `0.99` only removes redundant notes, then light, moderate, strong and maximum.
 */
export const COMPRESS_LEVELS = [0.99, 0.6, 0.4, 0.2, 0.05] as const;

/** The level the caller gets when it names none: the light preset, the legacy dialog's default. */
export const DEFAULT_COMPRESS_QUALITY = COMPRESS_LEVELS[1];

/** The strategy the caller gets when it names none. Legacy default, `24-features-a.js:76`. */
export const DEFAULT_COMPRESS_MODEL: CompressModel = 'heuristic';

/**
 * The level at which a rule stops firing: it is enabled while `quality <= threshold`.
 *
 * Legacy `CLS_Q`, line 3952, re-read as inclusive thresholds. A rule that never waits for a level
 * carries `1`; a rule that only ever fires at the strongest level carries the lowest threshold.
 */
export const RULE_ACTIVATION = {
	duplicate: 1,
	ghost: 0.95,
	octave: 0.95,
	retrigger: 0.9,
	ornament: 0.85,
	third: 0.8,
	fifth: 0.75,
	density: 0.7,
	percussion: 0.65,
	melody: 0.3,
} as const;

/** Relative loudness per instrument `0`–`15`. Legacy `V6_VO[].L`, line 4374. */
export const INSTRUMENT_PRESENCE = [
	1.0, 0.8, 0.9, 0.85, 0.7, 0.95, 0.85, 0.9, 0.95, 0.9, 0.92, 0.88, 0.75, 0.6, 0.92, 1.0,
] as const;

/** Approximate ring time in seconds per instrument `0`–`15`. Legacy `DECAY`, line 3712. */
export const INSTRUMENT_DECAY = [
	1.5, 1.0, 0.3, 0.2, 0.1, 1.2, 0.8, 2.0, 2.5, 1.0, 1.2, 0.8, 1.5, 0.5, 1.0, 1.5,
] as const;

/** Weight and ring time of a custom instrument slot, which the tables above do not cover. */
export const DEFAULT_PRESENCE = 1.0;
export const DEFAULT_DECAY = 1.0;

/** The three vanilla percussion instruments, by index into `VANILLA_INSTRUMENTS`. */
export const BASS_DRUM = 2;
export const SNARE_DRUM = 3;
export const CLICK = 4;

/** Instruments the model treats as percussion at all. Legacy line 3604. */
export const PERCUSSION_INSTRUMENTS: ReadonlySet<number> = new Set([BASS_DRUM, SNARE_DRUM, CLICK]);

/** Instruments that sit under the mix and are never thinned as ornaments. Legacy line 3605. */
export const BASS_INSTRUMENTS: ReadonlySet<number> = new Set([1, 12]);

/** A note quieter than this sensory volume level is under the hearing floor. Legacy `P.inaudibleVel`, line 3703. */
export const INAUDIBLE_VOLUME_LEVEL = 0.03;

/** Masking reaches this many semitones either side of a note. Legacy `P.maskSpan`, line 3701. */
export const MASK_SPAN = 2;

/** A retrigger may only merge across this many ticks. Legacy `P.retriggerGapTick`, line 3702. */
export const RETRIGGER_GAP = 2;

/** A note with another onset this close in its layer sits inside a run. Legacy line 3612. */
export const SHORT_GAP = 3;

/** Ticks a density window spans, and the share of it that survives. Legacy line 4063. */
export const DENSITY_WINDOW_BEATS = 4;

/** Share of a percussion grid kept when thinning it, by strategy. Legacy line 4086. */
export const PERCUSSION_KEEP: Record<CompressModel, number> = { heuristic: 0.5, perceptual: 0.7 };

/** Share of a percussion grid kept when the drum part is already dense. Legacy line 4086. */
export const PERCUSSION_KEEP_DENSE = 0.6;

/** A layer keeps at least this many notes. Legacy `P.voiceMinAbs`, line 3704. */
export const VOICE_FLOOR = 3;

/** A phrase breaks where consecutive onsets in a layer are further apart than this many beats. */
export const PHRASE_GAP_BEATS = 2;

/** Weights over harmonic, rhythmic, melodic, textural and timbral damage. Legacy line 3694. */
export const COST_WEIGHTS = { harmonic: 0.3, rhythmic: 0.25, melodic: 0.2, textural: 0.15, timbral: 0.1 };

/** Harmonic damage of a proposal, by what it takes away. Legacy line 3845. */
export const HARMONIC_DAMAGE = {
	inaudible: 0,
	retrigger: 0.05,
	fifth: 0.2,
	fifthInChords: 0.5,
	weakAccompaniment: 0.05,
	structural: 1,
} as const;

/** Rhythmic damage: what the pulse loses, by where the note sits. Legacy line 3862. */
export const RHYTHMIC_DAMAGE = { uncertainGrid: 0.4, downbeat: 1, halfBeat: 0.8, syncopated: 0.15 } as const;

/** Textural damage: whether the moment goes silent. Legacy line 3870. */
export const TEXTURAL_DAMAGE = { clearsTick: 1, keepsTick: 0.3 } as const;

/** Timbral damage: roles worth keeping. Legacy line 3873. */
export const TIMBRAL_DAMAGE = { carriedRole: 0.6, plain: 0.3 } as const;

/** Melodic damage: a note in the melody layer carries the tune, any other carries accompaniment. */
export const MELODY_DAMAGE = { melody: 0.6, accompaniment: 0.2 } as const;

/**
 * The heuristic strategy scales raw damage and charges a flat fee per audible note. Legacy line 3882.
 */
export const HEURISTIC_SCALE = 0.9;
export const AUDIBLE_FEE = 0.15;

/** Perceptual corrections: a masked note costs less, a lightened layer and a quiet timbre more. */
export const MASK_DISCOUNT = 0.5;
export const LIGHTEN_PENALTY = 0.1;

/**
 * How much a quiet instrument lowers a note's cost, on top of masking.
 *
 * Derived: the legacy perceptual model only read masking, which ranks two notes of different
 * instruments equally whenever they are equally loud; the presence table says they are not.
 */
export const PRESENCE_WEIGHT = 0.25;

/** Two candidates of equal unit cost are ordered apart by strategy, deterministically. Legacy 4110. */
export const TIEBREAK = 1e-6;

/** A proposal dearer than `base + slope * (1 - quality)` is refused. Legacy `P.cMax*`, line 3706. */
export const COST_CEILING_BASE = 0.2;
export const COST_CEILING_SLOPE = 0.7;

/**
 * Share of a layer a pass may take, widening with the level.
 *
 * Legacy `clamp(0.5 + 0.4 * (1 - q), 0.2, 0.9)`, line 4148, which is why even the strongest level
 * leaves a layer a recognisable remainder.
 */
export const MAX_REMOVAL_BASE = 0.5;
export const MAX_REMOVAL_SLOPE = 0.4;
export const MAX_REMOVAL_FLOOR = 0.2;
export const MAX_REMOVAL_CEILING = 0.9;

/** A song with fewer notes than this is sparse. Legacy `P.nSparse`, line 3698. */
export const SPARSE_NOTES = 500;

/**
 * Rules a sparse song keeps switched off.
 *
 * Legacy line 3941 gates the rules that thin a layer's own rhythm on note count, because below that
 * size the notes are the writing rather than padding; the same gate belongs to this rule set.
 */
export const SPARSE_SKIPS: ReadonlySet<CompressRule> = new Set(['ornament', 'density', 'percussion', 'melody']);

/** Chord-driven above this polyphony and this share of multi-note ticks. Legacy line 3772. */
export const FUNKY_POLYPHONY = 3.5;
export const FUNKY_CHORD_RATIO = 0.6;

/** Percussion per non-empty tick above this is a dense drum part. Legacy `P.dDense`, line 3700. */
export const DENSE_PERCUSSION = 0.6;

/** Share of the notes on a beat below which the level grid is not trusted. Legacy line 3695. */
export const GRID_CONFIDENCE = 0.5;

/** One layer holding this share of the notes is the melody. Legacy line 3778. */
export const MELODY_SHARE = 0.8;

/**
 * Pitch-class entropy above which the song reads as atonal, measured over all twelve classes.
 *
 * Legacy line 3697 normalised against the classes it happened to see (line 3738), which reads any
 * balanced diatonic melody as atonal and switched the chord rules off for most real songs. Measuring
 * against the twelve classes it could have used keeps the concept and only lets a genuinely
 * evenly-spread chromatic song cross the threshold.
 */
export const ATONAL_ENTROPY = 0.9;
