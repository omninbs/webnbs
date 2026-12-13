/**
 * In-place dropdown: a field-shaped button over a listbox, with no native popup.
 *
 * The list is absolutely positioned inside the control, so it scrolls with its panel and inherits
 * the dense styling of the surrounding surface; focus never leaves the trigger, where arrows move
 * the active option and Enter commits it. Escape and clicks outside close without changing value.
 */

import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { ChevronDown } from 'lucide-preact';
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
	disabled?: boolean;
	/** Use when there is no visible label beside the control. */
	ariaLabel?: string;
	/** Shown when the value matches no option. */
	placeholder?: string;
	class?: string;
}

export function Select(props: SelectProps) {
	const { value, options, onChange, disabled = false, ariaLabel, placeholder = '—', class: extra } = props;
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const root = useRef<HTMLDivElement>(null);
	const listId = useId();
	const selectedIndex = options.findIndex((option) => option.value === value);
	const selected = options[selectedIndex] as SelectOption | undefined;

	useEffect(() => {
		if (!open) return;
		const onOutside = (event: PointerEvent) => {
			if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener('pointerdown', onOutside);
		return () => document.removeEventListener('pointerdown', onOutside);
	}, [open]);

	function openList(): void {
		if (disabled) return;
		setActive(selectedIndex >= 0 ? selectedIndex : enabledIndex(options, -1, 1));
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
		const movement = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
		if (!['Escape', 'Enter', ' ', 'Home', 'End'].includes(key) && movement === 0) return;
		event.preventDefault();
		if (key === 'Escape') setOpen(false);
		else if (key === 'Enter' || key === ' ') choose(active);
		else if (movement !== 0) setActive((current) => enabledIndex(options, current, movement));
		else setActive(enabledIndex(options, key === 'Home' ? -1 : options.length, key === 'Home' ? 1 : -1));
	}

	return (
		<div ref={root} class={cx('p-select', extra)} onKeyDown={onKeyDown}>
			<button
				type="button" class="p-select-trigger" disabled={disabled}
				aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open}
				aria-controls={open ? listId : undefined}
				onClick={() => (open ? setOpen(false) : openList())}
			>
				<span class={cx('p-select-label', !selected && 'p-select-label--empty')}>
					{selected ? selected.label : placeholder}
				</span>
				<ChevronDown class="p-select-arrow" size={12} aria-hidden="true" />
			</button>
			{open ? (
				<div class="p-select-list" role="listbox" id={listId} aria-label={ariaLabel}>
					{options.map((option, index) => (
						<div
							key={option.value} id={`${listId}-${index}`} role="option"
							class={cx('p-select-option', index === active && 'is-active')}
							aria-selected={option.value === value} aria-disabled={option.disabled || undefined}
							onPointerDown={(event) => { event.preventDefault(); choose(index); }}
							onPointerEnter={() => setActive(index)}
						>
							{option.label}
						</div>
					))}
				</div>
			) : null}
		</div>
	);
}

function enabledIndex(options: readonly SelectOption[], from: number, direction: number): number {
	for (let index = from + direction; index >= 0 && index < options.length; index += direction) {
		if (!options[index]?.disabled) return index;
	}
	return Math.min(Math.max(from, 0), options.length - 1);
}
