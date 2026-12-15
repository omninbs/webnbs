/**
 * In-place dropdown: a field-shaped button over a listbox, with no native popup.
 *
 * The list is mounted at the document root with fixed coordinates, so an overflow container or a
 * dialog body never clips it and it scrolls independently of the panel; focus never leaves the
 * trigger, where arrows move the active option and Enter commits it. Escape, Tab and clicks
 * outside close without changing value.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { ChevronDown } from 'lucide-preact';
import type { ControlSize } from './types';
import { cx } from './util';

export interface SelectOption {
	value: string;
	label: string;
	disabled?: boolean;
}

export interface SelectProps {
	value: string;
	options: readonly SelectOption[];
	onChange: (value: string) => void;
	id?: string;
	disabled?: boolean;
	size?: ControlSize;
	/** Use when there is no visible label beside the control. */
	ariaLabel?: string;
	/** Shown when the value matches no option. */
	placeholder?: string;
	class?: string;
	style?: string;
}

interface ListPlacement {
	left: number;
	top?: number;
	bottom?: number;
	minWidth: number;
}

export function Select(props: SelectProps) {
	const {
		value,
		options,
		onChange,
		id,
		disabled = false,
		size,
		ariaLabel,
		placeholder = '-',
		class: extra,
		style,
	} = props;
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const [placement, setPlacement] = useState<ListPlacement | null>(null);
	const root = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const listId = useId();
	const selectedIndex = options.findIndex((option) => option.value === value);
	const selected = options[selectedIndex] as SelectOption | undefined;

	useEffect(() => {
		if (!open) return;
		const onOutside = (event: PointerEvent) => {
			const target = event.target as Node;
			if (root.current?.contains(target) || list.current?.contains(target)) return;
			setOpen(false);
		};
		document.addEventListener('pointerdown', onOutside);
		return () => document.removeEventListener('pointerdown', onOutside);
	}, [open]);

	useLayoutEffect(() => {
		if (!open) return;
		const update = () => setPlacement(measure(trigger.current));
		update();
		window.addEventListener('resize', update);
		window.addEventListener('scroll', update, true);
		return () => {
			window.removeEventListener('resize', update);
			window.removeEventListener('scroll', update, true);
		};
	}, [open]);

	useEffect(() => {
		if (!open) return;
		const option = list.current?.children[active] as HTMLElement | undefined;
		option?.scrollIntoView({ block: 'nearest' });
	}, [active, open]);

	function openList(): void {
		if (disabled) return;
		setActive(selectedIndex >= 0 ? selectedIndex : enabledIndex(options, -1, 1));
		setPlacement(measure(trigger.current));
		setOpen(true);
	}

	function choose(index: number): void {
		const option = options[index];
		if (!option || option.disabled) return;
		onChange(option.value);
		setOpen(false);
	}

	function onKeyDown(event: KeyboardEvent): void {
		const key = event.key;
		if (!open) {
			if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key)) return;
			event.preventDefault();
			openList();
			return;
		}
		if (key === 'Tab') {
			setOpen(false);
			return;
		}
		const movement = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
		if (!['Escape', 'Enter', ' ', 'Home', 'End'].includes(key) && movement === 0) return;
		event.preventDefault();
		if (key === 'Escape') {
			event.stopPropagation();
			setOpen(false);
		} else if (key === 'Enter' || key === ' ') choose(active);
		else if (movement !== 0) setActive((current) => enabledIndex(options, current, movement));
		else setActive(enabledIndex(options, key === 'Home' ? -1 : options.length, key === 'Home' ? 1 : -1));
	}

	return (
		<div ref={root} class={cx('p-select', size === 'sm' && 'p-control--sm', extra)} style={style} onKeyDown={onKeyDown}>
			<button
				ref={trigger}
				id={id}
				type="button"
				class="p-select-trigger"
				disabled={disabled}
				aria-label={ariaLabel}
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				aria-activedescendant={open ? `${listId}-${active}` : undefined}
				onClick={() => (open ? setOpen(false) : openList())}
			>
				<span class={cx('p-select-label', !selected && 'p-select-label--empty')}>
					{selected ? selected.label : placeholder}
				</span>
				<ChevronDown class="p-select-arrow" size={12} aria-hidden="true" />
			</button>
			{open && placement
				? createPortal(
						<div
							ref={list}
							class="p-select-list"
							role="listbox"
							id={listId}
							aria-label={ariaLabel}
							style={{
								left: `${placement.left}px`,
								top: placement.top === undefined ? undefined : `${placement.top}px`,
								bottom: placement.bottom === undefined ? undefined : `${placement.bottom}px`,
								minWidth: `${placement.minWidth}px`,
							}}
						>
							{options.map((option, index) => (
								<div
									key={option.value}
									id={`${listId}-${index}`}
									role="option"
									class={cx('p-select-option', index === active && 'is-active')}
									aria-selected={option.value === value}
									aria-disabled={option.disabled || undefined}
									onPointerDown={(event) => {
										event.preventDefault();
										choose(index);
									}}
									onPointerEnter={() => setActive(index)}
								>
									{option.label}
								</div>
							))}
						</div>,
						document.body,
					)
				: null}
		</div>
	);
}

/** Places the list below the trigger unless the space above is the larger one. */
function measure(trigger: HTMLButtonElement | null): ListPlacement | null {
	if (!trigger) return null;
	const rect = trigger.getBoundingClientRect();
	const margin = 8;
	const gap = 2;
	const maxHeight = 240;
	const below = window.innerHeight - rect.bottom;
	const above = rect.top;
	const flip = below < Math.min(maxHeight, 180) && above > below;
	const minWidth = Math.min(rect.width, window.innerWidth - margin * 2);
	const left = Math.min(Math.max(margin, rect.left), window.innerWidth - minWidth - margin);
	if (flip) return { left, bottom: window.innerHeight - rect.top + gap, minWidth };
	return { left, top: rect.bottom + gap, minWidth };
}

function enabledIndex(options: readonly SelectOption[], from: number, direction: number): number {
	for (let index = from + direction; index >= 0 && index < options.length; index += direction) {
		if (!options[index]?.disabled) return index;
	}
	return Math.min(Math.max(from, 0), options.length - 1);
}
