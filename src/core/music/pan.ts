/**
 * The stereo pan model: a psychological angle in radians, the document's only pan space.
 *
 * The angle describes where the listener perceives the source, not a physical ray in the room:
 * 0 is front, -pi/2 is hard left, pi/2 is hard right, and both -pi and pi mean directly behind.
 * Nested track angles add and clamp to the closed domain. A two-channel stereo panner has only a
 * left-right axis, so it reads the horizontal projection sin(angle) as a normalized position in
 * -1..1; front and behind both project to 0, and a position converts back only into the front half.
 * File formats translate their own wire units at their adapter border; none of those units enter
 * the document or the engine.
 */

/** A psychological angle in radians within PAN_MIN..PAN_MAX; 0 is front and +/-pi is behind. */
export type PanAngle = number & { readonly __space: 'panAngle' };

/** A normalized stereo panner position: -1 hard left, 0 centre, 1 hard right. */
export type PanPosition = number & { readonly __space: 'panPosition' };

/** Psychological pan angle domain in radians, closed at both ends. */
export const PAN_MIN = -Math.PI;
export const PAN_MAX = Math.PI;

/** Directly in front of the listener. */
export const PAN_FRONT = 0 as PanAngle;
/** Hard left of the listener. */
export const PAN_LEFT = -(Math.PI / 2) as PanAngle;
/** Hard right of the listener. */
export const PAN_RIGHT = Math.PI / 2 as PanAngle;
/** Directly behind the listener; both PAN_BEHIND and -PAN_BEHIND name it. */
export const PAN_BEHIND = Math.PI as PanAngle;

/** One pan slider or wheel step, in radians. */
export const PAN_ANGLE_STEP = 0.05;

/** Clamps a stored or computed number to the psychological angle domain; non-finite values read as front. */
export function clampPan(value: number): PanAngle {
	if (!Number.isFinite(value)) return PAN_FRONT;
	return Math.min(PAN_MAX, Math.max(PAN_MIN, value)) as PanAngle;
}

/** Clamps a computed stereo projection to the panner domain; non-finite values read as centre. */
export function clampPanPosition(value: number): PanPosition {
	if (!Number.isFinite(value)) return 0 as PanPosition;
	return Math.min(1, Math.max(-1, value)) as PanPosition;
}

/** Projects a psychological pan angle onto the stereo panner axis; front and behind both centre. */
export function panPositionFromAngle(angle: PanAngle): PanPosition {
	return Math.sin(clampPan(angle)) as PanPosition;
}

/** Reads a normalized stereo position as a psychological angle in the front half; behind has no panner state. */
export function panAngleFromPosition(position: PanPosition): PanAngle {
	return Math.asin(clampPanPosition(position)) as PanAngle;
}
