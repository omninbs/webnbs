/**
 * Horizontal value slider whose resting chrome is only the filled track.
 *
 * The track is the hit target: a press jumps to the pointer and drags the value, while arrows and
 * Home/End step it from the keyboard. The thumb appears only while hovered, focused or dragged, so
 * a dense panel of sliders reads as a row of meters instead of a form.
 *
 * Values are clamped and snapped to `step` before they reach `onChange`.
 */

import { useRef, useState } from 'preact/hooks';
import type { ControlSize } from './types';
import { clamp, cx, roundTo } from './util';

export interface SliderProps {
	value: number;
	onChange: (value: number) => void;
	/** Defaults to `0`. */
	min?: number;
	/** Defaults to `1`. */
	max?: number;
	/** Defaults to one hundredth of the range. */
	step?: number;
	size?: ControlSize;
	disabled?: boolean;
	ariaLabel?: string;
	class?: string;
}

export function Slider({
	value,
	onChange,
	min = 0,
	max = 1,
	step,
	size,
	disabled = false,
	ariaLabel,
	class: extra,
}: SliderProps) {
	const [dragging, setDragging] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const active = useRef(false);
	const resolution = step && step > 0 ? step : (max - min) / 100;
	const ratio = max === min ? 0 : clamp((value - min) / (max - min), 0, 1);
	const current = clamp(value, min, max);

	function emit(raw: number): void {
		const snapped = resolution > 0 ? Math.round((raw - min) / resolution) * resolution + min : raw;
		onChange(clamp(roundTo(snapped, 6), min, max));
	}

	function emitPointer(event: PointerEvent): void {
		const rect = root.current?.getBoundingClientRect();
		if (!rect || rect.width === 0) return;
		emit(min + clamp((event.clientX - rect.left) / rect.width, 0, 1) * (max - min));
	}

	function onKeyDown(event: KeyboardEvent): void {
		const direction = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : -1;
		if (event.key === 'Home') {
			event.preventDefault();
			emit(min);
			return;
		}
		if (event.key === 'End') {
			event.preventDefault();
			emit(max);
			return;
		}
		if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
		event.preventDefault();
		emit(current + direction * resolution * (event.shiftKey ? 10 : 1));
	}

	function onPointerDown(event: PointerEvent): void {
		if (disabled) return;
		root.current?.setPointerCapture(event.pointerId);
		active.current = true;
		setDragging(true);
		emitPointer(event);
	}

	function onPointerMove(event: PointerEvent): void {
		if (active.current) emitPointer(event);
	}

	function onPointerUp(event: PointerEvent): void {
		active.current = false;
		setDragging(false);
		if (root.current?.hasPointerCapture(event.pointerId)) root.current.releasePointerCapture(event.pointerId);
	}

	return (
		<div
			ref={root}
			class={cx('p-slider', size === 'sm' && 'p-control--sm', extra)}
			role="slider"
			tabIndex={disabled ? -1 : 0}
			aria-label={ariaLabel}
			aria-valuemin={min}
			aria-valuemax={max}
			aria-valuenow={current}
			aria-disabled={disabled || undefined}
			data-dragging={dragging}
			onKeyDown={onKeyDown}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
		>
			<div class="p-slider-track">
				<div class="p-slider-fill" style={{ width: `${ratio * 100}%` }} />
			</div>
			<div class="p-slider-thumb" style={{ left: `${ratio * 100}%` }} />
		</div>
	);
}
