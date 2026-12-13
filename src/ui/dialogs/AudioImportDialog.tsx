/**
 * Audio import surface: name the lane, trim its gain, choose mute and confirm the placement.
 *
 * The command has already decoded the file into the session's buffer table, so this dialog is a
 * projection of that one pending import: the file name and length, a lane name defaulted from the
 * file's stem, one gain slider and one mute switch.
 *
 * The card is the legacy popup and the controls sit in the same `.settings-row` ladder as the
 * settings dialog, so they fall under the ported control metrics. Confirming creates the lane and
 * places its first clip at the playhead in one document revision; closing keeps neither.
 */

import { useState } from 'preact/hooks';
import type { AudioImportRequest } from '@/app/commands/audio';
import { t } from '@/app/i18n';
import { addAudioClipFromImport, audioBuffers } from '@/app/store/audio';
import { position } from '@/app/store/transport';
import { toast } from '@/app/store/ui';
import { AUDIO_DEFAULT_GAIN, MAX_AUDIO_GAIN } from '@/core/audio/clip';
import { Button, Dialog } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

/** The gain step the slider commits, fine enough for a trim and coarse enough to hit. */
const GAIN_STEP = 0.05;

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
			icon="fa-file-import"
			width={420}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<Button variant="primary" onClick={onClose}>
					{t('common.close')}
				</Button>
			}
		>
			<p style="margin:0;font-size:13px;">{t('cmd.audioImportFailed')}</p>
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
	const [gain, setGain] = useState(AUDIO_DEFAULT_GAIN);
	const [muted, setMuted] = useState(false);
	const entry = audioBuffers.value[request.bufferId];
	const duration = entry?.duration ?? request.duration;
	const canPlace = entry !== undefined && laneName.trim() !== '';

	function confirm(): void {
		if (!canPlace) return;
		const clip = addAudioClipFromImport(request.bufferId, {
			laneName: laneName.trim(),
			gain,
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
			icon="fa-file-import"
			width={420}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<>
					<Button variant="ghost" onClick={onClose}>
						{t('common.cancel')}
					</Button>
					<Button variant="primary" disabled={!canPlace} onClick={confirm}>
						{t('dialog.import')}
					</Button>
				</>
			}
		>
			<div class="settings-group">
				<div class="settings-group-title">{t('store.audio')}</div>
				<div class="settings-row">
					<span class="settings-label">{t('common.file')}</span>
					<span class="settings-control settings-control-wide settings-file-name" title={request.fileName}>
						{request.fileName}
					</span>
				</div>
				<div class="settings-row">
					<span class="settings-label">{t('dialog.length')}</span>
					<span class="settings-control settings-value">{formatDuration(duration)}</span>
				</div>
			</div>

			<div class="settings-group">
				<div class="settings-group-title">{t('dialog.audio.place')}</div>
				<div class="settings-row">
					<label class="settings-label" for="audio-lane-name">
						{t('dialog.audioLane')}
					</label>
					<span class="settings-control settings-control-wide">
						<input
							id="audio-lane-name"
							type="text"
							value={laneName}
							placeholder={t('store.audio')}
							onInput={(event) => setLaneName(event.currentTarget.value)}
						/>
					</span>
				</div>
				<div class="settings-row">
					<label class="settings-label" for="audio-gain">
						{t('dialog.audioGain')}
					</label>
					<span class="settings-control settings-control-wide">
						<input
							id="audio-gain"
							type="range"
							min="0"
							max={String(MAX_AUDIO_GAIN)}
							step={String(GAIN_STEP)}
							value={String(gain)}
							onInput={(event) => setGain(Number.parseFloat(event.currentTarget.value))}
						/>
					</span>
					<span class="settings-value">{`${Math.round(gain * 100)}%`}</span>
				</div>
				<div class="settings-row settings-inline-row">
					<label class="settings-label" for="audio-mute">
						{t('cmd.mute')}
					</label>
					<span class="settings-control">
						<input
							id="audio-mute"
							type="checkbox"
							checked={muted}
							onChange={(event) => setMuted(event.currentTarget.checked)}
						/>
					</span>
				</div>
			</div>

			{entry === undefined ? (
				<p class="settings-hint settings-hint-block">{t('dialog.audio.missingData')}</p>
			) : (
				<p class="settings-hint settings-hint-block">{t('dialog.audio.placeHint')}</p>
			)}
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
