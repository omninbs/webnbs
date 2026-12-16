/**
 * Blender tab strip and sidebar navigation list.
 *
 * `tabs` renders the horizontal editor-style tab strip; `nav` renders a vertical or horizontal
 * navigation list with optional icons. The caller owns the selected id and panel; the tablist owns
 * roving focus with orientation-aware arrows and Home/End, and only the selected tab is in the tab
 * order.
 */

import { useRef } from 'preact/hooks';
import type { IconName } from '@/app/icons';
import { Icon } from './Icon';
import type { ControlSize, HtmlAttrs } from './types';
import { cx, nextEnabledIndex } from './util';

export interface TabItem {
	id: string;
	label: string;
	icon?: IconName;
	disabled?: boolean;
	attrs?: HtmlAttrs;
}

export interface TabsProps {
	id?: string;
	tabs: readonly TabItem[];
	value: string;
	onChange: (id: string) => void;
	ariaLabel?: string;
	orientation?: 'horizontal' | 'vertical';
	variant?: 'tabs' | 'nav';
	size?: ControlSize;
	class?: string;
	attrs?: HtmlAttrs;
}

export function Tabs({
	id,
	tabs,
	value,
	onChange,
	ariaLabel,
	orientation = 'horizontal',
	variant = 'tabs',
	size = 'md',
	class: extra,
	attrs,
}: TabsProps) {
	const refs = useRef<Array<HTMLButtonElement | null>>([]);
	const horizontal = orientation === 'horizontal';

	function onKeyDown(event: KeyboardEvent, index: number): void {
		const forward = horizontal ? event.key === 'ArrowRight' : event.key === 'ArrowDown';
		const backward = horizontal ? event.key === 'ArrowLeft' : event.key === 'ArrowUp';
		let direction = forward ? 1 : backward ? -1 : 0;
		let from = index;
		if (event.key === 'Home') {
			direction = 1;
			from = -1;
		} else if (event.key === 'End') {
			direction = -1;
			from = tabs.length;
		} else if (direction === 0) {
			return;
		}
		event.preventDefault();
		const next = nextEnabledIndex(tabs, from, direction, (tab) => tab.disabled === true);
		const target = tabs[next];
		if (!target) return;
		refs.current[next]?.focus();
		if (!target.disabled) onChange(target.id);
	}

	return (
		<div
			{...attrs}
			id={id}
			class={cx(
				'p-tabs',
				variant === 'nav' && 'p-tabs--nav',
				orientation === 'vertical' && 'p-tabs--vertical',
				size === 'sm' && 'p-control--sm',
				extra,
			)}
			role="tablist"
			aria-orientation={orientation}
			aria-label={ariaLabel}
		>
			{tabs.map((tab, index) => (
				<button
					key={tab.id}
					{...tab.attrs}
					ref={(node) => {
						refs.current[index] = node;
					}}
					type="button"
					role="tab"
					class="p-tab"
					aria-selected={tab.id === value}
					tabIndex={tab.id === value ? 0 : -1}
					disabled={tab.disabled || undefined}
					onClick={() => onChange(tab.id)}
					onKeyDown={(event) => onKeyDown(event, index)}
				>
					{tab.icon ? <Icon name={tab.icon} /> : null}
					<span>{tab.label}</span>
				</button>
			))}
		</div>
	);
}
