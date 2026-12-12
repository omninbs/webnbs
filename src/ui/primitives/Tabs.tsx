/**
 * Horizontal tab strip with roving focus and arrow-key activation.
 *
 * The strip renders the tabs only; the caller owns the selected id and renders the panel, so the
 * same strip can drive a settings page, a dock tab or a dialog body.
 *
 * Left/Right move between enabled tabs and select with focus, Home/End jump to the edges, and the
 * selected tab is the only one in the tab order.
 */

import { useRef } from 'preact/hooks';
import { cx } from './util';

export interface TabItem {
	id: string;
	label: string;
	disabled?: boolean;
}

export interface TabsProps {
	tabs: readonly TabItem[];
	value: string;
	onChange: (id: string) => void;
	ariaLabel?: string;
	class?: string;
}

export function Tabs({ tabs, value, onChange, ariaLabel, class: extra }: TabsProps) {
	const refs = useRef<Array<HTMLButtonElement | null>>([]);

	function onKeyDown(event: KeyboardEvent, index: number): void {
		const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
		let next: number;
		if (direction !== 0) next = nextEnabledTab(tabs, index, direction);
		else if (event.key === 'Home') next = nextEnabledTab(tabs, -1, 1);
		else if (event.key === 'End') next = nextEnabledTab(tabs, tabs.length, -1);
		else return;
		event.preventDefault();
		const target = tabs[next];
		if (!target) return;
		refs.current[next]?.focus();
		if (!target.disabled) onChange(target.id);
	}

	return (
		<div class={cx('p-tabs', extra)} role="tablist" aria-label={ariaLabel}>
			{tabs.map((tab, index) => (
				<button
					key={tab.id}
					ref={(node) => {
						refs.current[index] = node;
					}}
					type="button"
					role="tab"
					class="p-tab"
					aria-selected={tab.id === value}
					tabIndex={tab.id === value ? 0 : -1}
					disabled={tab.disabled}
					onClick={() => onChange(tab.id)}
					onKeyDown={(event) => onKeyDown(event, index)}
				>
					{tab.label}
				</button>
			))}
		</div>
	);
}

function nextEnabledTab(tabs: readonly TabItem[], from: number, direction: number): number {
	for (let offset = 1; offset <= tabs.length; offset += 1) {
		const index = from + direction * offset;
		if (index < 0 || index >= tabs.length) continue;
		if (!tabs[index]?.disabled) return index;
	}
	return from;
}
