/**
 * The twenty vanilla note-block samples, resolved to fingerprinted asset URLs.
 *
 * Playback transposes one sample per instrument, so this set *is* the sound palette: it ships with
 * the app as bundled assets, never fetched from a CDN, and every URL goes through Vite's asset
 * pipeline so a build cannot lose or cache-collide them.
 *
 * `SAMPLE_NAMES` is index-aligned with the NBS instrument ids; an id outside the table plays harp,
 * which is what a file produced by a newer NBS version degrades to.
 */

const SAMPLE_URLS_BY_FILE = import.meta.glob<string>('./samples/*.ogg', {
	query: '?url',
	import: 'default',
	eager: true,
});

/** Bundled sample name per NBS instrument id, in id order. */
export const SAMPLE_NAMES = [
	'harp',
	'dbass',
	'bdrum',
	'sdrum',
	'click',
	'guitar',
	'flute',
	'bell',
	'icechime',
	'xylobone',
	'iron_xylophone',
	'cow_bell',
	'didgeridoo',
	'bit',
	'banjo',
	'pling',
	'copper',
	'copper_exposed',
	'copper_weathered',
	'copper_oxidized',
] as const;

/** Sample name to URL, one entry per bundled file. */
export const SAMPLE_URLS: ReadonlyMap<string, string> = new Map(
	Object.entries(SAMPLE_URLS_BY_FILE).map(([path, url]) => [fileName(path), url]),
);

/** Instrument id to the sample it plays; unknown ids fall back to harp. */
export function sampleNameFor(instrument: number): string {
	return SAMPLE_NAMES[instrument] ?? SAMPLE_NAMES[0];
}

function fileName(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.'));
}
