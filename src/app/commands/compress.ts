/**
 * Commands for lossy song compression.
 *
 * The estimate and the apply run the same pure transform, so the number the estimate reports is the
 * number the apply commits; the apply hands its whole op list to one commit, which makes a
 * compression a single undo step.
 *
 * Registration only: the level, the model and the place a result is shown come from the caller, so
 * this module never reads a store it does not own and never decides how a message is presented.
 */

import { compress, estimate, DEFAULT_COMPRESS_MODEL, DEFAULT_COMPRESS_QUALITY } from '@/core/compress';
import type { CompressOptions } from '@/core/compress';
import { t } from '../i18n';
import { flatNotes } from '@/core/song/song';
import { commit, song } from '../store/document';
import { reconcileSelection } from '../store/selection';
import { defineCommands } from './index';

/** What a command wants to say about its result; the caller renders it. */
export interface CompressToast {
	text: string;
	tone: 'info' | 'success';
}

/** How the caller wires the two commands: what to compress with, and where results go. */
export interface CompressCommandWiring {
	/** Level and model to run with; the light preset and the heuristic strategy by default. */
	options?: CompressOptions;
	/** Receives every result; unwired, a command only edits the document. */
	onResult?(payload: CompressToast): void;
}

/**
 * Compresses the open document in one undo step and answers with the toast to show.
 *
 * The whole pass is planned before anything is committed, so a level that would change nothing
 * leaves both the document and the history untouched.
 */
export function applyCompression(options: CompressOptions): CompressToast {
	const result = compress(song.value, options);
	if (result.report.removed === 0) return { text: t('toast.compressNothing'), tone: 'info' };
	commit(result.ops);
	reconcileSelection();
	return {
		text: t('toast.compressApplied', { removed: result.report.removed, kept: result.report.kept }),
		tone: 'success',
	};
}

/** Reports what the level would do without touching the document. */
export function estimateCompression(options: CompressOptions): CompressToast {
	const report = estimate(song.value, options);
	return {
		text: t('toast.compressEstimate', {
			level: `${Math.round(options.quality * 100)}%`,
			removed: report.removed,
			kept: report.kept,
		}),
		tone: 'info',
	};
}

export function registerCompressCommands(wiring: CompressCommandWiring = {}): void {
	const options = wiring.options ?? { quality: DEFAULT_COMPRESS_QUALITY, model: DEFAULT_COMPRESS_MODEL };
	const report = wiring.onResult ?? (() => {});
	defineCommands([
		{
			id: 'compress.estimate',
			labelKey: 'menu.edit.compressEstimate',
			run: () => report(estimateCompression(options)),
			enabled: () => flatNotes(song.value).length > 0,
		},
		{
			id: 'compress.apply',
			labelKey: 'menu.edit.compressApply',
			run: () => report(applyCompression(options)),
			enabled: () => flatNotes(song.value).length > 0,
		},
	]);
}
