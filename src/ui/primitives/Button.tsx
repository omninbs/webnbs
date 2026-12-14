/**
 * Push buttons: a labelled action and its square, icon-only sibling.
 *
 * `Button` draws the previous editor's `.popup-btn` action: the neutral fill by default, the accent
 * fill for `primary`, and the cancel fill for `ghost`, which is how a dialog footer pairs cancel with
 * the primary action. The legacy class names carry the metrics, so the footer of every dialog lines
 * up with the popup card that holds it. A primary button is marked so the dialog it sits in can
 * submit it from the keyboard.
 *
 * `Button` takes an optional leading icon; an action with no visible label belongs in
 * `IconButton`, which enforces a square shape and carries its tooltip and accessible name. The icon
 * button keeps the dense primitive frame because it is a panel and toast control, not a popup
 * action.
 */

import type { ComponentChildren } from 'preact';
import type { ControlSize } from './types';
import { cx } from './util';

export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger';

export interface ButtonProps {
	variant?: ButtonVariant;
	size?: ControlSize;
	disabled?: boolean;
	/** Leading glyph; the label still supplies the accessible name. */
	icon?: ComponentChildren;
	title?: string;
	onClick?: (event: MouseEvent) => void;
	children?: ComponentChildren;
	class?: string;
}

export interface IconButtonProps {
	icon: ComponentChildren;
	/** Tooltip and accessible name; icon-only controls have no visible label. */
	title: string;
	size?: ControlSize;
	variant?: ButtonVariant;
	disabled?: boolean;
	/** Set for a toggle-style tool button; exposes the state as `aria-pressed`. */
	pressed?: boolean;
	onClick?: (event: MouseEvent) => void;
	class?: string;
}

/** The legacy modifier each variant adds to the shared `.popup-btn` base. */
const VARIANT_CLASS: Record<ButtonVariant, string | false> = {
	default: false,
	primary: 'popup-btn-primary',
	ghost: 'popup-btn-cancel',
	danger: 'popup-btn-cancel popup-btn-danger',
};

export function Button({
	variant = 'default',
	size = 'default',
	disabled = false,
	icon,
	title,
	onClick,
	children,
	class: extra,
}: ButtonProps) {
	return (
		<button
			type="button"
			class={cx('popup-btn', VARIANT_CLASS[variant], size === 'sm' && 'popup-btn-sm', disabled && 'disabled', extra)}
			data-primary={variant === 'primary' ? 'true' : undefined}
			aria-disabled={disabled || undefined}
			title={title}
			onClick={(event) => {
				if (!disabled) onClick?.(event);
			}}
		>
			{icon ? <span class="popup-btn-icon">{icon}</span> : null}
			{children}
		</button>
	);
}

export function IconButton({
	icon,
	title,
	size = 'default',
	variant = 'default',
	disabled = false,
	pressed,
	onClick,
	class: extra,
}: IconButtonProps) {
	return (
		<button
			type="button"
			class={cx('p-btn', 'p-icon-btn', `p-btn--${variant}`, size === 'sm' && 'p-control--sm', disabled && 'disabled', extra)}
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
