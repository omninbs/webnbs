/**
 * Modal frame drawn as the previous editor's popup: a full-screen scrim holding one
 * `.popup-content.settings-dialog` card with a header, a scrolling body and an action row.
 *
 * The markup and the class names are the ported legacy ones, so every dialog keeps the exact
 * header, close button, body rhythm and footer the stylesheets already draw; a dialog only supplies
 * its body and its footer buttons. The optional `icon` is the FontAwesome glyph the legacy header
 * carried, and `width` widens a surface that needs more columns than the default settings card.
 *
 * The dialog renders only while the caller mounts it: there is no `open` flag, so no hidden modal
 * lingers in the tree. Escape closes the topmost open dialog, Enter submits its primary action, Tab
 * cycles inside it, and a press on the backdrop closes it. Focus returns to whatever was focused
 * before the dialog opened, which keeps keyboard editing uninterrupted after a modal task.
 */

import { useEffect, useId, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { t } from '@/app/i18n';
import { cx } from './util';

const FOCUSABLE =
	'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const openDialogs: HTMLElement[] = [];

export interface DialogProps {
	title: string;
	onClose: () => void;
	/** Accessible name for the close button. */
	closeLabel?: string;
	children?: ComponentChildren;
	/** Right-aligned action row; omitted when absent. */
	footer?: ComponentChildren;
	/** Extra class on the popup card, for a surface with its own deltas. */
	class?: string;
	/** Extra class on `.settings-body`, e.g. the legacy `about-body` padding. */
	bodyClass?: string;
	/** FontAwesome glyph shown before the title, e.g. `fa-music`; always rendered solid. */
	icon?: string;
	/** Card width: a pixel count or any CSS length. Defaults to the legacy `.settings-dialog`. */
	width?: number | string;
}

export function Dialog({
	title,
	onClose,
	closeLabel = t('common.close'),
	children,
	footer,
	class: extra,
	bodyClass,
	icon,
	width,
}: DialogProps) {
	const frame = useRef<HTMLDivElement>(null);
	const titleId = useId();

	useEffect(() => {
		const node = frame.current;
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		if (node) {
			openDialogs.push(node);
			node.focus();
		}
		return () => {
			if (!node) return;
			const at = openDialogs.lastIndexOf(node);
			if (at >= 0) openDialogs.splice(at, 1);
			previous?.focus();
		};
	}, []);

	useEffect(() => {
		function onDocumentKeyDown(event: KeyboardEvent): void {
			if (event.key !== 'Escape' || openDialogs[openDialogs.length - 1] !== frame.current) return;
			event.preventDefault();
			onClose();
		}
		document.addEventListener('keydown', onDocumentKeyDown);
		return () => document.removeEventListener('keydown', onDocumentKeyDown);
	}, [onClose]);

	/** Enter reaches the footer's primary action unless a field or button already took the key. */
	function submitPrimary(event: KeyboardEvent): void {
		const tag = (event.target as HTMLElement | null)?.tagName;
		if (event.defaultPrevented || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A') return;
		const primary = frame.current?.querySelector<HTMLButtonElement>('[data-primary]');
		if (!primary || primary.disabled) return;
		event.preventDefault();
		primary.click();
	}

	function onKeyDown(event: KeyboardEvent): void {
		if (event.key === 'Enter') {
			submitPrimary(event);
			return;
		}
		if (event.key !== 'Tab' || !frame.current) return;
		const nodes = Array.from(frame.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
			(element) => element.getClientRects().length > 0,
		);
		if (nodes.length === 0) {
			event.preventDefault();
			frame.current.focus();
			return;
		}
		const first = nodes[0]!;
		const last = nodes[nodes.length - 1]!;
		if (event.shiftKey && document.activeElement === first) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && document.activeElement === last) {
			event.preventDefault();
			first.focus();
		}
	}

	return (
		<div
			class="popup active"
			onKeyDown={onKeyDown}
			onPointerDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				ref={frame}
				class={cx('popup-content', 'settings-dialog', extra)}
				style={width ? { width: typeof width === 'number' ? `${width}px` : width } : undefined}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				tabIndex={-1}
			>
				<div class="settings-header">
					{icon ? <i class={cx('fa-solid', icon)} aria-hidden="true" /> : null}
					<h4 id={titleId}>{title}</h4>
					<button
						type="button"
						class="settings-close-btn"
						aria-label={closeLabel}
						title={closeLabel}
						onClick={onClose}
					>
						×
					</button>
				</div>
				<div class={cx('settings-body', bodyClass)}>{children}</div>
				{footer ? <div class="popup-actions">{footer}</div> : null}
			</div>
		</div>
	);
}
