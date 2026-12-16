/**
 * Row of Blender option buttons for one mutually exclusive choice.
 *
 * Each option is a flat widget, so the active value reads as a pressed toggle in a button row
 * rather than a track with a moving pill. Options support icons, `fill` stretches them equally
 * across the container, `wrap` lets long sets flow, and arrow keys follow the radio-group contract.
 */

import { useRef } from 'preact/hooks';
import type { IconName } from '@/app/icons';
import { Icon } from './Icon';
import type { ControlSize, HtmlAttrs } from './types';
import { cx, nextEnabledIndex } from './util';

export interface SegmentOption {
	value: string;
	label: string;
	icon?: IconName;
	disabled?: boolean;
	title?: string;
	attrs?: HtmlAttrs;
}

export interface SegmentedControlProps {
	id?: string;
	value: string;
	options: readonly SegmentOption[];
	onChange: (value: string) => void;
	ariaLabel?: string;
	size?: ControlSize;
	fill?: boolean;
	wrap?: boolean;
	class?: string;
	attrs?: HtmlAttrs;
}

export function SegmentedControl({
	id,
	value,
	options,
	onChange,
	ariaLabel,
	size = 'md',
	fill = false,
	wrap = false,
	class: extra,
	attrs,
}: SegmentedControlProps) {
	const refs = useRef<Array<HTMLButtonElement | null>>([]);

	function choose(index: number): void {
		const option = options[index];
		if (!option || option.disabled) return;
		onChange(option.value);
	}

	function onKeyDown(event: KeyboardEvent, index: number): void {
		const direction =
			event.key === 'ArrowRight' || event.key === 'ArrowDown'
				? 1
				: event.key === 'ArrowLeft' || event.key === 'ArrowUp'
					? -1
					: 0;
		let next: number;
		if (direction !== 0) {
			next = nextEnabledIndex(options, index, direction, (option) => option.disabled === true);
		} else if (event.key === 'Home') {
			next = nextEnabledIndex(options, -1, 1, (option) => option.disabled === true);
		} else if (event.key === 'End') {
			next = nextEnabledIndex(options, options.length, -1, (option) => option.disabled === true);
		} else {
			return;
		}
		event.preventDefault();
		const target = options[next];
		if (!target) return;
		refs.current[next]?.focus();
		if (!target.disabled) onChange(target.value);
	}

	return (
		<div
			{...attrs}
			id={id}
			class={cx(
				'p-segmented',
				size === 'sm' && 'p-control--sm',
				fill && 'p-segmented--fill',
				wrap && 'p-segmented--wrap',
				extra,
			)}
			role="radiogroup"
			aria-label={ariaLabel}
		>
			{options.map((option, index) => (
				<button
					key={option.value}
					{...option.attrs}
					ref={(node) => {
						refs.current[index] = node;
					}}
					type="button"
					role="radio"
					class={cx(
						'p-widget',
						'p-segmented-item',
						option.value === value && 'is-selected',
					)}
					aria-checked={option.value === value}
					disabled={option.disabled || undefined}
					title={option.title}
					tabIndex={option.value === value ? 0 : -1}
					onClick={() => choose(index)}
					onKeyDown={(event) => onKeyDown(event, index)}
				>
					{option.icon ? <Icon name={option.icon} /> : null}
					<span>{option.label}</span>
				</button>
			))}
		</div>
	);
}
