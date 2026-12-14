/**
 * Boolean checkbox for lists and multi-select rows.
 *
 * The native input keeps the semantics and the keyboard behaviour; the square is drawn chroma-free
 * until checked, where it takes the selection accent and a check mark.
 *
 * The label wraps the input, so the text is part of the hit target and the accessible name.
 */

import type { ComponentChildren } from 'preact';
import { cx } from './util';

export interface CheckboxProps {
	checked: boolean;
	onChange: (checked: boolean) => void;
	label?: ComponentChildren;
	disabled?: boolean;
	/** Use when the visible label is absent or not descriptive enough. */
	ariaLabel?: string;
	class?: string;
}

export function Checkbox({ checked, onChange, label, disabled = false, ariaLabel, class: extra }: CheckboxProps) {
	return (
		<label class={cx('p-check', extra)}>
			<input
				type="checkbox"
				class="p-check-input"
				checked={checked}
				aria-disabled={disabled || undefined}
				aria-label={ariaLabel}
				onClick={(event) => {
					if (disabled) event.preventDefault();
				}}
				onChange={(event) => {
					if (!disabled) onChange(event.currentTarget.checked);
				}}
			/>
			<span class="p-check-box" />
			{label ? <span class="p-check-label">{label}</span> : null}
		</label>
	);
}
