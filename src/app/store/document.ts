/**
 * The open document: song, project extras, undo history and its save state.
 *
 * The document is one revision, not two: the song and the extras a project file carries beside it —
 * lyric lines and audio clips — move together in a single history, so Ctrl+Z restores a lyric list
 * or a clip exactly as it restores a note. `app/store/lyrics.ts` and `app/store/audio.ts` project
 * those halves and mutate them through `commit`, and this module is the only writer of these
 * signals.
 *
 * `commit` is the only door into the document. Reads are free, writes queue one history step each,
 * and a save reads the same extras the panel shows, so undo can never desynchronise the two.
 */

import { signal } from '@preact/signals';
import type { AudioClip } from '@/core/audio/clip';
import { emptyExtras, type DocumentOp, type EditExtras } from '@/core/edit/document';
import { createHistory } from '@/core/edit/history';
import type { LyricLine } from '@/core/lyrics';
import { emptySong, reseedIds } from '@/core/song/song';
import type { Song } from '@/core/song/types';
import { clearDraft } from '@/engine/io/storage';
import { setPage } from './page';

const history = createHistory({ song: emptySong(), extras: emptyExtras() });

export const song = signal<Song>(history.song);
/** The project's lyric lines; a revision of the document, so undo restores the previous list. */
export const lyrics = signal<readonly LyricLine[]>(history.extras.lyrics);
/** The project's audio clips; document data, so undo restores the previous list. */
export const audioClips = signal<readonly AudioClip[]>(history.extras.audioClips ?? []);
export const canUndo = signal(false);
export const canRedo = signal(false);
export const dirty = signal(false);
export const fileName = signal<string | null>(null);
/** Bumped on every document load; session views subscribe to reset themselves. */
export const documentEpoch = signal(0);
/**
 * The stored file the open document belongs to, `null` until it was read from or written to one.
 *
 * It belongs to the document, not to a tab strip: loading another document forgets the previous
 * file, and the storage door in `app/store/documents.ts` points it at a row again.
 */
export const storedId = signal<string | null>(null);

function sync(): void {
	const revision = history.document;
	song.value = revision.song;
	lyrics.value = revision.extras.lyrics;
	audioClips.value = revision.extras.audioClips ?? [];
	canUndo.value = history.canUndo;
	canRedo.value = history.canRedo;
}

/** Applies one reversible edit, or a batch as one step, and marks the document dirty. */
export function commit(op: DocumentOp | readonly DocumentOp[]): void {
	const before = history.document;
	history.commit(op);
	if (history.document !== before) dirty.value = true;
	sync();
}

export function undo(): void {
	history.undo();
	dirty.value = true;
	sync();
}

export function redo(): void {
	history.redo();
	dirty.value = true;
	sync();
}

/** Replaces the document, e.g. after opening a project file; the extras restart with it. */
export function loadDocument(next: Song, extras: EditExtras, name: string | null = null): void {
	reseedIds(next);
	history.reset({ song: next, extras });
	dirty.value = false;
	fileName.value = name;
	// The document on screen is no longer the stored revision the last file held.
	storedId.value = null;
	sync();
	documentEpoch.value += 1;
	setPage('nbs');
}

/** Replaces a document that carries no extras, as opening a `.nbs`, a MIDI file or a new song does. */
export function loadSong(next: Song, name: string | null = null): void {
	loadDocument(next, emptyExtras(), name);
}

/** Marks the current revision as written to disk. */
export function markSaved(name?: string): void {
	dirty.value = false;
	if (name) fileName.value = name;
	// A saved revision is no longer crash-recovery work, so the draft must not outlive it.
	clearDraft();
}

/** Marks the revision as pending a save without adding a history step. */
export function markDirty(): void {
	dirty.value = true;
}
