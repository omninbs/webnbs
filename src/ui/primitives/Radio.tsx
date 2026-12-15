/**
 * Radio button for a small mutually exclusive choice.
 *
 * The native input keeps the semantics and the keyboard behaviour; the visible dot is drawn
 * chroma-free until checked, where it takes the selection accent. The label wraps the input, so
 * the text is part of the hit target and the accessible name.
 */

import type { ComponentChildren } from 'preact';
import { cx } from './util';

export interface RadioProps {
	checked: boolean;
	onChange: (checked: boolean) => void;
	id?: string;
	name: string;
	value: string;
	label?: ComponentChildren;
	disabled?: boolean;
	/** Use when the visible label is absent or not descriptive enough. */
	ariaLabel?: string;
	class?: string;
}

export function Radio({
	checked,
	onChange,
	id,
	name,
	value,
	label,
	disabled = false,
	ariaLabel,
	class: extra,
}: RadioProps) {
	return (
		<label class={cx('p-radio', extra)}>
			<input
				type="radio"
				id={id}
				class="p-radio-input"
				name={name}
				value={value}
				checked={checked}
				disabled={disabled}
				aria-label={ariaLabel}
				onChange={(event) => onChange(event.currentTarget.checked)}
			/>
			<span class="p-radio-dot" />
			{label ? <span class="p-radio-label">{label}</span> : null}
		</label>
	);
}
