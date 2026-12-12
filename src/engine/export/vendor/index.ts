/**
 * The two vendored pack libraries, loaded once as classic scripts from the bundle.
 *
 * JSZip and lame ship as minified UMD/global bundles: JSZip installs `window.JSZip`, while lame
 * relies on a top-level function declaration becoming a global, which only a classic script gives
 * it. Importing either as a module would therefore work for one and silently leave the other
 * undefined, so both are loaded the same way — a `<script>` whose URL comes from Vite's asset
 * pipeline, which keeps the bytes inside the build and fetches nothing from a network.
 *
 * Each loader caches its promise, so a second export reuses the loaded bundle, and a load failure
 * rejects every caller waiting on it with the one error that says which library is missing.
 */

import lameUrl from './lame.min.js?url';
import jszipUrl from './jszip.min.js?url';
import type { Lamejs } from './lame.min';
import type { JSZipConstructor } from './jszip.min';

export type { Lamejs, Mp3Encoder } from './lame.min';
export type { JSZipConstructor, ZipArchive, ZipGenerateOptions } from './jszip.min';

/** The globals a vendored bundle installs. */
interface VendorGlobals {
	JSZip?: JSZipConstructor;
	lamejs?: Lamejs;
}

let zipLoading: Promise<JSZipConstructor> | null = null;
let lameLoading: Promise<Lamejs> | null = null;

/** The same promise per URL, so a bundle two callers need is only ever fetched and run once. */
const loading = new Map<string, Promise<void>>();

/** Resolves with the JSZip constructor, loading the bundle on first use. */
export function loadZip(): Promise<JSZipConstructor> {
	zipLoading ??= install(jszipUrl, 'JSZip');
	return zipLoading;
}

/** Resolves with the lame encoder table, loading the bundle on first use. */
export function loadLame(): Promise<Lamejs> {
	lameLoading ??= install(lameUrl, 'lamejs');
	return lameLoading;
}

function install<K extends keyof VendorGlobals>(
	url: string,
	name: K,
): Promise<NonNullable<VendorGlobals[K]>> {
	return loadScript(url).then(() => {
		const bundle = (globalThis as VendorGlobals)[name];
		if (!bundle) throw new Error(`export: the ${name} bundle loaded but installed no global`);
		return bundle;
	});
}

function loadScript(url: string): Promise<void> {
	const pending = loading.get(url);
	if (pending) return pending;
	const started = new Promise<void>((resolve, reject) => {
		const element = document.createElement('script');
		element.src = url;
		element.addEventListener('load', () => resolve());
		element.addEventListener('error', () => reject(new Error(`export: cannot load ${url}`)));
		document.head.appendChild(element);
	});
	loading.set(url, started);
	return started;
}
