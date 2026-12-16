/**
 * Circular radio button matching the checkbox's dark-inset and blue-selection language.
 *
 * The native input keeps radio-group semantics and keyboard movement; the visible 16px dot fills
 * with selection blue and a white centre when checked. The label wraps the input so the text is
 * part of the hit target.
 */

import type { ComponentChildren } from 'preact';
import type { HtmlAttrs } from './types';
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
	attrs?: HtmlAttrs;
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
	attrs,
}: RadioProps) {
	return (
		<label class={cx('p-radio', disabled && 'is-disabled', extra)}>
			<input
				{...attrs}
				id={id}
				type="radio"
				class="p-radio-input"
				name={name}
				value={value}
				checked={checked}
				disabled={disabled}
				aria-label={ariaLabel}
				onChange={(event) => {
					if (!disabled) onChange(event.currentTarget.checked);
				}}
			/>
			<span class="p-radio-dot" aria-hidden="true" />
			{label ? <span class="p-radio-label">{label}</span> : null}
		</label>
	);
}
