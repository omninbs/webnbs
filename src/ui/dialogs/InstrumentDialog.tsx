/**
 * Custom instrument dialog: pick audio, name the slot, tune it, keep it or remove it.
 *
 * Registering happens in the session, not in the document: the slot's audio is decoded into the
 * audio engine and listed here, so a note of the open song on that slot sounds without carrying any
 * file of its own. A slot without audio is silent, which the list and the mixer both show.
 *
 * The surface mounts the shared `Dialog`, `Section` and `FieldRow` primitives over the standard
 * control metrics; the form holds only what is typed before registration, and a file that will not
 * decode leaves the slot's previous sample in place.
 */

import { useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import { addInstrument, customInstruments, removeInstrument } from '@/app/store/instruments';
import { toast } from '@/app/store/ui';
import { clampVolumeLevel, gainFromVolumeLevel, volumeLevelFromGain, type VolumeLevel } from '@/core/music/gain';
import { KEY_WINDOW } from '@/core/music/register';
import { CUSTOM_INSTRUMENT_BASE } from '@/core/nbs';
import { KEY_MAX, KEY_MIN } from '@/core/song/types';
import { pickFile } from '@/engine/io/files';
import { Button, Dialog, FieldRow, Icon, NumberField, Section, TextField } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

/** Highest slot the wire format can address; ids above it cannot be written back. */
const MAX_SLOT = 235;

/** Audio chosen but not registered yet: the form keeps the bytes until the button is pressed. */
interface PickedAudio {
	name: string;
	bytes: ArrayBuffer;
}

export function InstrumentDialog({ onClose }: DialogViewProps) {
	const registered = customInstruments.value;
	const [slot, setSlot] = useState(() => firstFreeSlot());
	const [name, setName] = useState('');
	const [baseKey, setBaseKey] = useState<number>(KEY_WINDOW.low);
	const [volumeLevel, setVolumeLevel] = useState<VolumeLevel>(() => clampVolumeLevel(1));
	const [picked, setPicked] = useState<PickedAudio | null>(null);
	const [busy, setBusy] = useState(false);

	async function chooseFile(): Promise<void> {
		const file = await pickFile('audio/*');
		if (!file) return;
		setPicked({ name: file.name, bytes: file.bytes.slice().buffer });
		if (name.trim() === '') setName(file.name.replace(/\.[^.]+$/, ''));
	}

	async function register(): Promise<void> {
		if (!picked || busy) return;
		const label = name.trim() || picked.name;
		setBusy(true);
		const settled = await addInstrument(
			{
				id: CUSTOM_INSTRUMENT_BASE + slot,
				name: label,
				sound: picked.name,
				key: baseKey,
				pressKey: false,
				gain: gainFromVolumeLevel(volumeLevel),
			},
			picked.bytes,
		);
		setBusy(false);
		if (!settled) {
			toast(t('toast.instrumentFailed', { name: picked.name }), 'error');
			return;
		}
		toast(t('toast.instrumentAdded', { name: label }), 'success');
		setPicked(null);
		setName('');
		setSlot(firstFreeSlot());
	}

	return (
		<Dialog
			title={t('dialog.customInstrument')}
			icon="Guitar"
			width={600}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<>
					<Button onClick={onClose}>
						{t('common.close')}
					</Button>
					<Button variant="primary" disabled={!picked || busy} onClick={() => void register()}>
						{t('dialog.instrument.register')}
					</Button>
				</>
			}
		>
			<div class="dlg-form">
				<p class="p-row-hint">{t('dialog.instrument.importHint')}</p>

				<Section>
					<FieldRow label={t('common.file')}>
						<Button onClick={() => void chooseFile()}>
							{t('dialog.instrument.chooseAudio')}
						</Button>
						<span class="p-row-value">{picked?.name ?? t('dialog.instrument.noFile')}</span>
					</FieldRow>
					<FieldRow label={t('dialog.name')} htmlFor="instrument-name">
						<TextField
							id="instrument-name"
							value={name}
							placeholder={t('dialog.instrumentName')}
							ariaLabel={t('dialog.name')}
							onChange={setName}
						/>
					</FieldRow>
					<FieldRow
						label={t('dialog.instrument.slot')}
						htmlFor="instrument-slot"
						suffix={`#${CUSTOM_INSTRUMENT_BASE + slot}`}
					>
						<NumberField
							id="instrument-slot"
							value={slot}
							min={0}
							max={MAX_SLOT}
							step={1}
							ariaLabel={t('dialog.instrument.slot')}
							onChange={setSlot}
						/>
					</FieldRow>
					<FieldRow
						label={t('dialog.instrument.basePitch')}
						htmlFor="instrument-base-key"
					>
						<NumberField
							id="instrument-base-key"
							value={baseKey}
							min={KEY_MIN}
							max={KEY_MAX}
							step={1}
							ariaLabel={t('dialog.instrument.basePitch')}
							onChange={setBaseKey}
						/>
					</FieldRow>
					<FieldRow label={t('dialog.instrument.volume')} htmlFor="instrument-gain">
						<NumberField
							id="instrument-gain"
							variant="slider"
							min={0}
							max={100}
							step={1}
							suffix="%"
							value={Math.round(volumeLevel * 100)}
							ariaLabel={t('dialog.instrument.volume')}
							onChange={(volumePercent) => setVolumeLevel(clampVolumeLevel(volumePercent / 100))}
						/>
					</FieldRow>
				</Section>

				<Section title={t('dialog.instrument.registered')}>
					{registered.length === 0 ? (
						<p class="p-row-hint">{t('dialog.instrument.empty')}</p>
					) : (
						registered.map((entry) => (
							<FieldRow
								class="instrument-entry"
								key={entry.id}
								label={
									<>
										{entry.name || t('dialog.timbre')}
										<span class="p-row-hint">
											{`#${entry.id} | ${t('hint.keyUnit')} ${entry.key} | ${Math.round(volumeLevelFromGain(entry.gain) * 100)}%`}
										</span>
									</>
								}
								controlClass="instrument-entry-actions"
							>
								{entry.decoded ? null : (
									<span
										role="img"
										class="settings-warning-icon"
										aria-label={t('dialog.instrument.decoding')}
									>
										<Icon name="TriangleAlert" size={11} />
									</span>
								)}
								<Button size="sm" variant="ghost" onClick={() => removeInstrument(entry.id)}>
									{t('dialog.instrument.remove')}
								</Button>
							</FieldRow>
						))
					)}
				</Section>
			</div>
		</Dialog>
	);
}

/** Lowest slot that holds no audio yet, so a new registration does not overwrite a working one. */
function firstFreeSlot(): number {
	const taken = new Set(customInstruments.value.map((entry) => entry.id - CUSTOM_INSTRUMENT_BASE));
	let slot = 0;
	while (taken.has(slot) && slot <= MAX_SLOT) slot++;
	return Math.min(slot, MAX_SLOT);
}
