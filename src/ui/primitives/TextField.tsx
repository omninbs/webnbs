/**
 * Single-line text entry drawn as a dark Blender field.
 *
 * The field is controlled on every keystroke; labels and hints live in `FieldRow`. `invalid` marks
 * a failed check, `readOnly` keeps the text selectable without edits, and `mono` selects the
 * monospaced face for numeric or aligned values.
 */

import { useEffect, useRef } from 'preact/hooks';
import type { ControlSize, HtmlAttrs } from './types';
import { cx } from './util';

export interface TextFieldProps {
	id?: string;
	value: string;
	onChange: (value: string) => void;
	placeholder?: string;
	inputMode?: 'text' | 'decimal' | 'numeric';
	mono?: boolean;
	size?: ControlSize;
	disabled?: boolean;
	readOnly?: boolean;
	invalid?: boolean;
	autoFocus?: boolean;
	ariaLabel?: string;
	title?: string;
	onKeyDown?: (event: KeyboardEvent) => void;
	/** Use for a field whose value is not committed on every keystroke. */
	onBlur?: () => void;
	onFocus?: () => void;
	class?: string;
	attrs?: HtmlAttrs;
}

export function TextField({
	id,
	value,
	onChange,
	placeholder,
	inputMode,
	mono = false,
	size = 'md',
	disabled = false,
	readOnly = false,
	invalid = false,
	autoFocus = false,
	ariaLabel,
	title,
	onKeyDown,
	onBlur,
	onFocus,
	class: extra,
	attrs,
}: TextFieldProps) {
	const input = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!autoFocus || !input.current) return;
		input.current.focus({ preventScroll: true });
		input.current.select();
	}, [autoFocus]);

	return (
		<input
			{...attrs}
			ref={input}
			id={id}
			type="text"
			inputMode={inputMode}
			class={cx(
				'p-input',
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
			title={title}
			aria-label={ariaLabel}
			aria-invalid={invalid || undefined}
			onInput={(event) => onChange(event.currentTarget.value)}
			onKeyDown={onKeyDown}
			onBlur={onBlur}
			onFocus={(event) => {
				if (autoFocus) event.currentTarget.select();
				onFocus?.();
			}}
		/>
	);
}
