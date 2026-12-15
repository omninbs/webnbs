/**
 * The stored copies behind the one open document.
 *
 * A session edits a single document — `app/store/document.ts` owns its song, extras and save state —
 * and this module owns the copies that survive a reload: one metadata row per file in `nbs_history`
 * and that file's body, once, in `nbs_file_<id>`. The open document remembers the row it was last
 * read from or written to in `storedId`, so saving again rewrites that row instead of adding one.
 *
 * The crash-recovery draft is the unsaved revision's job, so a song's notes are never stored twice:
 * the draft holds the working copy and the history keeps the deliberate saves.
 */

import { signal } from '@preact/signals';
import { settledText, type LyricLine } from '@/core/lyrics';
import { parseProject, serializeProject } from '@/core/project/codec';
import { createProjectDocument, type ProjectExtras } from '@/core/project/format';
import type { Song } from '@/core/song/types';
import { flatNotes } from '@/core/song/song';
import { loadDraft } from '@/engine/io/storage';
import {
	dirty,
	fileName,
	loadDocument,
	loadSong,
	lyrics,
	song,
	storedId,
} from './document';
import { adoptProjectLines } from './lyrics';

/** One index row per stored file, and one body per file under its own key; both are the legacy keys. */
const INDEX_KEY = 'nbs_history';
const BODY_PREFIX = 'nbs_file_';
/** Rows the index keeps, which is also how many the entry page can list. */
const INDEX_LIMIT = 12;
/** Title a document shows before it has a name of its own. */
const UNTITLED = 'Untitled';

/** One row of the stored-file index, as the recent list and the entry page show it. */
export interface StoredDocument extends StoredEntry {
	/** The body is gone — cleaned up, or evicted by the legacy quota guard. */
	missing: boolean;
}

/** The metadata a stored file keeps beside its body; it never repeats the notes. */
interface StoredEntry {
	id: string;
	name: string;
	date: string;
	ts: number;
	size: number;
	tempo: number;
}

/** What "open the last project" would restore, and where it would come from. */
export interface RestorableProject {
	source: 'draft' | 'stored';
	/** History id of the stored file, `null` for the draft. */
	id: string | null;
	name: string;
	/** When the stored file was written; `0` for the draft, which keeps no timestamp here. */
	savedAt: number;
	noteCount: number;
}

/** One stored body: the song and the extras a project file carries beside it. */
interface StoredRevision {
	song: Song;
	lyrics: readonly LyricLine[];
}

/** The revision the open document last wrote, so an unchanged save can be skipped. */
let lastWritten: StoredRevision | null = null;
/** Bumped whenever the stored-file index changes, so a surface listing it re-renders. */
const indexRevision = signal(0);

/** Whether the session holds anything to edit: notes, a file name or pending edits. */
export function hasOpenContent(): boolean {
	return flatNotes(song.value).length > 0 || fileName.value !== null || dirty.value;
}

/** Whether the session has something to restore: open content or a draft from the last visit. */
export function hasRecoverableContent(): boolean {
	return hasOpenContent() || recoverableDraft() !== null;
}

/** The stored files, newest first, flagged when their body is gone. */
export function recentDocuments(): readonly StoredDocument[] {
	// A listing follows the index: writing, renaming or deleting a row repaints its readers.
	void indexRevision.value;
	return readIndex()
		.slice(0, INDEX_LIMIT)
		.map((entry) => ({ ...entry, missing: readBodyText(entry.id) === null }));
}

/** What "open the last project" would restore: the draft first, then the newest stored file. */
export function restorableProject(): RestorableProject | null {
	const draft = recoverableDraft();
	if (draft) {
		return {
			source: 'draft',
			id: null,
			name: titleOfSong(draft),
			savedAt: 0,
			noteCount: flatNotes(draft).length,
		};
	}
	const newest = recentDocuments().find((entry) => !entry.missing);
	if (!newest) return null;
	return {
		source: 'stored',
		id: newest.id,
		name: newest.name,
		savedAt: newest.ts,
		noteCount: newest.size,
	};
}

/** Restores the draft, or the newest stored file when there is none; false when neither exists. */
export function resumeLast(): boolean {
	const draft = recoverableDraft();
	if (draft) {
		loadSong(draft, titleOfSong(draft));
		return true;
	}
	const newest = recentDocuments().find((entry) => !entry.missing);
	return newest !== undefined && openStored(newest.id);
}

/** Opens one stored file as the open document; a body that is gone or unreadable changes nothing. */
export function openStored(id: string): boolean {
	const body = readBody(id);
	if (!body) return false;
	const name = readIndex().find((entry) => entry.id === id)?.name ?? titleOfSong(body.song);
	// Nothing was written for this document yet, so its first save must write it out.
	lastWritten = null;
	loadDocument(body.song, { lyrics: body.lyrics }, name);
	// The load cleared the previous document's file; this one is the row just read.
	storedId.value = id;
	return true;
}

/** Writes the open document into its stored file, answering whether it now owns one. */
export function saveDocumentToHistory(): boolean {
	const revision: StoredRevision = {
		song: song.value,
		lyrics: lyrics.value,
	};
	const openId = storedId.value;
	// An untouched blank document has nothing worth a row, but a stored empty one keeps its row.
	if (flatNotes(revision.song).length === 0) return openId !== null;
	if (openId !== null && isSameRevision(revision)) return true;
	const fileId = openId ?? createFileId();
	if (!writeBody(fileId, revision)) return openId !== null;
	writeIndex({
		id: fileId,
		name: titleOfSong(revision.song),
		date: new Date().toLocaleString(),
		ts: Date.now(),
		size: flatNotes(revision.song).length,
		tempo: revision.song.tempo,
	});
	lastWritten = revision;
	storedId.value = fileId;
	indexRevision.value += 1;
	return true;
}

/** Renames one stored file in place, keeping its position in the index; false when it is gone. */
export function renameStored(id: string, name: string): boolean {
	const trimmed = name.trim();
	if (!trimmed) return false;
	const index = readIndex();
	const entry = index.find((row) => row.id === id);
	if (!entry) return false;
	entry.name = trimmed;
	try {
		localStorage.setItem(INDEX_KEY, JSON.stringify(index));
		indexRevision.value += 1;
		return true;
	} catch {
		return false;
	}
}

/** Drops one stored file and its body; the open document saves under a new id next time. */
export function deleteStored(id: string): boolean {
	const index = readIndex();
	const kept = index.filter((row) => row.id !== id);
	if (kept.length === index.length) return false;
	try {
		localStorage.setItem(INDEX_KEY, JSON.stringify(kept));
	} catch {
		return false;
	}
	removeBody(id);
	if (storedId.value === id) {
		storedId.value = null;
		lastWritten = null;
	}
	indexRevision.value += 1;
	return true;
}

/** Whether the open document is still the revision the last save wrote. */
function isSameRevision(next: StoredRevision): boolean {
	return (
		lastWritten !== null &&
		lastWritten.song === next.song &&
		lastWritten.lyrics === next.lyrics
	);
}

/** Stored-file ids follow the legacy shape: a timestamp with a short random suffix. */
function createFileId(): string {
	return `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function titleOfSong(value: Song): string {
	return value.name.trim() || UNTITLED;
}

/** The draft the last visit left behind, when it holds notes worth recovering. */
function recoverableDraft(): Song | null {
	const draft = loadDraft();
	return draft !== null && flatNotes(draft).length > 0 ? draft : null;
}

/** The file shape of a revision's extras: lyrics without session ids. */
function projectExtras(revision: StoredRevision): ProjectExtras {
	return {
		lyrics: revision.lyrics.map((line) => ({
			tick: line.tick,
			text: settledText(line.text),
			duration: 0,
		})),
	};
}

function writeBody(id: string, revision: StoredRevision): boolean {
	try {
		const body = serializeProject(createProjectDocument(revision.song, projectExtras(revision)));
		localStorage.setItem(BODY_PREFIX + id, body);
		return true;
	} catch {
		// Full or unavailable storage: the document keeps its revision, the stored copy stays behind.
		return false;
	}
}

/** Adds or refreshes one index row, keeping the newest rows and dropping the bodies of the rest. */
function writeIndex(entry: StoredEntry): void {
	const others = readIndex().filter((row) => row.id !== entry.id);
	const kept = [entry, ...others].slice(0, INDEX_LIMIT);
	try {
		localStorage.setItem(INDEX_KEY, JSON.stringify(kept));
	} catch {
		return;
	}
	for (const row of others.slice(INDEX_LIMIT - 1)) removeBody(row.id);
}

function readIndex(): StoredEntry[] {
	try {
		const raw = localStorage.getItem(INDEX_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.map((row: unknown) => readIndexRow(row))
			.filter((row): row is StoredEntry => row !== null);
	} catch {
		return [];
	}
}

/** Reads one index row, settling the fields an older build may not have written. */
function readIndexRow(value: unknown): StoredEntry | null {
	if (typeof value !== 'object' || value === null) return null;
	const row = value as Record<string, unknown>;
	if (typeof row['id'] !== 'string' || row['id'] === '') return null;
	return {
		id: row['id'],
		name: typeof row['name'] === 'string' ? row['name'] : UNTITLED,
		date: typeof row['date'] === 'string' ? row['date'] : '',
		ts: typeof row['ts'] === 'number' ? row['ts'] : 0,
		size: typeof row['size'] === 'number' ? row['size'] : 0,
		tempo: typeof row['tempo'] === 'number' ? row['tempo'] : 0,
	};
}

function readBody(id: string): StoredRevision | null {
	const text = readBodyText(id);
	if (text === null) return null;
	try {
		const { document } = parseProject(text);
		return {
			song: document.song,
			lyrics: adoptProjectLines(document.extras.lyrics ?? []),
		};
	} catch {
		return null;
	}
}

function readBodyText(id: string): string | null {
	try {
		return localStorage.getItem(BODY_PREFIX + id);
	} catch {
		return null;
	}
}

function removeBody(id: string): void {
	try {
		localStorage.removeItem(BODY_PREFIX + id);
	} catch {
		// A body that cannot be removed is an orphaned key, not a failure worth reporting.
	}
}
