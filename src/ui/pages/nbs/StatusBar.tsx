/**
 * The NBS footer: transport controls and the time/note readouts on the left, the armed placement
 * instrument and pitch on the right, then the active instrument readout.
 *
 * Every press is a command id and every readout is a store projection; the bar keeps no state.
 */

import { runCommand } from '@/app/commands';
import { audition } from '@/app/playback';
import { pitchLabelFor } from '@/app/pitch-label';
import { t } from '@/app/i18n';
import { song } from '@/app/store/document';
import { showHint } from '@/app/store/hint';
import { customInstruments } from '@/app/store/instruments';
import { currentInstrument, currentKey, setCurrentInstrument, setCurrentKey } from '@/app/store/selection';
import { playing, position } from '@/app/store/transport';
import { GAIN_UNITY } from '@/core/music/gain';
import { PAN_FRONT } from '@/core/music/pan';
import { instrumentColor } from '@/core/song/palette';
import { contentLength, flatNotes } from '@/core/song/song';
import { KEY_MAX, KEY_MIN, VANILLA_INSTRUMENT_COUNT, type Song } from '@/core/song/types';
import { instrumentIconUrl, vanillaInstrumentLabel } from '@/app/i18n/instruments';
import { IconButton, Select, type SelectOption } from '@/ui/primitives';

function formatTick(tick: number): string {
	const text = tick.toFixed(2);
	return Number(text) === 0 ? '0.00' : text;
}

function instrumentName(source: Song, registered: readonly { id: number; name: string }[], id: number): string {
	const custom = registered.find((entry) => entry.id === id);
	if (custom?.name.trim()) return custom.name;
	const declared = source.instruments.find((entry) => entry.id === id);
	if (declared?.name.trim()) return declared.name;
	if (id < VANILLA_INSTRUMENT_COUNT) return vanillaInstrumentLabel(id);
	return `${t('dialog.timbre')} #${id}`;
}

function instrumentOptions(source: Song, registered: readonly { id: number; name: string }[]): SelectOption[] {
	const ids = new Set<number>();
	for (let id = 0; id < VANILLA_INSTRUMENT_COUNT; id += 1) ids.add(id);
	for (const entry of source.instruments) ids.add(entry.id);
	for (const entry of registered) ids.add(entry.id);
	return [...ids]
		.sort((left, right) => left - right)
		.map((id) => ({ value: String(id), label: instrumentName(source, registered, id) }));
}

function pitchOptions(source: Song, instrument: number): SelectOption[] {
	const options: SelectOption[] = [];
	for (let key = KEY_MIN; key <= KEY_MAX; key += 1) {
		const label = pitchLabelFor(source, instrument, key);
		options.push({ value: String(key), label: `${label} (${key})` });
	}
	return options;
}

export function StatusBar() {
	const document = song.value;
	const instrument = currentInstrument.value;
	const key = currentKey.value;
	const registered = customInstruments.value;
	const instruments = instrumentOptions(document, registered);
	const pitches = pitchOptions(document, instrument);
	const name = instrumentName(document, registered, instrument);
	const pitchName = pitchLabelFor(document, instrument, key);

	function changeInstrument(value: string): void {
		const next = Number(value);
		if (!Number.isFinite(next)) return;
		setCurrentInstrument(next);
		const label = instrumentName(song.value, customInstruments.value, currentInstrument.value);
		showHint(
			{ key: 'placement.instrument', icon: 'Guitar', label: t('nbs.selectInstrument'), value: label, tone: 'normal' },
			'pointer',
		);
		audition({ instrument: currentInstrument.value, key: currentKey.value, gain: GAIN_UNITY, pan: PAN_FRONT, detune: 0 });
	}

	function changePitch(value: string): void {
		const next = Number(value);
		if (!Number.isFinite(next)) return;
		setCurrentKey(next);
		const label = pitchLabelFor(song.value, currentInstrument.value, currentKey.value);
		showHint({ key: 'placement.pitch', icon: 'Piano', label: t('dialog.pitch'), value: label, tone: 'normal' }, 'pointer');
		audition({ instrument: currentInstrument.value, key: currentKey.value, gain: GAIN_UNITY, pan: PAN_FRONT, detune: 0 });
	}

	return (
		<div class="status-bar" id="status-bar">
			<div class="status-controls">
				<IconButton
					id="btn-play"
					class="status-play"
					variant="ghost"
					title={t('nbs.playPauseSpace')}
					pressed={playing.value}
					icon={playing.value ? 'Pause' : 'Play'}
					iconSolid
					onClick={() => runCommand('transport.toggle')}
				/>
				<IconButton
					id="btn-stop"
					class="status-stop"
					variant="ghost"
					title={t('nbs.stopEsc')}
					icon="Square"
					iconSolid
					onClick={() => runCommand('transport.stop')}
				/>
				<span class="status-time" id="progress-time">
					{`${formatTick(position.value)} / ${contentLength(document)} ${t('hint.tickUnit')}`}
				</span>
				<span class="status-note-count" id="note-count">
					{`${t('unit.note')}: ${flatNotes(document).length}`}
				</span>
			</div>

			<div class="status-right">
				<div class="status-instrument-picker">
					<span
						id="inst-color-dot"
						class="status-inst-dot"
						style={`background:${instrumentColor(instrument)}`}
						title={name}
					>
						<img src={instrumentIconUrl(instrument)} alt="" aria-hidden="true" />
					</span>
					<Select
						id="btn-instrument-selector"
						class="status-instrument-select"
						size="sm"
						ariaLabel={t('nbs.selectInstrument')}
						title={t('nbs.selectInstrument')}
						value={String(instrument)}
						options={instruments}
						onChange={changeInstrument}
					/>
				</div>
				<Select
					id="btn-pitch-selector"
					class="status-pitch-select"
					size="sm"
					ariaLabel={t('dialog.pitch')}
					title={`${t('dialog.pitch')}: ${pitchName}`}
					value={String(key)}
					options={pitches}
					onChange={changePitch}
				/>
			</div>
		</div>
	);
}
