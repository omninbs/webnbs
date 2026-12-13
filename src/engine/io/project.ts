/**
 * Project files as browser text: one picker read, one download.
 *
 * A project is JSON text, so the byte-level helpers in `files.ts` are wrapped once here instead of
 * every caller decoding the same bytes. The extension and MIME type are decided here too.
 *
 * Both functions are user-gesture driven; neither runs at import time or touches a store.
 */

import { downloadFile, pickFile } from './files';

export const PROJECT_EXTENSION = '.rsnbs';

const PROJECT_ACCEPT = `${PROJECT_EXTENSION},.json,application/json`;
const PROJECT_MIME = 'application/json';

export interface PickedProject {
	name: string;
	text: string;
}

/** Opens the system picker and resolves with the chosen project's text, or `null` when cancelled. */
export async function pickProjectFile(): Promise<PickedProject | null> {
	const picked = await pickFile(PROJECT_ACCEPT);
	if (!picked) return null;
	return { name: picked.name, text: new TextDecoder().decode(picked.bytes) };
}

/** Hands the project text to the browser as a download under the given name. */
export function downloadProject(text: string, name: string): void {
	downloadFile(new TextEncoder().encode(text), name, PROJECT_MIME);
}
