/**
 * The one way this build writes a zip: named entries in, the archive's bytes out.
 *
 * Every pack an export produces is a plain archive of named entries, so assembling one is a single
 * call and a pack module never touches JSZip. Entries are stored, not deflated — the reference build
 * wrote them that way, the largest members are already-compressed audio, and a stored archive opens
 * in every reader that reads the format at all.
 *
 * The bytes come back as a `Uint8Array` because that is what the download helper takes; labelling
 * them `application/zip` and naming the file is the caller's business.
 */

import { loadZip } from './vendor';

/** One archive member: bytes for anything binary, text for the JSON a pack writes beside them. */
export interface ZipEntry {
	/** Name inside the archive; a repeated name replaces the earlier entry. */
	name: string;
	data: Uint8Array | string;
}

/** Builds an archive holding exactly the entries given, in the order they are given. */
export async function zipEntries(entries: readonly ZipEntry[]): Promise<Uint8Array> {
	const JSZip = await loadZip();
	const archive = new JSZip();
	for (const entry of entries) archive.file(entry.name, entry.data);
	return archive.generateAsync({ type: 'uint8array', mimeType: 'application/zip' });
}

/** Wraps zip bytes as a download payload; naming the file and clicking an anchor is the app's job. */
export function zipBlob(bytes: Uint8Array): Blob {
	return new Blob([bytes as BlobPart], { type: 'application/zip' });
}
