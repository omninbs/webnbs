/**
 * What the open document allows.
 *
 * One place decides whether a file action applies, so a page, a toolbar and a menu cannot disagree
 * about whether saving, exporting or resuming is on offer. Commands publish these predicates as
 * their `visible` guard, and a surface that is not command-backed reads the same values direct.
 *
 * Everything here is a projection of the document; no state is stored and nothing is cached beyond
 * the signal's own value.
 */

import { computed } from '@preact/signals';
import { dirty, fileName, song } from '../store/document';
import { flatNotes } from '@/core/song/song';

/** The document holds something worth acting on: notes, a name or pending edits. */
export const hasDocument = computed(
	() => flatNotes(song.value).length > 0 || fileName.value !== null || dirty.value,
);

/** The song has notes, which is what makes an export or a save meaningful. */
export const hasNotes = computed(() => flatNotes(song.value).length > 0);
