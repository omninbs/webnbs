/**
 * Titled container with a header that collapses its scrolling body.
 *
 * The header is the drag and collapse target of a dock: title on the left, optional actions on the
 * right, and a body that owns its own scroll so a panel never pushes the shell out of shape.
 *
 * The panel starts expanded unless `defaultCollapsed` is set, and reports every fold through
 * `onToggle` without becoming controlled.
 */

import { useId, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { ChevronDown, ChevronRight } from 'lucide-preact';
import { cx } from './util';

export interface PanelProps {
	title: string;
	/** Right-side header actions, such as add/remove buttons. */
	actions?: ComponentChildren;
	collapsible?: boolean;
	defaultCollapsed?: boolean;
	onToggle?: (collapsed: boolean) => void;
	children?: ComponentChildren;
	class?: string;
}

export function Panel({
	title,
	actions,
	collapsible = true,
	defaultCollapsed = false,
	onToggle,
	children,
	class: extra,
}: PanelProps) {
	const [collapsed, setCollapsed] = useState(defaultCollapsed);
	const bodyId = useId();

	function toggle(): void {
		if (!collapsible) return;
		const next = !collapsed;
		setCollapsed(next);
		onToggle?.(next);
	}

	return (
		<section class={cx('p-panel', extra)}>
			<div class="p-panel-header">
				{collapsible ? (
					<button
						type="button"
						class="p-panel-toggle"
						aria-expanded={!collapsed}
						aria-controls={bodyId}
						onClick={toggle}
					>
						{collapsed ? <ChevronRight size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
						<span class="p-panel-title">{title}</span>
					</button>
				) : (
					<span class="p-panel-toggle">
						<span class="p-panel-title">{title}</span>
					</span>
				)}
				{actions ? <div class="p-panel-actions">{actions}</div> : null}
			</div>
			<div id={bodyId} class="p-panel-body" hidden={collapsed}>
				{children}
			</div>
		</section>
	);
}
