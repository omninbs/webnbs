/**
 * The documents a session has open: the tab strip's model and the stored copies behind it.
 *
 * One entry per open document — its title, its unsaved mark and the stored file it was last written
 * to. The revision being edited still lives in `app/store/document.ts`; a switch captures it into
 * the outgoing entry and loads the incoming one through `loadDocument`, so no second song is ever
 * edited behind the document store's back.
 *
 * A document is written to local storage when it stops being the active one, under the keys the
 * previous editor used: one metadata row per file in `nbs_history` and that file's body, once, in
 * `nbs_file_<id>`. The active document is the crash-recovery draft's job, so one song's notes are
 * never stored twice.
 */

import { signal } from '@preact/signals';
import { settledText, type LyricLine } from '@/core/lyrics';
import { parseProject, serializeProject } from '@/core/project/codec';
import { createProjectDocument, type ProjectExtras } from '@/core/project/format';
import type { Segment } from '@/core/segments';
import { emptySong } from '@/core/song/song';
import type { Song } from '@/core/song/types';
import { loadDraft } from '@/engine/io/storage';
import { t } from '../i18n';
import {
	dirty,
	fileName,
	loadDocument,
	loadSong,
	lyrics,
	markDirty,
	segments,
	song,
} from './document';
import { adoptProjectLines } from './lyrics';
import { adoptProjectSegments } from './segments';
import { openDialog } from './ui';

/** One index row per stored file, and one body per file under its own key; both are the legacy keys. */
const INDEX_KEY = 'nbs_history';
const BODY_PREFIX = 'nbs_file_';
/** Rows the index keeps, which is also how many the welcome screen can list. */
const INDEX_LIMIT = 12;
/** Title a document shows before it has a name of its own. */
const UNTITLED = 'Untitled';

/** One open document: what a tab draws and where its stored copy lives. */
export interface OpenDocument {
	/** Identity in the tab strip, stable for the session. */
	id: string;
	/** Title captured when the document was last active. */
	title: string;
	/** Unsaved mark captured when the document was last active. */
	dirty: boolean;
	/** History id of the stored copy, `null` until the document has one. */
	fileId: string | null;
	/** The document as it was when it left the screen, `null` for one never opened. */
	snapshot: DocumentSnapshot | null;
}

/** One document frozen at the moment it stopped being the active one. */
export interface DocumentSnapshot {
	song: Song;
	lyrics: readonly LyricLine[];
	segments: readonly Segment[];
	fileName: string | null;
	dirty: boolean;
}

/** One row of the stored-file index, as the welcome screen's recent list shows it. */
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

/** A stored body, decoded into the shapes the document store takes. */
interface StoredBody {
	song: Song;
	lyrics: readonly LyricLine[];
	segments: readonly Segment[];
}

let sequence = 0;

export const documents = signal<readonly OpenDocument[]>([createDocument()]);
/** The tab whose document the editor is showing. */
export const activeId = signal<string>(documents.value[0].id);

/** The title a tab shows: the live name for the active document, the captured one otherwise. */
export function titleOf(tab: OpenDocument): string {
	return tab.id === activeId.value ? titleOfSong(song.value) : tab.title;
}

/** Whether a tab shows the unsaved-changes dot. */
export function isDirty(tab: OpenDocument): boolean {
	return tab.id === activeId.value ? dirty.value : tab.dirty;
}

/** Whether the session holds anything to edit: a second tab, notes, a file name or pending edits. */
export function hasOpenContent(): boolean {
	return (
		documents.value.length > 1 ||
		song.value.notes.length > 0 ||
		fileName.value !== null ||
		dirty.value
	);
}

/** Whether the first screen has something to offer: open content or a draft from the last visit. */
export function hasRecoverableContent(): boolean {
	return hasOpenContent() || recoverableDraft() !== null;
}

/** Reads the open revision as a snapshot another tab can hold. */
export function captureSnapshot(): DocumentSnapshot {
	return {
		song: song.value,
		lyrics: lyrics.value,
		segments: segments.value,
		fileName: fileName.value,
		dirty: dirty.value,
	};
}

/** Makes a snapshot the open revision again; `null` loads a blank document. */
export function restoreSnapshot(snapshot: DocumentSnapshot | null): void {
	if (!snapshot) {
		loadSong(emptySong());
		return;
	}
	loadDocument(
		snapshot.song,
		{ lyrics: snapshot.lyrics, segments: snapshot.segments },
		snapshot.fileName,
	);
	if (snapshot.dirty) markDirty();
}

/** Opens a blank document in a new tab, leaving the outgoing document in its own. */
export function tabNew(): void {
	const entry = createDocument();
	documents.value = [...stash(), entry];
	activeId.value = entry.id;
	restoreSnapshot(null);
}

/** Shows another tab's document; the one on screen is captured into its tab first. */
export function tabSelect(id: string): void {
	if (id === activeId.value) return;
	const target = documents.value.find((tab) => tab.id === id);
	if (!target) return;
	stash();
	activeId.value = id;
	restoreSnapshot(target.snapshot);
}

/** Closes a tab, asking first when it holds edits; the last tab always stays open. */
export function tabClose(id: string): void {
	const tabs = documents.value;
	const index = tabs.findIndex((tab) => tab.id === id);
	if (index < 0 || tabs.length <= 1) return;
	const tab = tabs[index];
	if (isDirty(tab)) {
		openDialog('confirm', {
			title: t('关闭标签页'),
			body: t('「{name}」有未保存的修改，仍要关闭吗？', { name: titleOf(tab) }),
			confirmLabel: t('关闭'),
			onConfirm: () => dropDocument(index),
		});
		return;
	}
	dropDocument(index);
}

/** The stored files, newest first, flagged when their body is gone. */
export function recentDocuments(): readonly StoredDocument[] {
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
			noteCount: draft.notes.length,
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
		openLoaded(draft, [], [], titleOfSong(draft), null);
		return true;
	}
	const newest = recentDocuments().find((entry) => !entry.missing);
	return newest !== undefined && openStored(newest.id);
}

/** Opens one stored file in a tab; a body that is gone or unreadable changes nothing. */
export function openStored(id: string): boolean {
	const body = readBody(id);
	if (!body) return false;
	const name = readIndex().find((entry) => entry.id === id)?.name ?? titleOfSong(body.song);
	openLoaded(body.song, body.lyrics, body.segments, name, id);
	return true;
}

/** Writes the open document into its stored file, answering whether the tab now owns one. */
export function saveDocumentToHistory(): boolean {
	stash();
	return documents.value.some((tab) => tab.id === activeId.value && tab.fileId !== null);
}

/** Writes every tab into its stored file and answers how many of them now own one. */
export function saveAllDocuments(): { saved: number; total: number } {
	const tabs = stash().map((tab) => persist(tab, tab.snapshot));
	documents.value = tabs;
	return { saved: tabs.filter((tab) => tab.fileId !== null).length, total: tabs.length };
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
		return true;
	} catch {
		return false;
	}
}

/** Drops one stored file and its body; a tab that pointed at it saves under a new id next time. */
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
	documents.value = documents.value.map((tab) => (tab.fileId === id ? { ...tab, fileId: null } : tab));
	return true;
}

/** Loads a document that came from storage, taking the untouched first tab's place when it is free. */
function openLoaded(
	next: Song,
	lines: readonly LyricLine[],
	windows: readonly Segment[],
	name: string,
	fileId: string | null,
): void {
	const tabs = documents.value;
	const reuse = tabs.length === 1 && isPristine(tabs[0]);
	const entry: OpenDocument = {
		...(reuse ? tabs[0] : createDocument()),
		title: name,
		dirty: false,
		fileId,
		snapshot: null,
	};
	documents.value = reuse ? [entry] : [...stash(), entry];
	activeId.value = entry.id;
	restoreSnapshot({ song: next, lyrics: lines, segments: windows, fileName: name, dirty: false });
}

/** Whether an opened file may still take this tab's place: nothing was ever put into it. */
function isPristine(tab: OpenDocument): boolean {
	return (
		tab.snapshot === null &&
		tab.fileId === null &&
		song.value.notes.length === 0 &&
		fileName.value === null &&
		!dirty.value
	);
}

/** Captures the open revision into its tab and writes that tab to storage before it leaves. */
function stash(): readonly OpenDocument[] {
	const id = activeId.value;
	const snapshot = captureSnapshot();
	const tabs = documents.value.map((tab) => {
		if (tab.id !== id) return tab;
		const captured: OpenDocument = {
			...tab,
			title: titleOfSong(snapshot.song),
			dirty: snapshot.dirty,
			snapshot,
		};
		return persist(captured, tab.snapshot);
	});
	documents.value = tabs;
	return tabs;
}

/** Writes a tab to its stored file, skipping a body that is already the stored revision. */
function persist(tab: OpenDocument, previous: DocumentSnapshot | null): OpenDocument {
	const snapshot = tab.snapshot;
	if (!snapshot || snapshot.song.notes.length === 0) return tab;
	if (tab.fileId !== null && isSameRevision(previous, snapshot)) return tab;
	const fileId = tab.fileId ?? createFileId();
	if (!writeBody(fileId, snapshot)) return tab;
	writeIndex({
		id: fileId,
		name: tab.title,
		date: new Date().toLocaleString(),
		ts: Date.now(),
		size: snapshot.song.notes.length,
		tempo: snapshot.song.tempo,
	});
	return { ...tab, fileId };
}

/** Whether two snapshots hold the same revision, judged by the identities an edit replaces. */
function isSameRevision(previous: DocumentSnapshot | null, next: DocumentSnapshot): boolean {
	return (
		previous !== null &&
		previous.song === next.song &&
		previous.lyrics === next.lyrics &&
		previous.segments === next.segments
	);
}

/** Removes a tab and shows its left neighbour; closing an inactive tab leaves the editor alone. */
function dropDocument(index: number): void {
	const closing = documents.value[index];
	const remaining = documents.value.filter((_, at) => at !== index);
	documents.value = remaining;
	if (closing.id !== activeId.value) return;
	const next = remaining[Math.max(0, index - 1)] ?? remaining[0];
	activeId.value = next.id;
	restoreSnapshot(next.snapshot);
}

function createDocument(): OpenDocument {
	sequence += 1;
	return { id: `doc_${sequence}`, title: UNTITLED, dirty: false, fileId: null, snapshot: null };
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
	return draft !== null && draft.notes.length > 0 ? draft : null;
}

/** The file shape of a snapshot's extras: lyrics without session ids, windows as they are. */
function projectExtras(snapshot: DocumentSnapshot): ProjectExtras {
	return {
		lyrics: snapshot.lyrics.map((line) => ({
			tick: line.tick,
			text: settledText(line.text),
			duration: 0,
		})),
		segments: [...snapshot.segments],
	};
}

function writeBody(id: string, snapshot: DocumentSnapshot): boolean {
	try {
		const body = serializeProject(createProjectDocument(snapshot.song, projectExtras(snapshot)));
		localStorage.setItem(BODY_PREFIX + id, body);
		return true;
	} catch {
		// Full or unavailable storage: the tab keeps its revision, the stored copy stays behind.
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

function readBody(id: string): StoredBody | null {
	const text = readBodyText(id);
	if (text === null) return null;
	try {
		const { document } = parseProject(text);
		return {
			song: document.song,
			lyrics: adoptProjectLines(document.extras.lyrics ?? []),
			segments: adoptProjectSegments(document.extras.segments ?? []),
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
