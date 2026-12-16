/**
 * Audio import surface: name the lane, set its note-volume level, choose mute and confirm the placement.
 *
 * The command has already decoded the file into the session's buffer table, so this dialog is a
 * projection of that one pending import: the file name and length, a lane name defaulted from the
 * file's stem, one sensory volume slider (stored as linear clip gain) and one mute switch.
 *
 * The surface mounts the shared `Dialog`, `Section` and `FieldRow` primitives, so every field
 * follows one control geometry. Confirming creates the lane and places its first clip at the
 * playhead in one document revision; closing keeps neither.
 */

import { useState } from 'preact/hooks';
import type { AudioImportRequest } from '@/app/commands/audio';
import { t } from '@/app/i18n';
import { addAudioClipFromImport, audioBuffers } from '@/app/store/audio';
import { position } from '@/app/store/transport';
import { toast } from '@/app/store/ui';
import { gainFromVolumeLevel } from '@/core/music/gain';
import { Button, Checkbox, Dialog, FieldRow, NumberField, Section, TextField } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';


export function AudioImportDialog({ entry, onClose }: DialogViewProps) {
	const request = readRequest(entry.payload);
	if (!request) return <UnreadableImport onClose={onClose} />;
	return <AudioImportSurface request={request} onClose={onClose} />;
}

/** A payload that does not match the command's contract closes as a plain notice. */
function UnreadableImport({ onClose }: { onClose: () => void }) {
	return (
		<Dialog
			title={t('cmd.audioImport')}
			icon="FileInput"
			width={420}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<Button variant="primary" onClick={onClose}>
					{t('common.close')}
				</Button>
			}
		>
			<p class="dlg-text">{t('cmd.audioImportFailed')}</p>
		</Dialog>
	);
}

function AudioImportSurface({
	request,
	onClose,
}: {
	request: AudioImportRequest;
	onClose: () => void;
}) {
	const [laneName, setLaneName] = useState(() => laneNameFromFile(request.fileName));
	const [volumePercent, setVolumePercent] = useState(100);
	const [muted, setMuted] = useState(false);
	const entry = audioBuffers.value[request.bufferId];
	const duration = entry?.duration ?? request.duration;
	const canPlace = entry !== undefined && laneName.trim() !== '';

	function confirm(): void {
		if (!canPlace) return;
		const clip = addAudioClipFromImport(request.bufferId, {
			laneName: laneName.trim(),
			gain: gainFromVolumeLevel(volumePercent / 100),
			muted,
			tick: position.value,
		});
		if (!clip) {
			toast(t('cmd.audioImportFailed'), 'error');
			return;
		}
		toast(t('dialog.audioImported'), 'success');
		onClose();
	}

	return (
		<Dialog
			title={t('cmd.audioImport')}
			icon="FileInput"
			width={420}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<>
					<Button onClick={onClose}>
						{t('common.cancel')}
					</Button>
					<Button variant="primary" disabled={!canPlace} onClick={confirm}>
						{t('dialog.import')}
					</Button>
				</>
			}
		>
			<div class="dlg-form">
				<Section title={t('store.audio')}>
					<FieldRow label={t('common.file')}>
						<span class="p-row-value" title={request.fileName}>
							{request.fileName}
						</span>
					</FieldRow>
					<FieldRow label={t('dialog.length')}>
						<span class="p-row-value p-row-value--mono">{formatDuration(duration)}</span>
					</FieldRow>
				</Section>

				<Section title={t('dialog.audio.place')}>
					<FieldRow label={t('dialog.audioLane')} htmlFor="audio-lane-name">
						<TextField
							id="audio-lane-name"
							value={laneName}
							placeholder={t('store.audio')}
							ariaLabel={t('dialog.audioLane')}
							onChange={setLaneName}
						/>
					</FieldRow>
					<FieldRow label={t('dialog.audioVolume')} htmlFor="audio-gain">
						<NumberField
							id="audio-gain"
							variant="slider"
							min={0}
							max={100}
							step={1}
							suffix="%"
							value={volumePercent}
							ariaLabel={t('dialog.audioVolume')}
							onChange={setVolumePercent}
						/>
					</FieldRow>
					<FieldRow
						label={t('cmd.mute')}
						htmlFor="audio-mute"
						controlClass="p-row-control--narrow"
					>
						<Checkbox
							id="audio-mute"
							checked={muted}
							ariaLabel={t('cmd.mute')}
							onChange={setMuted}
						/>
					</FieldRow>
				</Section>

				<p class="p-row-hint">
					{entry === undefined ? t('dialog.audio.missingData') : t('dialog.audio.placeHint')}
				</p>
			</div>
		</Dialog>
	);
}

/** The lane name a file proposes: its stem, or the translated word when the stem is empty. */
function laneNameFromFile(fileName: string): string {
	const stem = fileName.replace(/\.[^.\\/]+$/, '').trim();
	return stem || t('store.audio');
}

/** Length readout: whole minutes and one decimal of a second, e.g. `1:03.4`. */
function formatDuration(seconds: number): string {
	const total = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
	const minutes = Math.floor(total / 60);
	const rest = total - minutes * 60;
	return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`;
}

/** Reads the command's payload, or `null` when the entry was opened by something else. */
function readRequest(payload: unknown): AudioImportRequest | null {
	const request = payload as Partial<AudioImportRequest> | null | undefined;
	if (!request || typeof request.bufferId !== 'string' || request.bufferId === '') return null;
	return {
		bufferId: request.bufferId,
		fileName: typeof request.fileName === 'string' ? request.fileName : t('store.audio'),
		duration:
			typeof request.duration === 'number' && Number.isFinite(request.duration)
				? Math.max(0, request.duration)
				: 0,
	};
}
