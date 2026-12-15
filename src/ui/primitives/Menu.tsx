/**
 * Blender popup menu and its row primitive.
 *
 * A menu is one dark floating list of commands; every row is an icon, a label and an optional
 * shortcut, with a highlighted blue state on hover and a muted hairline separating groups. Rows stay
 * semantic buttons, so a disabled entry can still answer a click with feedback instead of vanishing.
 */

import type { ComponentChildren, Ref } from 'preact';
import { cx } from './util';

export interface MenuProps {
	id?: string;
	role?: 'menu';
	ariaLabel?: string;
	class?: string;
	style?: string;
	hostRef?: Ref<HTMLDivElement>;
	onPointerDown?: (event: PointerEvent) => void;
	children?: ComponentChildren;
}

export interface MenuItemProps {
	icon?: ComponentChildren;
	label: ComponentChildren;
	shortcut?: string;
	disabled?: boolean;
	title?: string;
	dataAction?: string;
	class?: string;
	onSelect?: () => void;
}

export function Menu({ id, role = 'menu', ariaLabel, class: extra, style, hostRef, onPointerDown, children }: MenuProps) {
	return (
		<div
			id={id}
			ref={hostRef}
			class={cx('p-menu', extra)}
			role={role}
			aria-label={ariaLabel}
			style={style}
			onPointerDown={onPointerDown}
		>
			{children}
		</div>
	);
}

export function MenuItem({ icon, label, shortcut, disabled = false, title, dataAction, class: extra, onSelect }: MenuItemProps) {
	return (
		<button
			type="button"
			role="menuitem"
			class={cx('p-menu-item', disabled && 'is-disabled', extra)}
			aria-disabled={disabled || undefined}
			data-action={dataAction}
			title={title}
			onClick={onSelect}
		>
			<span class="p-menu-item-icon">{icon}</span>
			<span class="p-menu-item-label">{label}</span>
			{shortcut ? <span class="p-menu-item-shortcut">{shortcut}</span> : null}
		</button>
	);
}

export function MenuSeparator() {
	return <div class="p-menu-separator" role="separator" />;
}
