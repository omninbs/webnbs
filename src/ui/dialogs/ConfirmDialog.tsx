/**
 * Generic confirmation surface for any module that must ask before acting.
 *
 * The request carries its own title, sentence and confirm label, so a command can ask a question
 * the dialog host knows nothing about; the cancel path is always translated chrome. Confirming
 * closes the dialog first and then runs the request, keeping one dialog open at a time.
 *
 * The card is the legacy warning popup: the triangle header icon, one paragraph in the body and a
 * cancel / confirm pair in the footer. A payload that does not match the contract falls back to a
 * plain notice and runs nothing.
 */

import { t } from '@/app/i18n';
import { Button, Dialog } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

/** The `payload` shape of an `openDialog('confirm', payload)` request. */
export interface ConfirmDialogPayload {
	title: string;
	body: string;
	confirmLabel: string;
	onConfirm: () => void;
}

export function ConfirmDialog({ entry, onClose }: DialogViewProps) {
	const request = readRequest(entry.payload);
	return (
		<Dialog
			title={request.title}
			icon="fa-triangle-exclamation"
			width={360}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<>
					<Button variant="ghost" onClick={onClose}>
						{t('common.cancel')}
					</Button>
					<Button
						variant="primary"
						onClick={() => {
							onClose();
							request.onConfirm();
						}}
					>
						{request.confirmLabel}
					</Button>
				</>
			}
		>
			<p style="margin:0;font-size:13px;">{request.body}</p>
		</Dialog>
	);
}

function readRequest(payload: unknown): ConfirmDialogPayload {
	const request = (payload ?? {}) as Partial<ConfirmDialogPayload>;
	if (typeof request.title === 'string' && typeof request.body === 'string' && typeof request.onConfirm === 'function') {
		return {
			title: request.title,
			body: request.body,
			confirmLabel: typeof request.confirmLabel === 'string' ? request.confirmLabel : t('common.confirm'),
			onConfirm: request.onConfirm,
		};
	}
	return {
		title: t('dialog.notice'),
		body: t('dialog.invalid.body'),
		confirmLabel: t('common.confirm'),
		onConfirm: () => undefined,
	};
}
