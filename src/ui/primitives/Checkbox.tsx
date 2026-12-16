/**
 * Blender square checkbox, including its mixed-value state.
 *
 * The native input keeps checkbox semantics and keyboard toggling; the visible 16px square stays
 * dark and inset until checked, where it fills with selection blue and a crisp tick. `indeterminate`
 * draws a dash for a mixed value, and the label wraps the input so the whole row is clickable.
 */

import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Icon } from './Icon';
import type { HtmlAttrs } from './types';
import { cx } from './util';

export interface CheckboxProps {
	id?: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
	label?: ComponentChildren;
	indeterminate?: boolean;
	disabled?: boolean;
	/** Use when the visible label is absent or not descriptive enough. */
	ariaLabel?: string;
	class?: string;
	attrs?: HtmlAttrs;
}

export function Checkbox({
	id,
	checked,
	onChange,
	label,
	indeterminate = false,
	disabled = false,
	ariaLabel,
	class: extra,
	attrs,
}: CheckboxProps) {
	const input = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (input.current) input.current.indeterminate = indeterminate;
	}, [indeterminate]);

	return (
		<label class={cx('p-check', disabled && 'is-disabled', extra)}>
			<input
				{...attrs}
				ref={input}
				id={id}
				type="checkbox"
				class="p-check-input"
				checked={checked}
				disabled={disabled}
				aria-label={ariaLabel}
				aria-checked={indeterminate ? 'mixed' : undefined}
				onChange={(event) => {
					if (!disabled) onChange(event.currentTarget.checked);
				}}
			/>
			<span class="p-check-box" aria-hidden="true">
				{indeterminate ? (
					<Icon name="Minus" size={12} class="p-check-mark" />
				) : checked ? (
					<Icon name="Check" size={12} class="p-check-mark" />
				) : null}
			</span>
			{label ? <span class="p-check-label">{label}</span> : null}
		</label>
	);
}
