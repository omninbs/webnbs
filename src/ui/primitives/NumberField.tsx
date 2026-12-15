/**
 * Numeric entry that answers to typing, dragging, stepping and scrubbing the label.
 *
 * The field is the only place a number is formatted or clamped, so panels bind a raw value and
 * trust every commit to land in range; the label doubles as a drag handle for coarse adjustment.
 *
 * The value is right-aligned mono digits in an inset well, its unit sits after them in the muted
 * colour, and the two step arrows only appear while the pointer is over the field: the resting row
 * shows a number, not a widget. Typing is buffered — Enter or blur commits and clamps, Escape
 * discards the buffer, and the arrow keys step the committed value by `step`, or ten steps with
 * Shift held.
 */

import { useRef, useState } from 'preact/hooks';
import { ChevronDown, ChevronUp } from 'lucide-preact';
import type { ControlSize } from './types';
import { clamp, cx, roundTo, stepDecimals } from './util';

export interface NumberFieldProps {
	id?: string;
	value: number;
	onChange: (value: number) => void;
	/** Visible label and drag handle; dragging it adjusts the value. */
	label?: string;
	step?: number;
	min?: number;
	max?: number;
	size?: ControlSize;
	/** Unit shown after the digits, such as `ms` or `bpm`. */
	suffix?: string;
	disabled?: boolean;
	ariaLabel?: string;
	title?: string;
	/** Called when a typed value cannot be parsed, before the field reverts to the stored value. */
	onInvalid?: () => void;
	class?: string;
}

export function NumberField({
	id,
	value,
	onChange,
	label,
	step = 1,
	min,
	max,
	size = 'default',
	suffix,
	disabled = false,
	ariaLabel,
	title,
	onInvalid,
	class: extra,
}: NumberFieldProps) {
	const [draft, setDraft] = useState<string | null>(null);
	const drag = useRef<{ x: number; from: number } | null>(null);
	const labelRef = useRef<HTMLSpanElement>(null);
	const decimals = stepDecimals(step);
	const text = draft ?? (decimals > 0 ? value.toFixed(decimals) : String(value));

	function commit(input: string): void {
		const parsed = Number(input);
		setDraft(null);
		if (disabled) return;
		if (input.trim() === '') return;
		if (!Number.isFinite(parsed)) {
			onInvalid?.();
			return;
		}
		onChange(clamp(parsed, min, max));
	}

	function stepBy(delta: number): void {
		if (disabled) return;
		setDraft(null);
		onChange(clamp(roundTo(value + delta, decimals), min, max));
	}

	function onKeyDown(event: KeyboardEvent): void {
		if (event.key === 'Enter' || event.key === 'Escape') {
			event.preventDefault();
			if (event.key === 'Escape') setDraft(null);
			else if (draft !== null) commit(draft);
			return;
		}
		if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
		event.preventDefault();
		stepBy((event.key === 'ArrowUp' ? 1 : -1) * step * (event.shiftKey ? 10 : 1));
	}

	function onLabelPointer(event: PointerEvent): void {
		if (event.type === 'pointermove') {
			const session = drag.current;
			if (!session) return;
			const steps = Math.round((event.clientX - session.x) / 3);
			const next = clamp(roundTo(session.from + steps * step * (event.shiftKey ? 10 : 1), decimals), min, max);
			if (next !== value) {
				setDraft(null);
				onChange(next);
			}
			return;
		}
		if (labelRef.current?.hasPointerCapture(event.pointerId)) labelRef.current.releasePointerCapture(event.pointerId);
		drag.current = null;
		if (event.type !== 'pointerdown' || disabled) return;
		event.preventDefault();
		labelRef.current?.setPointerCapture(event.pointerId);
		drag.current = { x: event.clientX, from: value };
	}

	return (
		<div class={cx('p-field', 'p-number', size === 'sm' && 'p-control--sm', extra)}>
			{label ? (
				<span
					ref={labelRef} class="p-field-label"
					onPointerDown={onLabelPointer} onPointerMove={onLabelPointer}
					onPointerUp={onLabelPointer} onPointerCancel={onLabelPointer}
				>
					{label}
				</span>
			) : null}
			<span class={cx('p-num', disabled && 'is-disabled')}>
				<input
					id={id}
					type="text"
					inputMode="decimal"
					class="p-num-input"
					value={text}
					title={title}
					disabled={disabled || undefined}
					aria-disabled={disabled || undefined}
					aria-label={ariaLabel ?? label}
					onInput={(event) => {
						if (!disabled) setDraft(event.currentTarget.value);
					}}
					onKeyDown={onKeyDown}
					onBlur={() => draft !== null && commit(draft)}
				/>
				{suffix ? <span class="p-num-unit">{suffix}</span> : null}
				<span class="p-num-steps" aria-hidden="true">
					<button type="button" tabIndex={-1} class="p-num-step" aria-disabled={disabled || undefined} onClick={() => !disabled && stepBy(step)}>
						<ChevronUp size={8} />
					</button>
					<button type="button" tabIndex={-1} class="p-num-step" aria-disabled={disabled || undefined} onClick={() => !disabled && stepBy(-step)}>
						<ChevronDown size={8} />
					</button>
				</span>
			</span>
		</div>
	);
}
