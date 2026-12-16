/**
 * Blender push buttons and their square icon-only sibling.
 *
 * The default button is a flat grey widget; `primary` uses the selection blue, `ghost` is
 * transparent until hovered, `danger` keeps the grey widget with red text, and `menu` appends the
 * dropdown caret. `pressed` turns any button into a toggle button, while `softDisabled` keeps a
 * button focusable and clickable so a surface can explain a refusal. Icons are named through the
 * shared icon vocabulary and drawn by `Icon`.
 */

import type { ComponentChildren } from 'preact';
import type { IconName } from '@/app/icons';
import { Icon } from './Icon';
import type { ControlSize, HtmlAttrs } from './types';
import { cx } from './util';

export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'menu';
export type IconButtonVariant = Exclude<ButtonVariant, 'menu'>;

interface ButtonBaseProps {
	id?: string;
	size?: ControlSize;
	disabled?: boolean;
	/** Keeps the button clickable for refusal feedback while exposing the disabled state. */
	softDisabled?: boolean;
	/** Toggle-style action; exposes the state as `aria-pressed`. */
	pressed?: boolean;
	title?: string;
	ariaLabel?: string;
	onClick?: (event: MouseEvent) => void;
	class?: string;
	style?: string;
	attrs?: HtmlAttrs;
}

export interface ButtonProps extends ButtonBaseProps {
	variant?: ButtonVariant;
	/** Leading glyph; the visible label still supplies the accessible name. */
	icon?: IconName;
	iconSolid?: boolean;
	children?: ComponentChildren;
}

export interface IconButtonProps extends ButtonBaseProps {
	variant?: IconButtonVariant;
	/** Square, icon-only control. */
	icon: IconName;
	iconSolid?: boolean;
	/** Tooltip and accessible name; icon-only controls have no visible label. */
	title: string;
}

function widgetClass(variant: ButtonVariant, size: ControlSize, extra?: string): string {
	return cx(
		'p-widget',
		'p-btn',
		variant !== 'default' && `p-btn--${variant}`,
		size === 'sm' && 'p-control--sm',
		extra,
	);
}

function stateAttrs(disabled: boolean, softDisabled: boolean): HtmlAttrs {
	if (!disabled && !softDisabled) return {};
	return { 'aria-disabled': 'true' };
}

export function Button({
	id,
	variant = 'default',
	size = 'md',
	disabled = false,
	softDisabled = false,
	pressed,
	title,
	ariaLabel,
	onClick,
	icon,
	iconSolid,
	children,
	class: extra,
	style,
	attrs,
}: ButtonProps) {
	return (
		<button
			{...attrs}
			{...stateAttrs(disabled, softDisabled)}
			id={id}
			type="button"
			class={widgetClass(variant, size, extra)}
			style={style}
			data-primary={variant === 'primary' ? 'true' : undefined}
			disabled={disabled || undefined}
			aria-label={ariaLabel}
			aria-pressed={pressed}
			title={title}
			onClick={(event) => {
				if (!disabled) onClick?.(event);
			}}
		>
			{icon ? <Icon name={icon} solid={iconSolid} /> : null}
			{children}
			{variant === 'menu' ? <Icon name="ChevronDown" size={10} class="p-btn-caret" /> : null}
		</button>
	);
}

export function IconButton({
	id,
	icon,
	iconSolid,
	title,
	size = 'md',
	variant = 'ghost',
	disabled = false,
	softDisabled = false,
	pressed,
	ariaLabel,
	onClick,
	class: extra,
	style,
	attrs,
}: IconButtonProps) {
	return (
		<button
			{...attrs}
			{...stateAttrs(disabled, softDisabled)}
			id={id}
			type="button"
			class={widgetClass(variant, size, cx('p-btn--icon', extra))}
			style={style}
			disabled={disabled || undefined}
			aria-label={ariaLabel ?? title}
			aria-pressed={pressed}
			title={title}
			onClick={(event) => {
				if (!disabled) onClick?.(event);
			}}
		>
			<Icon name={icon} solid={iconSolid} />
		</button>
	);
}
