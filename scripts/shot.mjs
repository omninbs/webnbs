#!/usr/bin/env node
/**
 * Renders one screenshot of the built app in headless Chromium.
 *
 * A visual claim is only worth its pixels, so every UI change is checked by looking at a shot of
 * the built app rather than at a passing type check. The script serves `dist/` over loopback,
 * optionally seeds a probe song into the draft slot the app restores from, and writes a PNG.
 *
 *     node scripts/shot.mjs /tmp/nbs.png --song probe
 *     node scripts/shot.mjs /tmp/empty.png
 *
 * Options: --dist, --song <probe|none|path.json>, --width, --height,
 * --budget (virtual time in ms), --port (0 = pick one), --keep (leave the server up).
 */

import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ogg': 'audio/ogg',
	'.wav': 'audio/wav',
	'.woff2': 'font/woff2',
};

const FLAGS = new Set(['keep']);
const args = new Map();
const argv = process.argv.slice(2);
for (let at = 0; at < argv.length; at += 1) {
	const raw = argv[at];
	if (!raw.startsWith('--')) {
		args.set('out', raw);
		continue;
	}
	const [key, inline] = raw.slice(2).split('=');
	if (inline !== undefined) args.set(key, inline);
	else if (FLAGS.has(key)) args.set(key, 'true');
	else args.set(key, argv[++at] ?? 'true');
}

const out = resolve(args.get('out') ?? '/tmp/shot.png');
const dist = resolve(args.get('dist') ?? 'dist');
const songArg = args.get('song') ?? 'none';
const width = Number(args.get('width') ?? 1440);
const height = Number(args.get('height') ?? 900);
const budget = Number(args.get('budget') ?? 5000);
const port = Number(args.get('port') ?? 0);

if (!existsSync(join(dist, 'index.html'))) fail(`no build in ${dist}; run: npx vite build`);

const seeded = await seed();
const server = await serve(dist);
const origin = `http://127.0.0.1:${server.address().port}`;
const target = args.get('path') ?? (seeded ? '/__seed.html' : '/');

await acquireLock();
const profile = await mkdtemp(join(tmpdir(), 'shot-profile-'));
const flags = [
	'--headless=new',
	'--no-sandbox',
	'--disable-dev-shm-usage',
	'--disable-gpu',
	'--hide-scrollbars',
	`--window-size=${width},${height}`,
	`--virtual-time-budget=${budget}`,
	`--user-data-dir=${profile}`,
	`--screenshot=${out}`,
	`${origin}${target}`,
];

try {
	await run('chromium', flags, { timeout: budget + 60000, maxBuffer: 1 << 24 });
} catch (error) {
	const noise = String(error.stderr ?? '').split('\n').filter((line) => /Uncaught|ERROR:|Failed to/.test(line));
	fail(`chromium failed: ${noise.slice(0, 5).join(' | ') || error.message}`);
} finally {
	if (args.get('keep') !== 'true') server.close();
}

if (!existsSync(out)) fail(`chromium wrote no screenshot to ${out}; the machine was probably out of memory`);
const info = await stat(out);
console.log(`${out}  ${info.size} bytes  ${width}x${height}  ${songArg === 'none' ? 'empty' : `song=${songArg}`}`);

/**
 * Serialises concurrent runs: the machine has room for one Chromium, and a second run starves the
 * first until it exits without writing a frame. Stale locks expire so a crash cannot wedge the tool.
 */
async function acquireLock() {
	const lock = join(tmpdir(), 'webnbs-shot.lock');
	for (let waited = 0; waited < 300000; waited += 500) {
		try {
			await mkdir(lock);
			process.on('exit', () => rmSync(lock, { recursive: true, force: true }));
			return;
		} catch {
			const age = existsSync(lock) ? Date.now() - (await stat(lock)).mtimeMs : 0;
			if (age > 90000) rmSync(lock, { recursive: true, force: true });
			else await new Promise((done) => setTimeout(done, 500));
		}
	}
	fail('timed out waiting for another screenshot run to finish');
}

function fail(message) {
	console.error(message);
	process.exit(1);
}

/** Writes a draft into the served tree so the app restores a known song on load. */
async function seed() {
	if (songArg === 'none') return false;
	const song = songArg === 'probe' ? probeSong() : JSON.parse(await readFile(resolve(songArg), 'utf8'));
	await writeFile(join(dist, '__seed.html'), seedPage({ song }));
	return true;
}

/** Probe song: three layers spanning range, dense enough to judge geometry and grid contrast. */
function probeSong() {
	const song = {
		version: 6,
		name: 'Probe',
		author: 'cmy',
		originalAuthor: '',
		description: '',
		tempo: 10,
		timeSignature: 4,
		length: 128,
		loop: { enabled: false, count: 0, start: 0 },
		layers: [
			{ id: 1, name: 'Lead', volume: 100, pan: 100, locked: false },
			{ id: 2, name: 'Bass', volume: 80, pan: 60, locked: false },
			{ id: 3, name: 'Drums', volume: 90, pan: 100, locked: true },
		],
		notes: [],
		instruments: [],
	};
	const steps = [0, 2, 4, 7, 9];
	let id = 10;
	const push = (tick, layer, instrument, key, velocity = 100) =>
		song.notes.push({ id: id++, tick, layer, instrument, key, velocity, pan: 100, detune: 0 });
	for (let i = 0; i < 16; i += 1) push(i * 8, 0, 0, 45 + steps[i % 5]);
	for (let i = 0; i < 8; i += 1) push(i * 16, 1, 1, 33 + [0, 3, 7][i % 3]);
	for (let i = 0; i < 16; i += 2) push(i * 8, 2, 3, 39);
	return song;
}

function seedPage({ song }) {
	const draft = JSON.stringify({ version: 1, savedAt: Date.now(), song });
	const script = `localStorage.setItem('webnbs.draft', ${JSON.stringify(draft)});location.replace('/');`;
	return `<!doctype html><meta charset="utf-8"><title>seed</title><script>${script}</script>`;
}

/** Static server for the built tree; `__seed.html` is served when a seed is written. */
async function serve(root) {
	const server = createServer(async (req, res) => {
		const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
		const file = join(root, path === '/' ? 'index.html' : path);
		if (!file.startsWith(root)) return res.writeHead(403).end();
		try {
			const body = await readFile(file);
			res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body);
		} catch {
			res.writeHead(404).end('not found');
		}
	});
	await new Promise((done) => server.listen(port, '127.0.0.1', done));
	return server;
}
