/**
 * Full-width list action for browser columns, pickers and command drawers.
 *
 * One row owns the leading icon, a label block with optional description and a trailing readout.
 * `selected` marks the current entry with the accent; `softDisabled` keeps a row clickable so its
 * command can explain a refusal while exposing the disabled state.
 */

import type { ComponentChildren } from 'preact';
import type { IconName } from '@/app/icons';
import { Icon } from './Icon';
import type { HtmlAttrs } from './types';
import { cx } from './util';

export interface ListItemProps {
	id?: string;
	icon?: IconName;
	label: ComponentChildren;
	description?: ComponentChildren;
	trailing?: ComponentChildren;
	selected?: boolean;
	disabled?: boolean;
	softDisabled?: boolean;
	title?: string;
	ariaLabel?: string;
	onClick?: () => void;
	class?: string;
	attrs?: HtmlAttrs;
}

export function ListItem({
	id,
	icon,
	label,
	description,
	trailing,
	selected = false,
	disabled = false,
	softDisabled = false,
	title,
	ariaLabel,
	onClick,
	class: extra,
	attrs,
}: ListItemProps) {
	return (
		<button
			{...attrs}
			{...(disabled || softDisabled ? { 'aria-disabled': 'true' } : {})}
			id={id}
			type="button"
			class={cx(
				'p-list-item',
				selected && 'is-selected',
				(disabled || softDisabled) && 'is-disabled',
				extra,
			)}
			disabled={disabled || undefined}
			title={title}
			aria-label={ariaLabel}
			aria-current={selected ? 'true' : undefined}
			onClick={() => {
				if (!disabled) onClick?.();
			}}
		>
			{icon ? <Icon name={icon} class="p-list-item-icon" /> : null}
			<span class="p-list-item-content">
				<span class="p-list-item-label">{label}</span>
				{description !== undefined && description !== null ? (
					<span class="p-list-item-description">{description}</span>
				) : null}
			</span>
			{trailing !== undefined && trailing !== null ? (
				<span class="p-list-item-trailing">{trailing}</span>
			) : null}
		</button>
	);
}
