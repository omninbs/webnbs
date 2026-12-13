/**
 * Reading and writing user files through the browser, with no server in between.
 *
 * Files never leave the device: opening is a `File` handle or an `<input type="file">`, saving is
 * an object URL handed to an anchor. Keeping both here means no component invents its own way.
 *
 * All functions are user-gesture driven; none of them run at import time.
 */

export interface PickedFile {
	name: string;
	bytes: Uint8Array;
}

/** Opens the system picker and resolves with the chosen file, or `null` when cancelled. */
export function pickFile(accept: string): Promise<PickedFile | null> {
	return new Promise((resolve) => {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = accept;
		input.addEventListener('change', () => {
			const file = input.files?.[0];
			if (!file) return resolve(null);
			file.arrayBuffer().then((buffer) => resolve({ name: file.name, bytes: new Uint8Array(buffer) }));
		});
		input.addEventListener('cancel', () => resolve(null));
		input.click();
	});
}

export async function readFile(file: File): Promise<PickedFile> {
	return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

/** Hands bytes to the browser as a download; the object URL is revoked after the click. */
export function downloadFile(bytes: Uint8Array, name: string, type = 'application/octet-stream'): void {
	const blob = new Blob([bytes as BlobPart], { type });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = name;
	anchor.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
