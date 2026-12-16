/**
 * The rename-track dialog: one name field over the shared dialog frame.
 *
 * The canvas opens it with a track id and the current name; confirming writes one set-tracks
 * revision, and cancelling or closing changes nothing.
 */

import { useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import { renameTrack } from '@/app/commands/tracks';
import { Button, Dialog, FieldRow, TextField } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

interface RenamePayload {
	trackId: number;
	name: string;
}

function readPayload(payload: unknown): RenamePayload | null {
	const value = payload as Partial<RenamePayload> | null | undefined;
	if (!value || typeof value.trackId !== 'number' || typeof value.name !== 'string') return null;
	return { trackId: value.trackId, name: value.name };
}

export function RenameTrackDialog({ entry, onClose }: DialogViewProps) {
	const payload = readPayload(entry.payload);
	const [name, setName] = useState(payload?.name ?? '');
	if (!payload) return null;
	const submit = (): void => {
		const next = name.trim();
		if (next) renameTrack(payload.trackId, next);
		onClose();
	};

	return (
		<Dialog
			id="rename-track-popup"
			title={t('track.rename')}
			icon="TextCursor"
			width={340}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<>
					<Button onClick={onClose}>
						{t('common.cancel')}
					</Button>
					<Button variant="primary" disabled={name.trim() === ''} onClick={submit}>
						{t('common.confirm')}
					</Button>
				</>
			}
		>
			<FieldRow layout="stacked" label={t('track.namePrompt')} htmlFor="rename-track-name">
				<TextField
					id="rename-track-name"
					value={name}
					autoFocus
					ariaLabel={t('track.namePrompt')}
					onChange={setName}
				/>
			</FieldRow>
		</Dialog>
	);
}
