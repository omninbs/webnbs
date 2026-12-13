/**
 * Toast row and the fixed host that stacks the application's toast list.
 *
 * The host does not own the list: it renders whatever the store hands it, newest last, bottom-up,
 * so a toast can only be added or removed through the command that owns it.
 *
 * Tone is carried by one small dot instead of a coloured strip, keeping the row the same size and
 * weight as the rest of the chrome.
 */

import { X } from 'lucide-preact';
import { t } from '@/app/i18n';
import type { Toast } from '@/app/store/ui';
import { IconButton } from './Button';
import { cx } from './util';

export interface ToastRowProps {
	toast: Toast;
	onDismiss?: (id: number) => void;
	/** Accessible name for the dismiss button. */
	dismissLabel?: string;
}

export interface ToastHostProps {
	toasts: readonly Toast[];
	onDismiss?: (id: number) => void;
	dismissLabel?: string;
}

export function ToastRow({ toast, onDismiss, dismissLabel = t('toast.dismiss') }: ToastRowProps) {
	return (
		<div class={cx('p-toast', `p-toast--${toast.tone}`)} role="status">
			<span class="p-toast-dot" />
			<span class="p-toast-text">{toast.text}</span>
			{onDismiss ? (
				<IconButton
					icon={<X size={12} />}
					title={dismissLabel}
					size="sm"
					variant="ghost"
					onClick={() => onDismiss(toast.id)}
				/>
			) : null}
		</div>
	);
}

export function ToastHost({ toasts, onDismiss, dismissLabel }: ToastHostProps) {
	return (
		<div class="p-toast-host" aria-live="polite">
			{toasts.map((toast) => (
				<ToastRow key={toast.id} toast={toast} onDismiss={onDismiss} dismissLabel={dismissLabel} />
			))}
		</div>
	);
}
