/**
 * What a pack has to know about one audio file: its name inside the archive, and its digest.
 *
 * A pack carries bytes that came from somewhere else — a custom sample the user imported, an audio
 * lane's decoded WAV — and a manifest points at each one by name, so the naming rules and the digest
 * live here once instead of being re-invented per pack. Every pack that carries samples therefore
 * describes them the same way, and an import written once reads them all.
 *
 * The digest is the SHA-256 of the bytes in lowercase hex, written with a `sha256:` prefix, which is
 * what an import compares against to skip a duplicate and to warn about a damaged song. A caller may
 * hand a digest it already has, with the prefix or without; both mean the same thing.
 */

/** One custom sample a pack carries, as the caller holds it. */
export interface SampleAsset {
	name: string;
	/** Encoded audio, as it was imported. */
	data: Uint8Array;
	/** MIME type the audio was imported with, which decides the member's extension. */
	mime?: string;
	/** Name the audio was imported under, used when the MIME type says nothing. */
	originalName?: string;
	/** Digest of `data`; computed when absent. */
	hash?: string;
	/** Key the sample is tuned to, `0`–`87`. */
	pitch?: number;
	/** Colour of the sample's row, `#rrggbb`. */
	color?: string;
}

/** One sample as every pack's manifest describes it. */
export interface SampleMeta {
	name: string;
	file: string;
	hash: string;
	pitch: number;
	color: string;
}

export const HASH_PREFIX = 'sha256:';

/** Colour a sample row falls back to, matching the reference build's default. */
const DEFAULT_SAMPLE_COLOR = '#4aa3ff';

/** Pitch a sample is tuned to when the caller does not say: A0 in NBS key terms. */
const DEFAULT_SAMPLE_PITCH = 33;

/** Characters no file system in the download path accepts, replaced rather than stripped. */
const UNSAFE_NAME = /[\\/:*?"<>|]/g;

/** Name a pack may hand to the browser: unsafe characters become `_` and an empty name a default. */
export function safeFileName(name: string, fallback = 'Untitled'): string {
	const cleaned = String(name ?? '')
		.replace(UNSAFE_NAME, '_')
		.trim();
	return cleaned || fallback;
}

/** Strips a file extension a song name may still carry, so `song.nbs` does not become `song.nbs.mnb`. */
export function stripSongExtension(name: string): string {
	return name.replace(/\.(nbs|mnb|zip|mid|midi)$/i, '');
}

/** Extension an audio file takes, read from its MIME type first and its original name second. */
export function audioExtension(mime: string | undefined, originalName = ''): string {
	const type = (mime ?? '').toLowerCase();
	if (type.includes('mpeg') || type.includes('/mp3')) return '.mp3';
	if (type.includes('wav') || type.includes('wave') || type.includes('x-wav')) return '.wav';
	if (type.includes('ogg') || type.includes('vorbis')) return '.ogg';
	if (type.includes('flac')) return '.flac';
	if (type.includes('webm')) return '.webm';
	if (type.includes('aac') || type.includes('mp4')) return '.m4a';
	const fromName = /\.([a-z0-9]{2,4})$/i.exec(originalName);
	return fromName ? `.${fromName[1].toLowerCase()}` : '.bin';
}

/** A file name that no earlier entry took; a clash is prefixed with the slot that produced it. */
export function uniqueFileName(taken: ReadonlySet<string>, fileName: string, prefix: string): string {
	return taken.has(fileName) ? `${prefix}_${fileName}` : fileName;
}

/** Names one sample for its archive and describes it, so every pack writes the same manifest row. */
export async function describeSample(
	asset: SampleAsset,
	taken: Set<string>,
	prefix: string,
): Promise<{ fileName: string; meta: SampleMeta }> {
	const stem = safeFileName(asset.name, `instrument_${prefix}`);
	const fileName = uniqueFileName(taken, `${stem}${audioExtension(asset.mime, asset.originalName)}`, prefix);
	taken.add(fileName);
	return {
		fileName,
		meta: {
			name: asset.name,
			file: fileName,
			hash: await digestOf(asset.hash, asset.data),
			pitch: Number.isFinite(asset.pitch) ? (asset.pitch as number) : DEFAULT_SAMPLE_PITCH,
			color: asset.color || DEFAULT_SAMPLE_COLOR,
		},
	};
}

/** SHA-256 of the bytes as lowercase hex, or an empty string where the browser has no digest. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const subtle = globalThis.crypto?.subtle;
	if (!subtle) return '';
	const digest = await subtle.digest('SHA-256', bytes as unknown as BufferSource);
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The digest as a pack writes it: prefixed, or empty when the browser could not compute one. */
export async function sha256Ref(bytes: Uint8Array): Promise<string> {
	const hex = await sha256Hex(bytes);
	return hex ? `${HASH_PREFIX}${hex}` : '';
}

/** The digest a caller supplied, prefixed; one computed over the bytes when it supplied none. */
export async function digestOf(hash: string | undefined, bytes: Uint8Array): Promise<string> {
	if (!hash) return await sha256Ref(bytes);
	return `${HASH_PREFIX}${hash.replace(/^sha256:/i, '').toLowerCase()}`;
}
