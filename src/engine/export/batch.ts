/**
 * Batch export: every open song as its own archive member, described by one manifest.
 *
 * A batch is a backup of a whole session rather than of one song, so each entry is written as the
 * files a single-song export would produce — `<name>.nbs` and, when the song has one, its lyrics and
 * its segment windows — and `manifest.json` lists every `.nbs` with its SHA-256, which is what an
 * import checks a member against before it trusts the group data beside it.
 *
 * The builder returns the entries it wrote as well as the archive, so an app that would rather save
 * the files one by one than hand over a zip never has to render them twice. Two entries whose names
 * collide are renamed rather than silently replacing each other, and the collision is reported.
 */

import { serializeNbs } from '@/core/nbs';
import { writeJsonText, type LyricsJson, type SegmentsJson } from '@/core/project/json-io';
import type { Song } from '@/core/song/types';

import { safeFileName, sha256Ref } from './assets';
import { zipEntries, type ZipEntry } from './zip';

export const BATCH_TYPE = 'noteblock-web-batch';
export const BATCH_FORMAT_VERSION = 1;
export const BATCH_MANIFEST_FILE = 'manifest.json';

/** One song of the batch: what to write, and the name it is written under. */
export interface BatchSong {
	/** File name stem, without a suffix; the entry becomes `<title>.nbs`. */
	title: string;
	song: Song;
	/** Lyrics as `core/project/json-io` writes them; omitted when the song has none. */
	lyrics?: LyricsJson | null;
	/** Segment windows as `core/project/json-io` writes them; omitted when the song is one piece. */
	segments?: SegmentsJson | null;
}

/** One written song: its bytes for a download of its own, and the text beside it. */
export interface BatchItem {
	title: string;
	fileName: string;
	nbs: Uint8Array;
	/** `lyrics.json` text, or `null` when the song has no lyrics. */
	lyrics: string | null;
	/** `segments.json` text, or `null` when the song is one piece. */
	segments: string | null;
	/** `sha256:<hex>`, or an empty string when the browser has no digest. */
	hash: string;
}

export interface BatchManifestFile {
	name: string;
	hash: string;
}

export interface BatchManifest {
	type: typeof BATCH_TYPE;
	formatVersion: number;
	files: BatchManifestFile[];
}

export interface BatchPackOptions {
	/** Archive name; defaults to `rsnbs_batch.zip`. */
	fileName?: string;
	/** Called once per note a `.nbs` writer cannot hold. */
	onWarning?: (message: string) => void;
}

export interface BatchPack {
	bytes: Uint8Array;
	fileName: string;
	manifest: BatchManifest;
	/** Every song as written, in the order the batch listed them. */
	items: readonly BatchItem[];
	/** Names that had to be changed to stay unique. */
	warnings: string[];
}

/** Writes every song of the batch into one archive, with the manifest that describes it. */
export async function exportBatch(
	songs: readonly BatchSong[],
	options: BatchPackOptions = {},
): Promise<BatchPack> {
	const warnings: string[] = [];
	const items: BatchItem[] = [];
	const titles = new Set<string>();
	for (const entry of songs) {
		const title = uniqueTitle(titles, safeFileName(entry.title || entry.song.name), warnings);
		titles.add(title);
		items.push(await writeItem(entry, title, options.onWarning));
	}
	const manifest: BatchManifest = {
		type: BATCH_TYPE,
		formatVersion: BATCH_FORMAT_VERSION,
		files: items.map((item) => ({ name: item.fileName, hash: item.hash })),
	};
	const entries = archiveEntries(items);
	entries.push({ name: BATCH_MANIFEST_FILE, data: writeJsonText(manifest) });
	return {
		bytes: await zipEntries(entries),
		fileName: options.fileName ?? 'rsnbs_batch.zip',
		manifest,
		items,
		warnings,
	};
}

/** Writes the song, its lyrics and its segments under one title. */
async function writeItem(
	entry: BatchSong,
	title: string,
	onWarning?: (message: string) => void,
): Promise<BatchItem> {
	const nbs = await serializeNbs(entry.song, { onWarning });
	return {
		title,
		fileName: `${title}.nbs`,
		nbs,
		lyrics: entry.lyrics ? writeJsonText(entry.lyrics) : null,
		segments: entry.segments ? writeJsonText(entry.segments) : null,
		hash: await sha256Ref(nbs),
	};
}

/** Every member of the archive: one `.nbs` per song, the group data named after it. */
function archiveEntries(items: readonly BatchItem[]): ZipEntry[] {
	const entries: ZipEntry[] = [];
	for (const item of items) {
		entries.push({ name: item.fileName, data: item.nbs });
		if (item.lyrics) entries.push({ name: `${item.title}.lyrics.json`, data: item.lyrics });
		if (item.segments) entries.push({ name: `${item.title}.segments.json`, data: item.segments });
	}
	return entries;
}

/** A title no earlier song took; a repeat gains a counter, because a zip cannot hold both. */
function uniqueTitle(taken: ReadonlySet<string>, title: string, warnings: string[]): string {
	if (!taken.has(title)) return title;
	let counter = 2;
	while (taken.has(`${title} (${counter})`)) counter += 1;
	const unique = `${title} (${counter})`;
	warnings.push(`batch: "${title}" repeats, the second song was written as "${unique}"`);
	return unique;
}
