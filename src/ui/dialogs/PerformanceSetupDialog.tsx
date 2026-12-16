/**
 * Performance setup: the shared dialog for a recording pass.
 *
 * The surface mounts the shared `Dialog` and `FieldRow` primitives: the metronome and its time
 * signature, the passing tempo, the note snap, sustain recording, the armed track read-out the
 * canvas feeds, and the external MIDI switch. Values live in `app/performance.ts`, so reopening
 * the dialog shows what the last visit chose and only Start Performance begins a pass.
 */

import { useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import {
	armedTracks,
	performanceSettings,
	startPerformance,
	TIME_SIGNATURES,
	updatePerformanceSettings,
} from '@/app/performance';
import { song } from '@/app/store/document';
import { TICKS_PER_BEAT } from '@/core/music';
import { TEMPO_MAX, TEMPO_MIN } from '@/core/song/types';
import { Button, Checkbox, Dialog, FieldRow, Icon, NumberField, Select } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

const SNAP_DIVISIONS = [2, 4, 8, 16, 32] as const;

export function PerformanceSetupDialog({ onClose }: DialogViewProps) {
	const settings = performanceSettings.value;
	const armed = armedTracks.value;
	const tracks = song.value.tracks;
	const [missingTrack, setMissingTrack] = useState(false);

	const tempoValue = settings.tempo > 0 ? settings.tempo : song.value.tempo;
	const trackNames = armed.map((id) => tracks.find((track) => track.id === id)?.name || `${t('dialog.midi.track')} ${id}`);
	const snapStep = Math.max(1, Math.round((TICKS_PER_BEAT * 4) / settings.snapDivision));
	// The stored `0` means "follow the song"; the select displays it as its 4/4 default.
	const beatChoice = (TIME_SIGNATURES as readonly number[]).includes(settings.timeSignature)
		? settings.timeSignature
		: 4;

	function changeTempo(next: number): void {
		updatePerformanceSettings({ tempo: next });
	}

	function start(): void {
		if (armed.length === 0) {
			setMissingTrack(true);
			return;
		}
		startPerformance({
			tracks: armed,
			metronome: settings.metronome,
			timeSignature: settings.timeSignature,
			tempo: tempoValue,
			snapEnabled: settings.snapEnabled,
			snapDivision: settings.snapDivision,
			sustainRecord: settings.sustainRecord,
			midiDevice: settings.midiDevice,
		});
		onClose();
	}

	return (
		<Dialog
			title={t('cmd.performanceModeSettings')}
			icon="Music"
			width={480}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<>
					<Button onClick={onClose}>
						{t('common.cancel')}
					</Button>
					<Button variant="primary" onClick={start}>
						{t('dialog.startPerformance')}
					</Button>
				</>
			}
		>
			<div class="dlg-form">
				<FieldRow
					class="perf-row"
					label={t('dialog.metronome')}
					controlClass="perf-row-control"
				>
					<Select
						id="perf-beat"
						size="sm"
						ariaLabel={t('dialog.metronome')}
						value={String(beatChoice)}
						options={TIME_SIGNATURES.map((beats) => ({ value: String(beats), label: `${beats}/4` }))}
						onChange={(value) => updatePerformanceSettings({ timeSignature: Number.parseInt(value, 10) })}
					/>
					<Checkbox
						id="perf-metronome-enabled"
						label={t('dialog.enable')}
						checked={settings.metronome}
						onChange={(metronome) => updatePerformanceSettings({ metronome })}
					/>
				</FieldRow>

				<FieldRow
					label={t('dialog.tempo')}
					htmlFor="perf-tempo"
					controlClass="p-row-control--narrow"
				>
					<NumberField
						id="perf-tempo"
						value={tempoValue}
						min={TEMPO_MIN}
						max={TEMPO_MAX}
						step={0.01}
						suffix={t('unit.ticksPerSecond')}
						ariaLabel={t('dialog.tempo')}
						onChange={changeTempo}
					/>
				</FieldRow>

				<div class="p-row p-row--stacked perf-card">
					<div class="perf-card-row">
						<Checkbox
							id="perf-snap-enabled"
							label={t('cmd.noteSnap')}
							checked={settings.snapEnabled}
							onChange={(snapEnabled) => updatePerformanceSettings({ snapEnabled })}
						/>
						<Select
							id="perf-snap-beat"
							size="sm"
							class="perf-snap-select"
							ariaLabel={t('cmd.noteSnap')}
							value={String(settings.snapDivision)}
							options={SNAP_DIVISIONS.map((division) => ({ value: String(division), label: `1/${division}` }))}
							onChange={(value) =>
								updatePerformanceSettings({ snapDivision: Number.parseInt(value, 10) })
							}
						/>
					</div>
					<span id="perf-snap-info" class="p-row-hint perf-card-hint">
						{settings.snapEnabled
							? t('perf.snapInfo', { division: settings.snapDivision, ticks: snapStep })
							: t('perf.snapOff')}
					</span>
				</div>

				<div class="p-row p-row--stacked perf-card">
					<Checkbox
						id="perf-sustain-record"
						label={t('dialog.sustainRecording')}
						checked={settings.sustainRecord}
						onChange={(sustainRecord) => updatePerformanceSettings({ sustainRecord })}
					/>
					<span class="p-row-hint perf-card-hint">{t('perf.sustainHint')}</span>
				</div>

				<div class="p-row p-row--stacked perf-card" id="perf-track-info">
					<div class="perf-card-title">
						<Icon name="Layers" />
						<span
							id="perf-track-name"
							class={trackNames.length === 0 ? 'is-warning' : undefined}
						>
							{trackNames.length > 0
								? t('perf.recordingTo', { tracks: trackNames.join(', ') })
								: missingTrack
									? t('perf.noTrackWarning')
									: t('perf.noTrack')}
						</span>
					</div>
					<span class="p-row-hint perf-card-hint">{t('perf.trackHint')}</span>
				</div>

				<div class="p-row p-row--stacked perf-card">
					<Checkbox
						id="perf-midi-device"
						label={t('dialog.externalMidiInput')}
						checked={settings.midiDevice}
						onChange={(midiDevice) => updatePerformanceSettings({ midiDevice })}
					/>
					<span id="perf-midi-device-status" class="p-row-hint perf-card-hint">
						{t('dialog.notConnected')}
					</span>
					<span class="p-row-hint perf-card-hint">{t('perf.midiHint')}</span>
				</div>
			</div>
		</Dialog>
	);
}
