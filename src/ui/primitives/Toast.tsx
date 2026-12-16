/**
 * Toast row and the fixed host that stacks the caller's toast list.
 *
 * The host does not own the list: it renders what the caller hands it, bottom-up, so toasts are
 * added or removed only by the owner of that list. Tone is carried by one small status dot rather
 * than a coloured strip, keeping the row the same size and weight as the chrome. Dismiss label and
 * toast shape are plain data, so the primitive has no dependency on an app store or i18n.
 */

import { IconButton } from './Button';
import type { HtmlAttrs } from './types';
import { cx } from './util';

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
	id: number | string;
	text: string;
	tone?: ToastTone;
}

export interface ToastRowProps {
	toast: ToastItem;
	/** Accessible name for the dismiss button. */
	dismissLabel: string;
	onDismiss?: (id: ToastItem['id']) => void;
	class?: string;
	attrs?: HtmlAttrs;
}

export interface ToastHostProps {
	toasts: readonly ToastItem[];
	dismissLabel: string;
	onDismiss?: (id: ToastItem['id']) => void;
	class?: string;
}

export function ToastRow({ toast, dismissLabel, onDismiss, class: extra, attrs }: ToastRowProps) {
	return (
		<div
			{...attrs}
			class={cx('p-toast', `p-toast--${toast.tone ?? 'info'}`, extra)}
			role="status"
		>
			<span class="p-toast-dot" aria-hidden="true" />
			<span class="p-toast-text">{toast.text}</span>
			{onDismiss ? (
				<IconButton
					icon="X"
					title={dismissLabel}
					size="sm"
					variant="ghost"
					onClick={() => onDismiss(toast.id)}
				/>
			) : null}
		</div>
	);
}

export function ToastHost({ toasts, dismissLabel, onDismiss, class: extra }: ToastHostProps) {
	return (
		<div class={cx('p-toast-host', extra)} aria-live="polite">
			{toasts.map((toast) => (
				<ToastRow
					key={toast.id}
					toast={toast}
					dismissLabel={dismissLabel}
					onDismiss={onDismiss}
				/>
			))}
		</div>
	);
}
