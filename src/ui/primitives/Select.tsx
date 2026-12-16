/**
 * Blender dropdown field: a widget trigger over a root-mounted option list.
 *
 * The list portals to the document root with fixed coordinates, so no scrolling container clips
 * it; the trigger keeps focus while arrows move the active option and Enter commits. Options may
 * carry icons, and the selected option shows a check marker. Escape, Tab and outside presses close
 * without changing the value. Placement and disabled-option stepping are shared utilities.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import type { IconName } from '@/app/icons';
import { Icon } from './Icon';
import { placePopup, type PopupPlacement } from './placement';
import type { ControlSize, HtmlAttrs } from './types';
import { cx, nextEnabledIndex } from './util';

export interface SelectOption {
	value: string;
	label: string;
	icon?: IconName;
	disabled?: boolean;
}

export interface SelectProps {
	id?: string;
	value: string;
	options: readonly SelectOption[];
	onChange: (value: string) => void;
	disabled?: boolean;
	size?: ControlSize;
	/** Use when there is no visible label beside the control. */
	ariaLabel?: string;
	title?: string;
	/** Shown when the value matches no option. */
	placeholder?: string;
	class?: string;
	style?: string;
	attrs?: HtmlAttrs;
}

type ListPlacement = PopupPlacement & { minWidth: number };

export function Select({
	id,
	value,
	options,
	onChange,
	disabled = false,
	size = 'md',
	ariaLabel,
	title,
	placeholder = '-',
	class: extra,
	style,
	attrs,
}: SelectProps) {
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const [placement, setPlacement] = useState<ListPlacement | null>(null);
	const root = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const listId = useId();
	const selectedIndex = options.findIndex((option) => option.value === value);
	const selected = options[selectedIndex] as SelectOption | undefined;
	const hasIcons = options.some((option) => option.icon !== undefined);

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

	const place = (): ListPlacement | null => {
		const next = placePopup(trigger.current, {
			matchTrigger: true,
			height: 240,
			flipBelow: 180,
			gap: 2,
		});
		return next ? { ...next, minWidth: next.minWidth ?? 0 } : null;
	};

	useLayoutEffect(() => {
		if (!open) return;
		const update = () => {
			const next = place();
			if (next) setPlacement(next);
		};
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
		setActive(
			selectedIndex >= 0
				? selectedIndex
				: nextEnabledIndex(options, -1, 1, (option) => option.disabled === true),
		);
		const next = place();
		if (next) setPlacement(next);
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
		} else if (key === 'Enter' || key === ' ') {
			choose(active);
		} else if (movement !== 0) {
			setActive((current) =>
				nextEnabledIndex(options, current, movement, (option) => option.disabled === true),
			);
		} else {
			const from = key === 'Home' ? -1 : options.length;
			const direction = key === 'Home' ? 1 : -1;
			setActive(nextEnabledIndex(options, from, direction, (option) => option.disabled === true));
		}
	}

	return (
		<div
			{...attrs}
			ref={root}
			class={cx('p-select', size === 'sm' && 'p-control--sm', extra)}
			style={style}
			onKeyDown={onKeyDown}
		>
			<button
				ref={trigger}
				id={id}
				type="button"
				class="p-widget p-select-trigger"
				title={title}
				disabled={disabled || undefined}
				aria-label={ariaLabel}
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				aria-activedescendant={open ? `${listId}-${active}` : undefined}
				onClick={() => (open ? setOpen(false) : openList())}
			>
				<span class={cx('p-select-label', !selected && 'p-select-label--empty')}>
					{selected?.icon ? <Icon name={selected.icon} size={14} class="p-select-icon" /> : null}
					<span class="p-select-text">{selected ? selected.label : placeholder}</span>
				</span>
				<Icon name="ChevronDown" size={12} class="p-select-arrow" />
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
									class={cx(
										'p-select-option',
										index === active && 'is-active',
										option.value === value && 'is-selected',
									)}
									aria-selected={option.value === value}
									aria-disabled={option.disabled || undefined}
									onPointerDown={(event) => event.preventDefault()}
									onClick={() => choose(index)}
									onPointerEnter={() => setActive(index)}
								>
									{hasIcons ? (
										<span class="p-select-option-icon">
											{option.icon ? <Icon name={option.icon} size={14} /> : null}
										</span>
									) : null}
									<span class="p-select-option-label">{option.label}</span>
									{option.value === value ? (
										<Icon name="Check" size={12} class="p-select-check" />
									) : null}
								</div>
							))}
						</div>,
						document.body,
					)
				: null}
		</div>
	);
}
