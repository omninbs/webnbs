/**
 * MIDI import surface: the file the picker read, its tracks, and the reading the importer applies.
 *
 * The dialog is a projection of the parsed file: the chips and the track rows come from `MidiFile`,
 * the starting values from the importer run with no options, and the preview from the importer run
 * with the choices currently on screen. Confirming hands the options to the command that replaces
 * the document, so one import is one document revision rather than a stack of edits.
 *
 * The markup and the class names are the ported legacy popup, so the surface keeps the metrics the
 * editor's users learned; `midi-dialog.css` adds only the track table and the hint deltas.
 */

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { MidiImportPayload } from '@/app/commands/actions';
import { t } from '@/app/i18n';
import { vanillaInstrumentLabel } from '@/app/i18n/instruments';
import { dialogs } from '@/app/store/ui';
import { importMidiFile, PERCUSSION_CHANNEL, type MidiImportOptions } from '@/core/midi/import';
import type { MidiFile, MidiTrack } from '@/core/midi/reader';
import { VANILLA_INSTRUMENTS } from '@/core/song/types';
import { flatNotes } from '@/core/song/song';
import { Button, Dialog, Icon } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';
import './midi-dialog.css';

/** Value a track's instrument select carries while it follows the file's own programs. */
const AUTOMATIC = -1;

/** The wire range of the model's tempo, the values a `.nbs` header can store. */
const TEMPO_MIN = 0.01;
const TEMPO_MAX = 655.35;

/** The bar lengths the model can store, offered the way the legacy dialog offered them. */
const BAR_CHOICES = Array.from({ length: 32 }, (_, index) => index + 1);

const INSTRUMENT_IDS = Array.from({ length: VANILLA_INSTRUMENTS.length }, (_, id) => id);

const MICROSECONDS_PER_SECOND = 1_000_000;

const DEFAULT_MICROSECONDS_PER_QUARTER = 500_000;

type TabId = 'basic' | 'tracks';

export function MidiImportDialog({ entry, onClose }: DialogViewProps) {
	const payload = readPayload(entry.payload);
	if (!payload) return <UnreadableMidi onClose={onClose} />;
	return <MidiImportSurface payload={payload} entryId={entry.id} onClose={onClose} />;
}

/** A payload that does not match the command's contract closes as a plain notice. */
function UnreadableMidi({ onClose }: { onClose: () => void }) {
	return (
		<Dialog
			title={t('dialog.importMidi')}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<Button variant="primary" onClick={onClose}>
					{t('common.close')}
				</Button>
			}
		>
			<p class="dlg-text">{t('dialog.couldNotImportMidi')}</p>
		</Dialog>
	);
}

interface SurfaceProps {
	payload: MidiImportPayload;
	entryId: string;
	onClose: () => void;
}

function MidiImportSurface({ payload, entryId, onClose }: SurfaceProps) {
	const { file } = payload;
	const frame = useRef<HTMLDivElement>(null);
	const defaults = useMemo(() => importMidiFile(file), [file]);
	const [tab, setTab] = useState<TabId>('basic');
	const [tempo, setTempo] = useState(() => String(defaults.song.tempo));
	const [timeSignature, setTimeSignature] = useState(() => String(defaults.song.timeSignature));
	const [smart, setSmart] = useState(true);
	const [merge, setMerge] = useState(false);
	const [included, setIncluded] = useState<boolean[]>(() => file.tracks.map((track) => track.notes.length > 0));
	const [choices, setChoices] = useState<number[]>(() => file.tracks.map(() => AUTOMATIC));
	const automatic = useMemo(
		() => file.tracks.map((_, index) => automaticInstruments(file, index, smart)),
		[file, smart],
	);

	useEffect(() => {
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		frame.current?.focus();
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape') return;
			const stack = dialogs.value;
			if (stack[stack.length - 1]?.id !== entryId) return;
			event.preventDefault();
			onClose();
		};
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('keydown', onKeyDown);
			previous?.focus();
		};
	}, [entryId, onClose]);

	const options = useMemo<MidiImportOptions>(() => {
		const instruments: Record<number, number> = {};
		choices.forEach((choice, index) => {
			if (choice !== AUTOMATIC) instruments[index] = choice;
		});
		return {
			tracks: included.flatMap((on, index) => (on ? [index] : [])),
			smartSubstitution: smart,
			mergeInstruments: merge,
			instruments,
		};
	}, [included, choices, smart, merge]);
	const preview = useMemo(() => importMidiFile(file, options), [file, options]);

	const tempoValue = Number.parseFloat(tempo);
	const tempoValid = Number.isFinite(tempoValue) && tempoValue >= TEMPO_MIN && tempoValue <= TEMPO_MAX;
	const noteCount = flatNotes(preview.song).length;
	const layerCount = noteCount === 0 ? 0 : preview.song.tracks.length;
	const canImport = tempoValid && noteCount > 0;

	function toggleTrack(index: number, on: boolean): void {
		setIncluded((current) => current.map((value, at) => (at === index ? on : value)));
	}

	function chooseInstrument(index: number, choice: number): void {
		setChoices((current) => current.map((value, at) => (at === index ? choice : value)));
	}

	function confirm(): void {
		if (!canImport) return;
		payload.import({ ...options, tempo: tempoValue, timeSignature: Number.parseInt(timeSignature, 10) });
		onClose();
	}

	return (
		<div
			class="popup active"
			id="midi-popup"
			role="dialog"
			aria-modal="true"
			aria-label={t('dialog.importMidi')}
			onPointerDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				ref={frame}
				class="popup-content midi-import-dialog"
				tabIndex={-1}
				onPointerDown={(event) => event.stopPropagation()}
			>
				<div class="settings-header midi-header">
					<span class="midi-header-glyph">
						<Icon name="FileInput" />
					</span>
					<div class="midi-header-copy">
						<h4>{t('dialog.importMidi')}</h4>
						<span class="midi-header-file">{payload.name}</span>
					</div>
					<button class="settings-close-btn" type="button" aria-label={t('common.close')} onClick={onClose}>
						×
					</button>
				</div>

				<div class="midi-file-info">
					<span class="midi-meta-chip">
						<Icon name="FileAudio" />
						<span>{t('dialog.format')} {file.format}</span>
					</span>
					<span class="midi-meta-chip">
						<Icon name="Clock" />
						<span>{formatDuration(fileDuration(file))}</span>
					</span>
					<span class="midi-meta-chip">
						<Icon name="Layers" />
						<span>{file.tracks.length} {t('dialog.find.track')}</span>
					</span>
					<span class="midi-meta-chip">
						<Icon name="Music" />
						<span>{noteTotal(file)} {t('unit.notes')}</span>
					</span>
				</div>

				<div class="midi-body">
					<nav class="midi-tabs" role="tablist">
						<button
							class={`midi-tab${tab === 'basic' ? ' active' : ''}`}
							type="button"
							role="tab"
							aria-selected={tab === 'basic'}
							onClick={() => setTab('basic')}
						>
							<Icon name="Sliders" />
							<span>{t('dialog.basic')}</span>
						</button>
						<button
							class={`midi-tab${tab === 'tracks' ? ' active' : ''}`}
							type="button"
							role="tab"
							aria-selected={tab === 'tracks'}
							onClick={() => setTab('tracks')}
						>
							<Icon name="List" />
							<span>{t('dialog.midi.track')}</span>
						</button>
					</nav>

					<div class="midi-tab-content">
						<div
							class={`midi-tab-panel${tab === 'basic' ? ' active' : ''}`}
							id="midi-tab-basic"
							role="tabpanel"
						>
							<div class="midi-settings">
								<section class="midi-group">
									<div class="midi-group-head">
										<h5 class="midi-group-title">
											<Icon name="Gauge" />
											{t('dialog.timingPrecision')}
										</h5>
										<p class="midi-group-desc">
											{t('dialog.midi.uniformHint')}
										</p>
									</div>
									<div class="midi-card">
										<div class="midi-row">
											<span class="midi-row-label">{t('dialog.tempoTicksSec')}</span>
											<input
												class="midi-control"
												type="number"
												min={TEMPO_MIN}
												max={TEMPO_MAX}
												step={0.01}
												aria-label={t('dialog.tempoTicksSec')}
												value={tempo}
												onInput={(event) => setTempo(event.currentTarget.value)}
											/>
											<span class="midi-hint-text">
												{t('dialog.midi.fileTempo', { value: defaults.song.tempo })}
											</span>
										</div>
										<div class="midi-row">
											<span class="midi-row-label">{t('dialog.midi.timeSignature')}</span>
											<select
												class="midi-control midi-control-sm"
												aria-label={t('dialog.midi.timeSignature')}
												value={timeSignature}
												onChange={(event) => setTimeSignature(event.currentTarget.value)}
											>
												{BAR_CHOICES.map((beats) => (
													<option key={beats} value={String(beats)}>
														{`${beats} / 4`}
													</option>
												))}
											</select>
										</div>
										{tempoValid ? null : (
											<div class="midi-row midi-row-warn">
												<Icon name="TriangleAlert" />
												<span>{t('toast.tempoRange', { min: TEMPO_MIN, max: TEMPO_MAX })}</span>
											</div>
										)}
									</div>
								</section>

								<section class="midi-group">
									<div class="midi-group-head">
										<h5 class="midi-group-title">
											<Icon name="List" />
											{t('dialog.trackHandling')}
										</h5>
										<p class="midi-group-desc">
											{t('dialog.midi.mappingHint')}
										</p>
									</div>
									<div class="midi-card">
										<div class="midi-row">
											<label class="midi-check">
												<input
													type="checkbox"
													checked={smart}
													onChange={(event) => setSmart(event.currentTarget.checked)}
												/>
												<span>{t('dialog.enableSmartTimbreSubstitution')}</span>
											</label>
											<span class="midi-help" title={t('dialog.midi.smartTimbreHint')}>
												<Icon name="CircleHelp" />
											</span>
										</div>
										<div class="midi-row">
											<label class="midi-check">
												<input
													type="checkbox"
													checked={merge}
													onChange={(event) => setMerge(event.currentTarget.checked)}
												/>
												<span>{t('dialog.midi.mergeSameTimbre')}</span>
											</label>
											<span class="midi-help" title={t('dialog.midi.mergeHint')}>
												<Icon name="CircleHelp" />
											</span>
										</div>
									</div>
								</section>

								<section class="midi-group">
									<div class="midi-group-head">
										<h5 class="midi-group-title">
											<Icon name="Info" />
											{t('dialog.midiInformation')}
										</h5>
									</div>
									<p class="midi-note-bar">
										<Icon name="Info" />
										<span>
											{noteCount === 0
												? t('toast.noNotes')
												: t('dialog.midi.importSummary', {
														layers: layerCount,
														notes: noteCount,
													})}
										</span>
									</p>
									{preview.warnings.length === 0 ? null : (
										<p class="midi-note-bar midi-import-warnings">
											<Icon name="TriangleAlert" />
											<span>
												{t('dialog.midi.approxCount', {
													count: preview.warnings.length,
												})}
											</span>
										</p>
									)}
								</section>
							</div>
						</div>

						<div
							class={`midi-tab-panel${tab === 'tracks' ? ' active' : ''}`}
							id="midi-tab-tracks"
							role="tabpanel"
						>
							{file.tracks.length === 0 ? (
								<p class="midi-note-bar">{t('dialog.noMidiTrackData')}</p>
							) : (
								<div class="midi-table-wrap">
									<table class="midi-table midi-import-table">
										<thead>
											<tr>
												<th>#</th>
												<th>{t('dialog.name')}</th>
												<th>{t('dialog.channel')}</th>
												<th>{t('unit.note')}</th>
												<th>{t('dialog.timbre')}</th>
												<th>{t('dialog.import')}</th>
											</tr>
										</thead>
										<tbody>
											{file.tracks.map((track, index) => (
												<TrackRow
													key={index}
													track={track}
													index={index}
													included={included[index] ?? true}
													choice={choices[index] ?? AUTOMATIC}
													automatic={automatic[index] ?? []}
													onToggle={toggleTrack}
													onChoose={chooseInstrument}
												/>
											))}
										</tbody>
									</table>
								</div>
							)}
						</div>
					</div>
				</div>

				<div class="popup-actions">
					<button class="popup-btn popup-btn-cancel" type="button" onClick={onClose}>
						{t('common.cancel')}
					</button>
					<button
						class={`popup-btn popup-btn-primary${canImport ? '' : ' disabled'}`}
						type="button"
						aria-disabled={!canImport || undefined}
						onClick={() => {
							if (canImport) confirm();
						}}
					>
						{t('dialog.import')}
					</button>
				</div>
			</div>
		</div>
	);
}

interface TrackRowProps {
	track: MidiTrack;
	index: number;
	included: boolean;
	choice: number;
	automatic: readonly number[];
	onToggle(index: number, included: boolean): void;
	onChoose(index: number, choice: number): void;
}

function TrackRow({ track, index, included, choice, automatic, onToggle, onChoose }: TrackRowProps) {
	const channels = [...new Set(track.notes.map((note) => note.channel))].sort((left, right) => left - right);
	const melodic = track.notes.some((note) => note.channel !== PERCUSSION_CHANNEL);
	const drums = channels.includes(PERCUSSION_CHANNEL);
	const automaticLabel = automatic.map(vanillaInstrumentLabel).join(' / ');
	return (
		<tr class={included ? undefined : 'excluded'}>
			<td class="midi-import-index">{index + 1}</td>
			<td class="midi-import-name" title={track.name || undefined}>
				{track.name || `${t('dialog.midi.track')} ${index + 1}`}
			</td>
			<td class="midi-import-channels">
				{channels.length === 0 ? '—' : channels.map((channel) => channel + 1).join(', ')}
				{drums ? (
					<span class="midi-import-drum" title={t('dialog.percussion')}>
						<Icon name="Drum" />
					</span>
				) : null}
			</td>
			<td class="midi-import-notes">{track.notes.length}</td>
			<td class="midi-import-timbre">
				<div class="midi-import-mapping">
					{melodic ? (
						<select
							class="midi-control midi-control-sm"
							aria-label={t('dialog.timbre')}
							value={String(choice)}
							onChange={(event) => onChoose(index, Number.parseInt(event.currentTarget.value, 10))}
						>
							<option value={String(AUTOMATIC)}>{t('dialog.automaticUseFittedTimbre')}</option>
							{INSTRUMENT_IDS.map((id) => (
								<option key={id} value={String(id)}>
									{vanillaInstrumentLabel(id)}
								</option>
							))}
						</select>
					) : null}
					{automaticLabel === '' || (melodic && choice !== AUTOMATIC) ? null : (
						<span class="midi-hint-text midi-import-auto">→ {automaticLabel}</span>
					)}
				</div>
			</td>
			<td class="midi-import-include">
				<input
					type="checkbox"
					checked={included}
					aria-label={`${t('dialog.import')} ${index + 1}`}
					onChange={(event) => onToggle(index, event.currentTarget.checked)}
				/>
			</td>
		</tr>
	);
}

/** Reads the command's payload, or `null` when the entry was opened by something else. */
function readPayload(payload: unknown): MidiImportPayload | null {
	const request = payload as Partial<MidiImportPayload> | null | undefined;
	if (!request || typeof request.import !== 'function' || typeof request.name !== 'string') return null;
	const file = request.file;
	if (!file || !Array.isArray(file.tracks) || typeof file.ticksPerQuarter !== 'number') return null;
	return request as MidiImportPayload;
}

/** The instruments one track becomes, so the row can show what automatic will pick. */
function automaticInstruments(file: MidiFile, trackIndex: number, smart: boolean): number[] {
	const { song } = importMidiFile(file, { tracks: [trackIndex], smartSubstitution: smart });
	const instruments: number[] = [];
	for (const note of flatNotes(song)) if (!instruments.includes(note.instrument)) instruments.push(note.instrument);
	return instruments;
}

function noteTotal(file: MidiFile): number {
	return file.tracks.reduce((total, track) => total + track.notes.length, 0);
}

/** Seconds the file lasts at its opening tempo: the same reading the importer gives the song. */
function fileDuration(file: MidiFile): number {
	let end = 0;
	for (const track of file.tracks) {
		for (const note of track.notes) end = Math.max(end, note.tick + note.duration);
	}
	const microseconds = file.tempos[0]?.microsecondsPerQuarter ?? DEFAULT_MICROSECONDS_PER_QUARTER;
	return (end / file.ticksPerQuarter) * (microseconds / MICROSECONDS_PER_SECOND);
}

function formatDuration(seconds: number): string {
	const total = Math.max(0, Math.round(seconds));
	return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
