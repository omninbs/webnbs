/**
 * The structured feedback a surface reports while a gesture runs.
 *
 * A surface describes what changed with numbers and, when it knows it, the viewport rectangle of the
 * object the operation acted on. The shell turns that into the one bubble it draws: pointer gestures
 * follow the cursor, while keyboard gestures anchor at the reported subject or join the breadcrumb
 * trail when the surface has no subject.
 */

import type { VolumeLevel } from '@/core/music/gain';
import type { PanAngle } from '@/core/music/pan';

/** Where an operation came from; a keyboard operation with no subject reports its crumbs. */
export type HintSource = 'pointer' | 'keyboard';

/** A viewport rectangle in CSS pixels naming where an operation's subject sits on screen. */
export interface HintSpot {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** Why a surface refused a gesture instead of changing the document. */
export type RollRejectReason =
	| 'readOnly'
	| 'outOfRange'
	| 'noSelection'
	| 'occupied'
	| 'empty'
	| 'noChange'
	| 'limit'
	| 'blocked';

/** One relative change a gesture made, in the units the document stores. */
export type RollHint =
	/** Relative cell movement; `rowKind` names what the second coordinate counts. */
	| { kind: 'move'; deltaTick: number; deltaRow: number; rowKind: 'track' | 'key' }
	/** Psychological pan angle after the change, in radians, plus the signed angle step. */
	| { kind: 'pan'; panAngle: PanAngle; deltaAngle: number }
	/** Sensory volume level after the change on a track or a note, plus the signed level step. */
	| { kind: 'volume'; target: 'track' | 'note'; volumeLevel: VolumeLevel; deltaVolumeLevel: number }
	/** Pitch transposition in semitones. */
	| { kind: 'pitch'; semitones: number }
	/** View scale change; `scale` is present when the surface knows its absolute zoom. */
	| { kind: 'zoom'; delta: number; scale?: number }
	/** Playhead position in ticks. */
	| { kind: 'seek'; tick: number }
	/** Notes that were added or removed in one gesture. */
	| { kind: 'add'; count: number }
	| { kind: 'delete'; count: number }
	/** How many notes the selection holds after a change. */
	| { kind: 'select'; count: number }
	/** A switch that just changed state. */
	| { kind: 'toggle'; target: 'mute' | 'solo'; on: boolean }
	/** A gesture the surface refused, named by its reason. */
	| { kind: 'reject'; reason: RollRejectReason };

/** The sink a gesture reports to; a surface or its host may omit the hint channel. */
export interface HintSink {
	onHint?(hint: RollHint, source: HintSource, spot?: HintSpot | null): void;
}

/** Reports that a gesture was refused; the surface names only the reason, never a word. */
export function reportReject(
	sink: HintSink | null | undefined,
	reason: RollRejectReason,
	source: HintSource = 'pointer',
	spot?: HintSpot | null,
): void {
	sink?.onHint?.({ kind: 'reject', reason }, source, spot);
}

/** The smallest viewport rectangle covering every spot, or `null` when there is none. */
export function spotBounds(spots: readonly HintSpot[]): HintSpot | null {
	let left = Infinity;
	let top = Infinity;
	let right = -Infinity;
	let bottom = -Infinity;
	for (const spot of spots) {
		left = Math.min(left, spot.left);
		top = Math.min(top, spot.top);
		right = Math.max(right, spot.left + spot.width);
		bottom = Math.max(bottom, spot.top + spot.height);
	}
	if (!(right > left) || !(bottom > top)) return null;
	return { left, top, width: right - left, height: bottom - top };
}

/** The overlap of a spot with a clip rectangle, or `null` when they do not intersect. */
export function clipSpot(spot: HintSpot, clip: HintSpot): HintSpot | null {
	const left = Math.max(spot.left, clip.left);
	const top = Math.max(spot.top, clip.top);
	const right = Math.min(spot.left + spot.width, clip.left + clip.width);
	const bottom = Math.min(spot.top + spot.height, clip.top + clip.height);
	if (!(right > left) || !(bottom > top)) return null;
	return { left, top, width: right - left, height: bottom - top };
}
