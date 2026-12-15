/**
 * Custom instrument dialog: pick audio, name the slot, tune it, keep it or remove it.
 *
 * Registering happens in the session, not in the document: the slot's audio is decoded into the
 * audio engine and listed here, so a note of the open song on that slot sounds without carrying any
 * file of its own. A slot without audio is silent, which the list and the mixer both show.
 *
 * The surface mounts the shared `Dialog` primitive and lays its rows on the settings ladder:
 * labelled `.settings-row`s over the shared control metrics and a registered-instrument group
 * below them. The form holds only what is typed before a registration, and a file that will not
 * decode leaves the slot's previous sample in place.
 */

import { useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import { addInstrument, customInstruments, removeInstrument } from '@/app/store/instruments';
import { toast } from '@/app/store/ui';
import { KEY_WINDOW } from '@/core/music/register';
import { CUSTOM_INSTRUMENT_BASE } from '@/core/nbs';
import { KEY_MAX, KEY_MIN } from '@/core/song/types';
import { pickFile } from '@/engine/io/files';
import { Button, Dialog, Icon } from '@/ui/primitives';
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
	const [gain, setGain] = useState(1);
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
				gain,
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
					<Button variant="ghost" onClick={onClose}>
						{t('common.close')}
					</Button>
					<Button variant="primary" disabled={!picked || busy} onClick={() => void register()}>
						{t('dialog.instrument.register')}
					</Button>
				</>
			}
		>
			<p class="settings-hint settings-hint-block">{t('dialog.instrument.importHint')}</p>

			<div class="settings-group">
				<div class="settings-row">
					<span class="settings-label">{t('common.file')}</span>
					<span class="settings-control settings-control-wide">
						<button class="settings-mini-btn" type="button" onClick={() => void chooseFile()}>
							{t('dialog.instrument.chooseAudio')}
						</button>
						<span class="settings-file-name">
							{picked?.name ?? t('dialog.instrument.noFile')}
						</span>
					</span>
				</div>
				<div class="settings-row">
					<label class="settings-label" for="instrument-name">
						{t('dialog.name')}
					</label>
					<span class="settings-control settings-control-wide">
						<input
							id="instrument-name"
							type="text"
							value={name}
							placeholder={t('dialog.instrumentName')}
							onInput={(event) => setName(event.currentTarget.value)}
						/>
					</span>
				</div>
				<div class="settings-row">
					<label class="settings-label" for="instrument-slot">
						{t('dialog.instrument.slot')}
					</label>
					<span class="settings-control">
						<input
							id="instrument-slot"
							type="number"
							min="0"
							max={String(MAX_SLOT)}
							step="1"
							value={String(slot)}
							onInput={(event) => {
								const parsed = Number.parseInt(event.currentTarget.value, 10);
								setSlot(Number.isFinite(parsed) ? Math.min(MAX_SLOT, Math.max(0, parsed)) : 0);
							}}
						/>
					</span>
					<span class="settings-value">#{CUSTOM_INSTRUMENT_BASE + slot}</span>
				</div>
				<div class="settings-row">
					<label class="settings-label" for="instrument-base-key">
						{t('dialog.instrument.basePitch')}
					</label>
					<span class="settings-control">
						<input
							id="instrument-base-key"
							type="number"
							min={String(KEY_MIN)}
							max={String(KEY_MAX)}
							step="1"
							value={String(baseKey)}
							onInput={(event) => {
								const parsed = Number.parseInt(event.currentTarget.value, 10);
								setBaseKey(
									Number.isFinite(parsed) ? Math.min(KEY_MAX, Math.max(KEY_MIN, parsed)) : KEY_WINDOW.low,
								);
							}}
						/>
					</span>
				</div>
				<div class="settings-row">
					<label class="settings-label" for="instrument-gain">
						{t('dialog.instrument.gain')}
					</label>
					<span class="settings-control settings-control-wide">
						<input
							id="instrument-gain"
							type="range"
							min="0"
							max="1"
							step="0.01"
							value={String(gain)}
							onInput={(event) => setGain(Number.parseFloat(event.currentTarget.value))}
						/>
					</span>
					<span class="settings-value">{Math.round(gain * 100)}%</span>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('dialog.instrument.registered')}</div>
				{registered.length === 0 ? (
					<p class="settings-hint settings-hint-block">{t('dialog.instrument.empty')}</p>
				) : (
					registered.map((entry) => (
						<div class="settings-row settings-inline-row" key={entry.id}>
							<span class="settings-label">
								{entry.name || t('dialog.timbre')}
								<span class="settings-hint">
									{`#${entry.id} · key ${entry.key} · ${Math.round(entry.gain * 100)}%`}
								</span>
							</span>
							<span class="settings-control">
								{entry.decoded ? null : (
									<span
										role="img"
										aria-label={t('dialog.instrument.decoding')}
										style="color:var(--accent-orange)"
									>
										<Icon name="TriangleAlert" size={11} />
									</span>
								)}
								<Button size="sm" variant="ghost" onClick={() => removeInstrument(entry.id)}>
									{t('dialog.instrument.remove')}
								</Button>
							</span>
						</div>
					))
				)}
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
