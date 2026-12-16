/**
 * MIDI CC10 pan mapping: the wire values 0..127 versus the document psychological angle.
 *
 * Pan is a stereo position on the wire: 0 is hard left, 64 is centre, and 127 is hard right. The
 * conversion goes through the shared panner projection, so a rear-half psychological angle folds to
 * the front-half angle that projects to the same stereo position. Values outside the range clamp.
 */

import { clampPanPosition, PAN_FRONT, panAngleFromPosition, panPositionFromAngle, type PanAngle } from '@/core/music/pan';

const MIDI_VALUE_MAX = 127;
const MIDI_PAN_CENTER = 64;

/** Reads a CC10 value as a document psychological angle; a missing controller (-1) reads as front. */
export function panFromMidiController(value: number): PanAngle {
	if (!Number.isFinite(value) || value < 0) return PAN_FRONT;
	const controller = Math.min(MIDI_VALUE_MAX, Math.max(0, Math.round(value)));
	const position = controller <= MIDI_PAN_CENTER
		? (controller - MIDI_PAN_CENTER) / MIDI_PAN_CENTER
		: (controller - MIDI_PAN_CENTER) / (MIDI_VALUE_MAX - MIDI_PAN_CENTER);
	return panAngleFromPosition(clampPanPosition(position));
}

/** Writes a document psychological angle as CC10, keeping full left, centre and full right exact. */
export function midiControllerFromPan(pan: PanAngle): number {
	const position = panPositionFromAngle(pan);
	const controller = position < 0
		? MIDI_PAN_CENTER + position * MIDI_PAN_CENTER
		: MIDI_PAN_CENTER + position * (MIDI_VALUE_MAX - MIDI_PAN_CENTER);
	return Math.min(MIDI_VALUE_MAX, Math.max(0, Math.round(controller)));
}
