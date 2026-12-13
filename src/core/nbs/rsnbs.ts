/**
 * rsnbs: the OpenNBS `.nbs` format, as one self-contained library.
 *
 * A hand port of the `rsnbs` crate, 0.1.12 (MIT OR Apache-2.0), keeping its shape: one vocabulary of
 * values (a version, a key, a volume, a panning, a position), one collection for notes keyed by tick
 * and layer, one song model, and a codec that reads and writes the format's own layout. The whole
 * surface is exported here, so a caller can build, transform and play a song without importing
 * anything else.
 *
 * The writer emits the header's format version, `VERSION_LATEST` (6) when it is unset — the newest
 * version, and the one every instrument can be addressed in. The reader accepts 0 to 6 and reports
 * each value it had to change through `onWarning`; only a header that ends early and a tick past
 * the caller's ceiling are fatal. Both directions run a transformer chain, as the crate does:
 * `instrumentTranslation()` folds preset instruments an older format carried as custom slots back
 * into vanilla ones and restores them on write, `headerStatistics()` derives the header on write.
 *
 * Two behaviours are the editor's rather than the crate's: text is UTF-8 with Windows-1252 as the
 * fallback, so a name in a non-Latin script round-trips, and a tick jump longer than a `u16` is
 * crossed with empty chords instead of being silently shortened.
 *
 * MIT License
 *
 * Copyright (c) 2024-2026 kemiamu & John-Bush14
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
 * associated documentation files (the "Software"), to deal in the Software without restriction,
 * including without limitation the rights to use, copy, modify, merge, publish, distribute,
 * sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or
 * substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
 * BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
 * NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
 * DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

export {
	CUSTOM_INSTRUMENT_BASE,
	Hooks,
	KEY_FS3,
	MAX_CUSTOM_INSTRUMENTS,
	NbsError,
	Notes,
	PANNING_CENTER,
	PANNING_LIMIT,
	VANILLA_INSTRUMENTS,
	VERSION_LATEST,
	VOLUME_FULL,
	applyLayer,
	applyLayers,
	combinePanning,
	combineVolumes,
	concatNotes,
	createCustomInstrument,
	createHeader,
	createLayer,
	createNote,
	createSong,
	defaultTransformers,
	describeKey,
	headerStatistics,
	instrumentDefinition,
	instrumentTranslation,
	keyFromMinecraftNote,
	keyName,
	minecraftNoteOf,
	packLayers,
	panningOf,
	positionOf,
	rescaleToGameTick,
	rescaleToRedstoneTick,
	rescaleToTickRate,
	resolvedNotes,
	songLength,
	vanillaInstruments,
	versionOf,
	volumeOf,
} from './rsnbs-model';
export type {
	CustomInstrument,
	Header,
	Index,
	InstrumentDefinition,
	Layer,
	NbsErrorCode,
	Note,
	Position,
	Song,
	Tick,
	Transformer,
} from './rsnbs-model';
export { NbsFormatError, parseSong, writeSong } from './rsnbs-codec';
export type { ParseOptions, WriteOptions } from './rsnbs-codec';
