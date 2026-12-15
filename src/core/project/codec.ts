/**
 * The project file codec: one writer that emits canonical text, one reader that validates it.
 *
 * The writer fixes the key order of every object it emits and sorts the extras bag, so two saves of
 * the same document are byte-identical and a diff of two projects only shows real changes. The
 * reader is the format module's validation plus the JSON step, so every failure is typed.
 *
 * Neither function touches the DOM, storage or a store.
 */

import type { Clip, Instrument, Loop, Note, Song, Track } from '@/core/song/types';
import {
	PROJECT_FORMAT,
	PROJECT_VERSION,
	ProjectFormatError,
	readProjectDocument,
	type LyricLine,
	type ProjectDocument,
	type ProjectExtras,
	type ProjectReadResult,
} from './format';

/** Writes the document as indented JSON text, the shape a project file on disk has. */
export function serializeProject(document: ProjectDocument): string {
	return `${JSON.stringify(writeDocument(document), null, '\t')}\n`;
}

/** Reads project text, reporting every value the load had to settle. */
export function parseProject(text: string): ProjectReadResult {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		throw new ProjectFormatError('not-json', 'text', `is not JSON (${detail})`);
	}
	return readProjectDocument(value);
}

function writeDocument(document: ProjectDocument): unknown {
	return {
		format: PROJECT_FORMAT,
		version: PROJECT_VERSION,
		savedAt: document.savedAt,
		song: writeSong(document.song),
		extras: writeExtras(document.extras),
	};
}

/** Spell the model out in its declared order rather than leaning on the key order of an object. */
function writeSong(song: Song): unknown {
	return {
		version: song.version,
		name: song.name,
		author: song.author,
		originalAuthor: song.originalAuthor,
		description: song.description,
		tempo: song.tempo,
		timeSignature: song.timeSignature,
		length: song.length,
		loop: writeLoop(song.loop),
		tracks: song.tracks.map((track) => writeTrack(track)),
		instruments: song.instruments.map((instrument) => writeInstrument(instrument)),
	};
}

/** Lyrics first, then every other key in sort order, so insertion order never reaches the file. */
function writeExtras(extras: ProjectExtras): unknown {
	const written: Record<string, unknown> = { lyrics: extras.lyrics.map((line) => writeLyricLine(line)) };
	for (const key of Object.keys(extras).sort()) {
		if (key !== 'lyrics') written[key] = extras[key];
	}
	return written;
}

function writeLoop(loop: Loop): unknown {
	return { enabled: loop.enabled, count: loop.count, start: loop.start };
}

function writeTrack(track: Track): unknown {
	return {
		id: track.id,
		name: track.name,
		volume: track.volume,
		pan: track.pan,
		muted: track.muted,
		exposed: track.exposed,
		notes: track.notes.map((note) => writeNote(note)),
		clips: track.clips.map((clip) => writeClip(clip)),
	};
}

function writeNote(note: Note): unknown {
	return {
		id: note.id,
		tick: note.tick,
		instrument: note.instrument,
		key: note.key,
		velocity: note.velocity,
		pan: note.pan,
		detune: note.detune,
	};
}

function writeClip(clip: Clip): unknown {
	return { id: clip.id, tick: clip.tick, source: clip.source };
}

function writeInstrument(instrument: Instrument): unknown {
	return {
		id: instrument.id,
		name: instrument.name,
		sound: instrument.sound,
		pressKey: instrument.pressKey,
		key: instrument.key,
	};
}

function writeLyricLine(line: LyricLine): unknown {
	return { tick: line.tick, text: line.text, duration: line.duration };
}
