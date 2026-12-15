/**
 * Push buttons: a labelled action and its square, icon-only sibling.
 *
 * `Button` is a Blender push button: the neutral grey widget by default, the blue accent fill for
 * `primary`, a transparent hover fill for `ghost` and an error fill for `danger`. The primary button
 * marks itself so the dialog it sits in can submit it from the keyboard.
 *
 * `Button` takes an optional leading icon; an action with no visible label belongs in
 * `IconButton`, which enforces a square shape and carries its tooltip and accessible name.
 */

import type { ComponentChildren } from 'preact';
import type { ControlSize } from './types';
import { cx } from './util';

export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger';

export interface ButtonProps {
	id?: string;
	variant?: ButtonVariant;
	size?: ControlSize;
	disabled?: boolean;
	/** Toggle-style action; exposes the state as `aria-pressed`. */
	pressed?: boolean;
	/** Leading glyph; the label still supplies the accessible name. */
	icon?: ComponentChildren;
	title?: string;
	onClick?: (event: MouseEvent) => void;
	children?: ComponentChildren;
	class?: string;
}

export interface IconButtonProps {
	id?: string;
	icon: ComponentChildren;
	/** Tooltip and accessible name; icon-only controls have no visible label. */
	title: string;
	size?: ControlSize;
	variant?: ButtonVariant;
	disabled?: boolean;
	/** Set for a toggle-style tool button; exposes the state as `aria-pressed`. */
	pressed?: boolean;
	/** Optional marker used by canvas tools to keep their stable test hook. */
	dataTool?: string;
	onClick?: (event: MouseEvent) => void;
	class?: string;
}

/** The Blender modifier each variant adds to the shared `.p-btn` base. */
const VARIANT_CLASS: Record<ButtonVariant, string | false> = {
	default: false,
	primary: 'p-btn--primary',
	ghost: 'p-btn--ghost',
	danger: 'p-btn--danger',
};

export function Button({
	id,
	variant = 'default',
	size = 'default',
	disabled = false,
	pressed,
	icon,
	title,
	onClick,
	children,
	class: extra,
}: ButtonProps) {
	return (
		<button
			id={id}
			type="button"
			class={cx('p-btn', VARIANT_CLASS[variant], size === 'sm' && 'p-control--sm', extra)}
			data-primary={variant === 'primary' ? 'true' : undefined}
			disabled={disabled}
			aria-disabled={disabled || undefined}
			aria-pressed={pressed}
			title={title}
			onClick={(event) => {
				if (!disabled) onClick?.(event);
			}}
		>
			{icon ? <span class="p-btn-icon">{icon}</span> : null}
			{children}
		</button>
	);
}

export function IconButton({
	id,
	icon,
	title,
	size = 'default',
	variant = 'default',
	disabled = false,
	pressed,
	dataTool,
	onClick,
	class: extra,
}: IconButtonProps) {
	return (
		<button
			id={id}
			type="button"
			class={cx('p-btn', 'p-icon-btn', `p-btn--${variant}`, size === 'sm' && 'p-control--sm', disabled && 'disabled', extra)}
			disabled={disabled}
			data-tool={dataTool}
			aria-label={title}
			title={title}
			aria-pressed={pressed}
			aria-disabled={disabled || undefined}
			onClick={(event) => {
				if (!disabled) onClick?.(event);
			}}
		>
			{icon}
		</button>
	);
}
