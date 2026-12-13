/**
 * The slice of JSZip 3.10 this build calls: open an archive, add entries, write the bytes.
 *
 * The library is vendored as it ships — one minified UMD bundle that installs itself on `window` —
 * so these declarations are hand-written for the calls an export pack makes and nothing else.
 *
 * Reading a pack back is not here: `?url` serves the bundle to the browser, `vendor/index.ts` owns
 * loading it, and an unreached member of the API is a promise this build does not keep.
 */

/** What `generateAsync` can hand back; a pack always asks for bytes. */
export type ZipOutputType =
	| 'base64'
	| 'binarystring'
	| 'uint8array'
	| 'arraybuffer'
	| 'blob'
	| 'nodebuffer';

export interface ZipGenerateOptions {
	type: ZipOutputType;
	/** `STORE` is the default the reference build wrote; `DEFLATE` only shrinks text entries. */
	compression?: 'STORE' | 'DEFLATE';
	compressionOptions?: { level: number } | null;
	mimeType?: string;
}

/** One archive being built, entry by entry. */
export interface ZipArchive {
	/** Adds an entry; a repeated name replaces the earlier one rather than adding a second. */
	file(name: string, data: Uint8Array | ArrayBuffer | string): this;
	/** Adds an empty folder entry, which is only needed for a folder no file creates. */
	folder(name: string): ZipArchive;
	/** Lists an entry's metadata without reading it, or `null` when the name is absent. */
	file(name: string): { name: string; dir: boolean } | null;
	generateAsync(options: ZipGenerateOptions): Promise<Uint8Array>;
}

export interface JSZipConstructor {
	new (): ZipArchive;
}
