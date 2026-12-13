/**
 * Document persistence for crash recovery, kept out of the file format.
 *
 * A draft is written on a debounce while the document is dirty and restored on the next load, so a
 * closed tab costs seconds rather than a session. It is never the source of truth: saving a file is.
 *
 * Failures (quota, private mode, unparsable payload) degrade to "no draft" instead of blocking boot.
 */

import type { Note, Song } from '@/core/song/types';

const DRAFT_KEY = 'webnbs.draft';
const DRAFT_VERSION = 1;

interface Draft {
	version: number;
	savedAt: number;
	song: Song;
}

export function saveDraft(song: Song): void {
	try {
		const draft: Draft = { version: DRAFT_VERSION, savedAt: Date.now(), song };
		localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
	} catch {
		// Storage full or unavailable: recovery is a convenience, not a guarantee.
	}
}

export function loadDraft(): Song | null {
	try {
		const raw = localStorage.getItem(DRAFT_KEY);
		if (!raw) return null;
		const draft = JSON.parse(raw) as Draft;
		if (draft.version !== DRAFT_VERSION || !Array.isArray(draft.song.notes)) return null;
		return reviveSong(draft.song);
	} catch {
		return null;
	}
}

export function clearDraft(): void {
	try {
		localStorage.removeItem(DRAFT_KEY);
	} catch {
		// Nothing to do when storage is unavailable.
	}
}

/** Restores the note ids as a set the allocator can continue from. */
function reviveSong(song: Song): Song {
	const notes = song.notes.filter((note): note is Note => typeof note.id === 'number');
	return { ...song, notes, layers: song.layers ?? [], instruments: song.instruments ?? [] };
}

/** Writes the draft at most once per window; the latest document always wins. */
export function createDraftWriter(delayMs = 3000): (song: Song) => void {
	let timer: ReturnType<typeof setTimeout> | null = null;
	return (song) => {
		if (timer !== null) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = null;
			saveDraft(song);
		}, delayMs);
	};
}
