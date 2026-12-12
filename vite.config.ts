import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

/** Single-page build: assets resolve relatively so a static host can serve any subpath. */
export default defineConfig({
	base: './',
	plugins: [preact()],
	define: {
		__APP_VERSION__: JSON.stringify(
			(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version,
		),
	},
	resolve: {
		alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
		// One Preact and one signals instance, whatever stray nested installs a checkout carries:
		// two copies patch different options objects and the app dies at the first hook.
		dedupe: ['preact', '@preact/signals', '@preact/signals-core'],
	},
	build: {
		target: 'es2022',
		chunkSizeWarningLimit: 900,
	},
});
