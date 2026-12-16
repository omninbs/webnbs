/**
 * Multi-line text entry sharing the text field's inset surface.
 *
 * The value is controlled like `TextField`; `rows` sets the initial height and the user can resize
 * vertically. `mono` selects the aligned face and `invalid`/`readOnly` mirror the single-line
 * contract.
 */

import type { ControlSize, HtmlAttrs } from './types';
import { cx } from './util';

export interface TextAreaProps {
	id?: string;
	value: string;
	onChange: (value: string) => void;
	placeholder?: string;
	rows?: number;
	mono?: boolean;
	size?: ControlSize;
	disabled?: boolean;
	readOnly?: boolean;
	invalid?: boolean;
	autoFocus?: boolean;
	ariaLabel?: string;
	onKeyDown?: (event: KeyboardEvent) => void;
	onBlur?: () => void;
	class?: string;
	attrs?: HtmlAttrs;
}

export function TextArea({
	id,
	value,
	onChange,
	placeholder,
	rows = 3,
	mono = false,
	size = 'md',
	disabled = false,
	readOnly = false,
	invalid = false,
	autoFocus = false,
	ariaLabel,
	onKeyDown,
	onBlur,
	class: extra,
	attrs,
}: TextAreaProps) {
	return (
		<textarea
			{...attrs}
			id={id}
			rows={rows}
			class={cx(
				'p-input',
				'p-textarea',
				mono && 'p-input--mono',
				size === 'sm' && 'p-control--sm',
				invalid && 'is-invalid',
				extra,
			)}
			value={value}
			placeholder={placeholder}
			disabled={disabled}
			readOnly={readOnly}
			autoFocus={autoFocus}
			aria-label={ariaLabel}
			aria-invalid={invalid || undefined}
			onInput={(event) => onChange(event.currentTarget.value)}
			onKeyDown={onKeyDown}
			onBlur={onBlur}
		/>
	);
}
