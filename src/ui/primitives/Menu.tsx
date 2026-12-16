/**
 * Blender popup menu and its command rows.
 *
 * The menu is a dark root-anchored list whose rows carry an icon, label, optional shortcut and
 * optional check marker. It accepts focus when mounted so arrows, Home/End, Enter and Escape work
 * without a pointer; `onClose` lets Escape and Tab dismiss the menu while the caller still owns
 * outside-press handling. Rows stay semantic buttons, so a refused entry can answer a click.
 */

import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren, Ref } from 'preact';
import type { IconName } from '@/app/icons';
import { Icon } from './Icon';
import type { HtmlAttrs } from './types';
import { cx } from './util';

export interface MenuProps {
	id?: string;
	role?: 'menu';
	ariaLabel?: string;
	class?: string;
	style?: string;
	hostRef?: Ref<HTMLDivElement>;
	onClose?: () => void;
	onPointerDown?: (event: PointerEvent) => void;
	children?: ComponentChildren;
}

export interface MenuItemProps {
	id?: string;
	icon?: IconName;
	label: ComponentChildren;
	shortcut?: string;
	checked?: boolean;
	disabled?: boolean;
	title?: string;
	class?: string;
	attrs?: HtmlAttrs;
	onSelect?: () => void;
}

export function Menu({
	id,
	role = 'menu',
	ariaLabel,
	class: extra,
	style,
	hostRef,
	onClose,
	onPointerDown,
	children,
}: MenuProps) {
	const root = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		root.current?.focus({ preventScroll: true });
		return () => {
			if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
		};
	}, []);

	function assign(node: HTMLDivElement | null): void {
		root.current = node;
		if (!hostRef) return;
		if (typeof hostRef === 'function') hostRef(node);
		else (hostRef as { current: HTMLDivElement | null }).current = node;
	}

	function onKeyDown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			onClose?.();
			return;
		}
		if (event.key === 'Tab') {
			onClose?.();
			return;
		}
		const items = Array.from(
			root.current?.querySelectorAll<HTMLButtonElement>('.p-menu-item:not(:disabled)') ?? [],
		);
		if (items.length === 0) return;
		const current = items.indexOf(document.activeElement as HTMLButtonElement);
		let next = current;
		if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
		else if (event.key === 'ArrowUp') next = current <= 0 ? items.length - 1 : current - 1;
		else if (event.key === 'Home') next = 0;
		else if (event.key === 'End') next = items.length - 1;
		else return;
		event.preventDefault();
		items[next]?.focus();
	}

	return (
		<div
			id={id}
			ref={assign}
			class={cx('p-menu', extra)}
			role={role}
			aria-label={ariaLabel}
			style={style}
			tabIndex={-1}
			onKeyDown={onKeyDown}
			onPointerDown={onPointerDown}
		>
			{children}
		</div>
	);
}

export function MenuItem({
	id,
	icon,
	label,
	shortcut,
	checked,
	disabled = false,
	title,
	class: extra,
	attrs,
	onSelect,
}: MenuItemProps) {
	return (
		<button
			{...attrs}
			id={id}
			type="button"
			role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
			class={cx('p-menu-item', disabled && 'is-disabled', extra)}
			aria-disabled={disabled || undefined}
			aria-checked={checked}
			title={title}
			onClick={onSelect}
		>
			<span class="p-menu-item-icon">{icon ? <Icon name={icon} /> : null}</span>
			<span class="p-menu-item-label">{label}</span>
			{checked ? <Icon name="Check" size={12} class="p-menu-item-check" /> : null}
			{shortcut ? <span class="p-menu-item-shortcut">{shortcut}</span> : null}
		</button>
	);
}

export function MenuSeparator() {
	return <div class="p-menu-separator" role="separator" />;
}
