/**
 * Switch for a single on/off preference.
 *
 * The native checkbox stays in the tree for semantics and keyboard handling, while the visible
 * pill and knob are pure chrome; the label is part of the control so a click on the text toggles
 * it too. The track only takes the accent when on, keeping the selection colour meaningful.
 */

import type { ComponentChildren } from 'preact';
import { cx } from './util';

export interface ToggleProps {
	checked: boolean;
	onChange: (checked: boolean) => void;
	id?: string;
	label?: ComponentChildren;
	disabled?: boolean;
	/** Overrides the visible label as the accessible name. */
	ariaLabel?: string;
	class?: string;
}

export function Toggle({ checked, onChange, id, label, disabled = false, ariaLabel, class: extra }: ToggleProps) {
	return (
		<label class={cx('p-toggle', extra)}>
			<input
				type="checkbox"
				role="switch"
				id={id}
				class="p-toggle-input"
				checked={checked}
				disabled={disabled}
				aria-label={ariaLabel}
				onChange={(event) => onChange(event.currentTarget.checked)}
			/>
			<span class="p-toggle-track">
				<span class="p-toggle-knob" />
			</span>
			{label ? <span class="p-toggle-label">{label}</span> : null}
		</label>
	);
}
