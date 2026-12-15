/**
 * Single-line text entry.
 *
 * The field is controlled: the caller owns the value and receives it on every input, so a search
 * box, a rename field and a dialog input share one appearance and one focus treatment.
 *
 * `mono` switches to the code font for values where character alignment matters, such as file
 * paths, hex codes and numeric ids.
 */

import type { ControlSize } from './types';
import { cx } from './util';

export interface TextFieldProps {
	value: string;
	onChange: (value: string) => void;
	label?: string;
	placeholder?: string;
	mono?: boolean;
	size?: ControlSize;
	disabled?: boolean;
	autoFocus?: boolean;
	/** Use when there is no visible label. */
	ariaLabel?: string;
	onKeyDown?: (event: KeyboardEvent) => void;
	/** Use for a field whose value is not committed on every keystroke. */
	onBlur?: () => void;
	class?: string;
}

export function TextField({
	value,
	onChange,
	label,
	placeholder,
	mono = false,
	size = 'default',
	disabled = false,
	autoFocus = false,
	ariaLabel,
	onKeyDown,
	onBlur,
	class: extra,
}: TextFieldProps) {
	return (
		<div class={cx('p-field', size === 'sm' && 'p-control--sm', extra)}>
			{label ? <span class="p-field-label p-field-label--static">{label}</span> : null}
			<input
				type="text"
				class={cx('p-input', mono && 'p-input--mono')}
				value={value}
				placeholder={placeholder}
				disabled={disabled}
				autoFocus={autoFocus}
				aria-label={ariaLabel ?? label}
				onInput={(event) => onChange(event.currentTarget.value)}
				onKeyDown={onKeyDown}
				onBlur={onBlur}
			/>
		</div>
	);
}
