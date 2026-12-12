/**
 * The custom sample backup: every audio file a session holds in one archive, with its descriptors.
 *
 * A sample library lives in the browser, so losing the profile loses the sound of every song that
 * used it. A backup puts each file back in the player's hands: the archive carries the audio, and
 * `metadata.json` names each file with its slot, its tuning, its colour and its SHA-256, so an import
 * can recognise a sample it already has and skip it instead of duplicating the library.
 *
 * The bytes are the caller's own encoded audio — this module never re-encodes and never decodes — and
 * a slot the caller names is written, because a backup is meant to restore the numbering the song's
 * notes address. An empty library has nothing to back up, which is `null` rather than an empty zip.
 */

import { writeJsonText } from '@/core/project/json-io';

import { describeSample, type SampleAsset, type SampleMeta } from './assets';
import { zipEntries, type ZipEntry } from './zip';

export const INSTRUMENT_BACKUP_TYPE = 'noteblock-web-instrument-backup';
export const INSTRUMENT_BACKUP_FORMAT_VERSION = 1;
export const INSTRUMENT_BACKUP_FILE = 'metadata.json';

/** Archive name the reference build wrote, so its import recognises the file. */
export const INSTRUMENT_BACKUP_FILE_NAME = 'custom-instruments-backup.zip';

/** One library sample as the caller holds it: encoded audio plus the slot it sounds in. */
export interface BackupInstrument extends SampleAsset {
	/** Library slot the sample occupies; a note addresses it as `20 + instrument`. */
	instrument?: number;
}

/** One sample as the backup's `metadata.json` describes it, under the slot it fills. */
export interface BackupInstrumentMeta extends SampleMeta {
	instrument?: number;
}

export interface InstrumentBackupMetadata {
	type: typeof INSTRUMENT_BACKUP_TYPE;
	formatVersion: number;
	instruments: BackupInstrumentMeta[];
}

export interface InstrumentBackup {
	bytes: Uint8Array;
	fileName: string;
	metadata: InstrumentBackupMetadata;
}

/** Writes one archive of every sample given, or `null` when there is nothing to back up. */
export async function exportInstrumentBackup(
	instruments: readonly BackupInstrument[],
): Promise<InstrumentBackup | null> {
	if (instruments.length === 0) return null;
	const entries: ZipEntry[] = [];
	const metadata = await describeBackup(instruments, entries);
	entries.push({ name: INSTRUMENT_BACKUP_FILE, data: writeJsonText(metadata) });
	return { bytes: await zipEntries(entries), fileName: INSTRUMENT_BACKUP_FILE_NAME, metadata };
}

/** Writes every sample under a name no earlier one took and collects the manifest rows. */
async function describeBackup(
	instruments: readonly BackupInstrument[],
	entries: ZipEntry[],
): Promise<InstrumentBackupMetadata> {
	const taken = new Set<string>();
	const described: BackupInstrumentMeta[] = [];
	for (const instrument of instruments) {
		const slot = instrument.instrument;
		const prefix = String(typeof slot === 'number' ? slot : 0);
		const { fileName, meta } = await describeSample(instrument, taken, prefix);
		entries.push({ name: fileName, data: instrument.data });
		described.push(typeof slot === 'number' ? { ...meta, instrument: slot } : meta);
	}
	return {
		type: INSTRUMENT_BACKUP_TYPE,
		formatVersion: INSTRUMENT_BACKUP_FORMAT_VERSION,
		instruments: described,
	};
}
