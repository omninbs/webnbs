/**
 * The edit document: one song plus the project extras a file carries beside it.
 *
 * This is the layer above `ops.ts`. A song op describes a change to `Song` alone and derives its
 * inverse there, so a caller that only has a song keeps calling `applyOp`; a document op may also
 * rewrite one extras list, and its inverse is the list it replaced, so one history covers both
 * halves of what a project save writes. `applyDocumentOp`/`applyDocumentOps` are the only door the
 * history commits through, and they fold a batch of either layer into one step.
 *
 * Applying an operation returns a new document and leaves the input untouched, the same contract
 * the song ops keep. The extras are small — a lyric line, a segment and an audio clip are a handful
 * of fields — so a history step may hold a whole previous list; the song is never copied into a step.
 */

import type { AudioClip } from '../audio/clip';
import type { LyricLine } from '../lyrics/lines';
import type { Segment } from '../segments/types';
import type { Song } from '../song/types';
import { applyOp, type BatchOp, type EditOp } from './ops';

/** The project data that a song does not describe, kept in the order a project file writes it. */
export interface EditExtras {
	lyrics: readonly LyricLine[];
	segments: readonly Segment[];
	/** Clips on the audio lanes; optional so a caller that predates audio still builds extras. */
	audioClips?: readonly AudioClip[];
}

/** One revision of the document: the song and the extras a project file carries beside it. */
export interface EditDocument {
	song: Song;
	extras: EditExtras;
}

/** An operation over the extras half; it replaces a whole list and inverts to the list before it. */
export type ExtrasOp =
	| { kind: 'set-lyrics'; lines: readonly LyricLine[] }
	| { kind: 'set-segments'; segments: readonly Segment[] }
	| { kind: 'set-audio'; clips: readonly AudioClip[] };

/** What the history commits: a song op, an extras op, or a batch of either. */
export type DocumentOp = EditOp | ExtrasOp | BatchOp<DocumentOp>;

export interface AppliedDocumentOp {
	document: EditDocument;
	inverse: DocumentOp;
}

/** The extras an empty document has: no lyric lines, no windows and no audio clips. */
export function emptyExtras(): EditExtras {
	return { lyrics: [], segments: [], audioClips: [] };
}

/**
 * Applies several document operations as one atomic step.
 *
 * The inverse is the reversed list of per-operation inverses, so undoing a batch that mixes a lyric
 * edit with a note edit restores both halves exactly as they were.
 */
export function applyDocumentOps(
	document: EditDocument,
	ops: readonly DocumentOp[],
): AppliedDocumentOp {
	let current = document;
	const inverses: DocumentOp[] = [];
	for (const op of ops) {
		const applied = applyDocumentOp(current, op);
		current = applied.document;
		inverses.unshift(applied.inverse);
	}
	return { document: current, inverse: { kind: 'batch', ops: inverses } };
}

/** Applies one document operation; a song op leaves the extras untouched and vice versa. */
export function applyDocumentOp(document: EditDocument, op: DocumentOp): AppliedDocumentOp {
	if (op.kind === 'batch') return applyDocumentOps(document, op.ops);
	if (op.kind === 'set-lyrics') {
		if (op.lines === document.extras.lyrics) return { document, inverse: op };
		const inverse: ExtrasOp = { kind: 'set-lyrics', lines: document.extras.lyrics };
		return { document: withExtras(document, { lyrics: op.lines }), inverse };
	}
	if (op.kind === 'set-segments') {
		if (op.segments === document.extras.segments) return { document, inverse: op };
		const inverse: ExtrasOp = { kind: 'set-segments', segments: document.extras.segments };
		return { document: withExtras(document, { segments: op.segments }), inverse };
	}
	if (op.kind === 'set-audio') {
		const current = document.extras.audioClips ?? [];
		if (op.clips === current) return { document, inverse: op };
		const inverse: ExtrasOp = { kind: 'set-audio', clips: current };
		return { document: withExtras(document, { audioClips: op.clips }), inverse };
	}
	const applied = applyOp(document.song, op);
	if (applied.song === document.song) return { document, inverse: applied.inverse };
	return { document: { song: applied.song, extras: document.extras }, inverse: applied.inverse };
}

function withExtras(document: EditDocument, patch: Partial<EditExtras>): EditDocument {
	return { song: document.song, extras: { ...document.extras, ...patch } };
}
