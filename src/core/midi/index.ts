/**
 * The MIDI codec entry points: one reader, one importer, one writer.
 *
 * A caller parses bytes to inspect a file, hands bytes to `midiToSong` to open one, or hands a song
 * to `songToMidi` to save one; how the file is laid out is private to the module behind them.
 *
 * Import states every value it could not keep in the returned warning list, and nothing here is
 * async or touches a clock, the DOM or a store, so the same input always produces the same output.
 */

import type { Song } from '@/core/song/types';
import { writeMidiFile } from './export';
import { importMidiFile, type MidiImportResult } from './import';
import { readMidiFile, type MidiFile } from './reader';

export { MidiExportError } from './export';
export { MidiFileError, type MidiFile, type MidiNote, type MidiTimeSignature, type MidiTrack } from './reader';
export type { MidiImportResult } from './import';

/** Reads the file layout only: no song is built and nothing is approximated. */
export function parseMidi(bytes: Uint8Array): MidiFile {
	return readMidiFile(bytes);
}

/** Opens a file as a song, with one warning per value the model could not hold. */
export function midiToSong(bytes: Uint8Array): MidiImportResult {
	return importMidiFile(readMidiFile(bytes));
}

/** Saves a song as a format 1 file, one track per layer. */
export function songToMidi(song: Song): Uint8Array {
	return writeMidiFile(song);
}
