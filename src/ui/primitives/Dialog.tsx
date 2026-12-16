/**
 * Modal Blender popup with a title header, scrolling body and action footer.
 *
 * Every surface mounts this primitive, so header, close button, body rhythm and footer cannot
 * drift between dialogs. The dialog renders only while mounted; Escape closes the topmost dialog,
 * Enter triggers the primary footer action, Tab keeps focus inside, backdrop presses close, and
 * focus returns to the opener on unmount.
 */

import { useEffect, useId, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { IconName } from '@/app/icons';
import { Icon } from './Icon';
import { IconButton } from './Button';
import type { HtmlAttrs } from './types';
import { cx } from './util';

const FOCUSABLE =
	'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const openDialogs: HTMLElement[] = [];

export interface DialogProps {
	title: string;
	onClose: () => void;
	/** Accessible name for the close button. */
	closeLabel: string;
	children?: ComponentChildren;
	/** Right-aligned action row; omitted when absent. */
	footer?: ComponentChildren;
	/** Extra class on the popup card, for a surface with its own deltas. */
	class?: string;
	/** Optional data/aria hooks passed through to the card. */
	attrs?: HtmlAttrs;
	/** Extra class applied to the scrolling body. */
	bodyClass?: string;
	/** Glyph shown before the title, e.g. `Music`. */
	icon?: IconName;
	/** Card width: a pixel count or any CSS length. Defaults to the primitive dialog width. */
	width?: number | string;
	/** Card id for a dialog with its own stylesheet hook. */
	id?: string;
	/** Close button id for a dialog with its own stylesheet or probe hook. */
	closeId?: string;
}

export function Dialog({
	title,
	onClose,
	closeLabel,
	children,
	footer,
	class: extra,
	attrs,
	bodyClass,
	icon,
	width,
	id,
	closeId,
}: DialogProps) {
	const frame = useRef<HTMLDivElement>(null);
	const titleId = useId();

	useEffect(() => {
		const node = frame.current;
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		if (node) {
			openDialogs.push(node);
			if (!node.contains(document.activeElement)) node.focus({ preventScroll: true });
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
			if (event.defaultPrevented) return;
			event.preventDefault();
			onClose();
		}
		document.addEventListener('keydown', onDocumentKeyDown);
		return () => document.removeEventListener('keydown', onDocumentKeyDown);
	}, [onClose]);

	/** Enter reaches the footer's primary action unless a control already consumed the key. */
	function submitPrimary(event: KeyboardEvent): void {
		const tag = (event.target as HTMLElement | null)?.tagName;
		if (event.defaultPrevented || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A') return;
		const primary = frame.current?.querySelector<HTMLButtonElement>('.p-dialog-footer [data-primary]');
		if (!primary || primary.disabled || primary.getAttribute('aria-disabled') === 'true') return;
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
			class="p-dialog-backdrop"
			onKeyDown={onKeyDown}
			onPointerDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				{...attrs}
				id={id}
				ref={frame}
				class={cx('p-dialog', extra)}
				style={width ? { width: typeof width === 'number' ? `min(100%, ${width}px)` : width } : undefined}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				tabIndex={-1}
			>
				<div class="p-dialog-header">
					{icon ? (
						<span class="p-dialog-icon">
							<Icon name={icon} />
						</span>
					) : null}
					<h2 class="p-dialog-title" id={titleId}>
						{title}
					</h2>
					<IconButton
						id={closeId}
						icon="X"
						title={closeLabel}
						size="sm"
						variant="ghost"
						class="p-dialog-close"
						onClick={onClose}
					/>
				</div>
				<div class={cx('p-dialog-body', bodyClass)}>{children}</div>
				{footer ? <div class="p-dialog-footer">{footer}</div> : null}
			</div>
		</div>
	);
}
