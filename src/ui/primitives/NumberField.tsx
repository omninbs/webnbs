/**
 * Blender numeric widget with two variants: a plain number field and a clamped number slider.
 *
 * The resting widget is a flat grey button showing the formatted value and unit. Clicking it enters
 * text edit mode in a dark inset input; dragging horizontally scrubs the value with the same
 * clamping to `min`/`max` and locks the pointer so the cursor stays put; arrows step and Shift/Alt
 * scale the step. The `slider` variant shows magnitude from the outer edge for a signed range:
 * positive values fill rightwards from the left edge, and negative values fill leftwards from the
 * right edge in one fill colour. A one-sided range fills from its minimum. The component owns the
 * draft text and edit state; the committed number belongs to the caller. Typed text accepts plain
 * decimals and arithmetic expressions with `pi`, `tau`, `e`, `+ - * / ^` and parentheses.
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import type { ControlSize, HtmlAttrs } from './types';
import { clamp, cx, roundTo, stepDecimals } from './util';

export type NumberFieldVariant = 'field' | 'slider';

export interface NumberFieldProps {
	id?: string;
	value: number;
	onChange: (value: number) => void;
	step?: number;
	min?: number;
	max?: number;
	/** `slider` adds the clamped fill bar behind the value. */
	variant?: NumberFieldVariant;
	/** Neutral value of a signed slider; defaults to zero for ranges crossing zero, else min. */
	origin?: number;
	size?: ControlSize;
	/** Unit shown with the value, e.g. `%`, `ms` or `ticks/s`. */
	suffix?: string;
	disabled?: boolean;
	ariaLabel?: string;
	title?: string;
	/** Called when typed text cannot be parsed as a number. */
	onInvalid?: () => void;
	class?: string;
	attrs?: HtmlAttrs;
}

interface DragSession {
	pointerId: number;
	node: HTMLElement;
	startX: number;
	startValue: number;
	dx: number;
	moved: boolean;
	locked: boolean;
	lockTried: boolean;
	lockRequested: boolean;
	disposeLock?: () => void;
}

export function NumberField({
	id,
	value,
	onChange,
	step = 1,
	min,
	max,
	variant = 'field',
	origin,
	size = 'md',
	suffix,
	disabled = false,
	ariaLabel,
	title,
	onInvalid,
	class: extra,
	attrs,
}: NumberFieldProps) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState<string | null>(null);
	const [dragging, setDragging] = useState(false);
	const input = useRef<HTMLInputElement>(null);
	const editingRef = useRef(false);
	const session = useRef<DragSession | null>(null);
	const decimals = stepDecimals(step);
	const raw = decimals > 0 ? value.toFixed(decimals) : String(value);
	const unit = suffix ? (suffix === '%' ? `${raw}%` : `${raw} ${suffix}`) : raw;
	const lo = min ?? -Infinity;
	const hi = max ?? Infinity;
	const fill = sliderFill(value, min, max, origin);

	useEffect(() => {
		if (!editing) return;
		const node = input.current;
		if (!node) return;
		node.focus({ preventScroll: true });
		node.select();
	}, [editing]);

	useEffect(() => () => {
		const active = session.current;
		session.current = null;
		if (!active) return;
		if (active.lockRequested && !active.locked) {
			window.setTimeout(() => {
				active.disposeLock?.();
				active.disposeLock = undefined;
			}, 1000);
		} else {
			active.disposeLock?.();
			active.disposeLock = undefined;
		}
		exitPointerLock(active.node);
	}, []);

	function endEdit(): void {
		editingRef.current = false;
		setEditing(false);
		setDraft(null);
	}

	function commit(text: string): void {
		const parsed = parseNumberExpression(text);
		endEdit();
		input.current?.blur();
		if (disabled || text.trim() === '') return;
		if (!Number.isFinite(parsed)) {
			onInvalid?.();
			return;
		}
		onChange(clamp(parsed, lo, hi));
	}

	function startEdit(): void {
		if (disabled || editingRef.current) return;
		editingRef.current = true;
		setDraft(raw);
		setEditing(true);
	}

	function stepBy(delta: number): void {
		if (disabled) return;
		const typed = editing && draft !== null ? parseNumberExpression(draft) : Number.NaN;
		const base = Number.isFinite(typed) ? typed : value;
		const next = clamp(roundTo(base + delta, decimals), lo, hi);
		if (next === value && editing) {
			setDraft(rawFor(next, decimals));
			return;
		}
		if (editing) setDraft(rawFor(next, decimals));
		onChange(next);
	}

	function onKeyDown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			if (!editing) return;
			event.preventDefault();
			event.stopPropagation();
			endEdit();
			input.current?.blur();
			return;
		}
		if (event.key === 'Enter') {
			if (!editing) return;
			event.preventDefault();
			commit(draft ?? raw);
			return;
		}
		if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
		event.preventDefault();
		const scale = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
		stepBy((event.key === 'ArrowUp' ? 1 : -1) * step * scale);
	}

	function finishDrag(active: DragSession, releaseCapture: boolean): void {
		if (session.current !== active) return;
		session.current = null;
		if (active.lockRequested && !active.locked) {
			// A grant may still arrive after release: keep the listeners alive briefly to undo it.
			window.setTimeout(() => {
				active.disposeLock?.();
				active.disposeLock = undefined;
			}, 1000);
		} else {
			active.disposeLock?.();
			active.disposeLock = undefined;
		}
		exitPointerLock(active.node);
		if (releaseCapture) {
			try {
				if (active.node.hasPointerCapture(active.pointerId)) active.node.releasePointerCapture(active.pointerId);
			} catch {
				// Capture already gone
			}
		}
		setDragging(false);
	}

	function lockDragPointer(active: DragSession): void {
		if (active.lockTried || active.lockRequested || active.locked) return;
		active.lockTried = true;
		const node = active.node;
		if (typeof node.requestPointerLock !== 'function') return;
		active.lockRequested = true;
		const onLockChange = (): void => {
			if (session.current !== active) {
				exitPointerLock(node);
				active.disposeLock?.();
				active.disposeLock = undefined;
				return;
			}
			if (document.pointerLockElement === node) {
				active.locked = true;
				active.lockRequested = false;
				return;
			}
			// Esc or the browser releases the lock: close the drag instead of continuing from a stale base
			finishDrag(active, true);
		};
		const onLockError = (): void => {
			active.lockRequested = false;
			active.disposeLock?.();
			active.disposeLock = undefined;
		};
		document.addEventListener('pointerlockchange', onLockChange);
		document.addEventListener('pointerlockerror', onLockError);
		active.disposeLock = () => {
			document.removeEventListener('pointerlockchange', onLockChange);
			document.removeEventListener('pointerlockerror', onLockError);
		};
		try {
			const pending = node.requestPointerLock() as unknown as Promise<void> | void;
			if (pending && typeof pending.then === 'function') {
				pending.then(() => {
					if (session.current !== active) {
						exitPointerLock(node);
						active.disposeLock?.();
						active.disposeLock = undefined;
					}
				}, () => {
					active.lockRequested = false;
				});
			}
		} catch {
			// Unsupported permission or environment: the captured drag stays the fallback
			active.lockRequested = false;
		}
	}

	function onPointerDown(event: PointerEvent): void {
		if (disabled || editing || event.button !== 0) return;
		event.preventDefault();
		const node = event.currentTarget as HTMLElement;
		try {
			node.setPointerCapture(event.pointerId);
		} catch {
			// Without capture the drag still continues through pointermove
		}
		session.current = {
			pointerId: event.pointerId,
			node,
			startX: event.clientX,
			startValue: value,
			dx: 0,
			moved: false,
			locked: false,
			lockTried: false,
			lockRequested: false,
		};
	}

	function onPointerMove(event: PointerEvent): void {
		const active = session.current;
		if (!active || active.pointerId !== event.pointerId) return;
		if (document.pointerLockElement === active.node) {
			active.dx += event.movementX || 0;
		} else if (!active.locked) {
			active.dx = event.clientX - active.startX;
		} else {
			return;
		}
		if (!active.moved && Math.abs(active.dx) < 3) return;
		if (!active.moved) {
			active.moved = true;
			setDragging(true);
			if (event.pointerType === 'mouse') lockDragPointer(active);
		}
		const scale = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
		const delta = (active.dx / 3) * step * scale;
		const next = clamp(roundTo(active.startValue + delta, decimals), lo, hi);
		if (next !== value) onChange(next);
	}

	function onPointerUp(event: PointerEvent): void {
		const active = session.current;
		if (!active || active.pointerId !== event.pointerId) return;
		finishDrag(active, true);
		if (!active.moved) startEdit();
	}

	function onPointerCancel(event: PointerEvent): void {
		const active = session.current;
		if (!active || active.pointerId !== event.pointerId) return;
		finishDrag(active, true);
	}

	return (
		<div
			{...attrs}
			class={cx(
				'p-field',
				'p-num-field',
				size === 'sm' && 'p-control--sm',
				disabled && 'is-disabled',
				extra,
			)}
			title={title}
		>
			<span
				class={cx(
					'p-widget',
					'p-num',
					variant === 'slider' && 'p-num--slider',
					editing && 'is-editing',
					dragging && 'is-dragging',
					disabled && 'is-disabled',
				)}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerCancel={onPointerCancel}
			>
				{variant === 'slider' && fill && fill.width > 0 ? (
					<span
						class="p-num-fill"
						style={
							fill.fromRight
								? { right: '0%', width: `${fill.width}%` }
								: { left: '0%', width: `${fill.width}%` }
						}
						aria-hidden="true"
					/>
				) : null}
				<input
					ref={input}
					id={id}
					type="text"
					inputMode="decimal"
					class="p-num-input"
					value={editing ? (draft ?? '') : unit}
					readOnly={!editing}
					disabled={disabled || undefined}
					aria-label={ariaLabel}
					aria-valuemin={min}
					aria-valuemax={max}
					aria-valuenow={value}
					onFocus={() => {
						if (!disabled) startEdit();
					}}
					onInput={(event) => {
						if (editing && !disabled) setDraft(event.currentTarget.value);
					}}
					onKeyDown={onKeyDown}
					onBlur={() => {
						if (editingRef.current) commit(draft ?? raw);
					}}
				/>
			</span>
		</div>
	);
}

function exitPointerLock(node: HTMLElement): void {
	if (document.pointerLockElement !== node || !document.exitPointerLock) return;
	try {
		document.exitPointerLock();
	} catch {
		// Already released
	}
}

function rawFor(value: number, decimals: number): string {
	return decimals > 0 ? value.toFixed(decimals) : String(value);
}

/**
 * Evaluates a number or an arithmetic expression with pi, tau, e, + - * / ^ and parentheses.
 *
 * Invalid or trailing tokens return NaN so the field can report them through `onInvalid`.
 */
function parseNumberExpression(source: string): number {
	const text = source
		.replace(/\s+/g, '')
		.replace(/\u03c0/g, 'pi')
		.replace(/\u00d7/g, '*')
		.replace(/\u00f7/g, '/')
		.replace(/\u2212/g, '-')
		.toLowerCase();
	if (text === '') return Number.NaN;
	let pos = 0;
	const peek = (): string => text[pos] ?? '';

	function parseExpression(): number {
		let value = parseTerm();
		while (peek() === '+' || peek() === '-') {
			const op = text[pos++];
			const rhs = parseTerm();
			value = op === '+' ? value + rhs : value - rhs;
		}
		return value;
	}

	function parseTerm(): number {
		let value = parseUnary();
		while (peek() === '/' || (peek() === '*' && text[pos + 1] !== '*')) {
			const op = text[pos++];
			const rhs = parseUnary();
			value = op === '/' ? value / rhs : value * rhs;
		}
		return value;
	}

	function parseUnary(): number {
		if (peek() === '+') {
			pos += 1;
			return parseUnary();
		}
		if (peek() === '-') {
			pos += 1;
			return -parseUnary();
		}
		return parsePower();
	}

	function parsePower(): number {
		const base = parsePrimary();
		if (text.startsWith('**', pos)) {
			pos += 2;
			return Math.pow(base, parseUnary());
		}
		if (peek() === '^') {
			pos += 1;
			return Math.pow(base, parseUnary());
		}
		return base;
	}

	function parsePrimary(): number {
		const char = peek();
		if (char === '(') {
			pos += 1;
			const value = parseExpression();
			if (peek() !== ')') return Number.NaN;
			pos += 1;
			return value;
		}
		if (text.startsWith('pi', pos)) {
			pos += 2;
			return Math.PI;
		}
		if (text.startsWith('tau', pos)) {
			pos += 3;
			return Math.PI * 2;
		}
		if (char === 'e') {
			pos += 1;
			return Math.E;
		}
		const match = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/.exec(text.slice(pos));
		if (!match) return Number.NaN;
		pos += match[0].length;
		return Number(match[0]);
	}

	const result = parseExpression();
	return pos === text.length ? result : Number.NaN;
}

function sliderFill(
	value: number,
	min: number | undefined,
	max: number | undefined,
	origin: number | undefined,
): { width: number; fromRight: boolean } | null {
	if (min === undefined || max === undefined || max <= min) return null;
	const start = origin ?? (min < 0 && max > 0 ? 0 : min);
	if (start > min && start < max) {
		const limit = Math.max(start - min, max - start);
		const magnitude = clamp(Math.abs(value - start) / limit, 0, 1) * 100;
		return { width: magnitude, fromRight: value < start };
	}
	return { width: clamp((value - min) / (max - min), 0, 1) * 100, fromRight: false };
}
