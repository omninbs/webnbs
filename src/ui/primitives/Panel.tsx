/**
 * Titled Blender panel with a header and its own scrolling body.
 *
 * A panel is a dock surface, not a disclosure widget: visibility is owned by the page or category,
 * so there is no fold control. The header carries the title and optional actions, and the body owns
 * scrolling so the panel never pushes the shell out of shape.
 */

import { useId } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { HtmlAttrs } from './types';
import { cx } from './util';

export interface PanelProps {
	title: string;
	/** Right-side header actions, such as add/remove buttons. */
	actions?: ComponentChildren;
	children?: ComponentChildren;
	class?: string;
	attrs?: HtmlAttrs;
}

export function Panel({ title, actions, children, class: extra, attrs }: PanelProps) {
	const bodyId = useId();

	return (
		<section {...attrs} class={cx('p-panel', extra)}>
			<div class="p-panel-header">
				<span class="p-panel-title" id={bodyId}>
					{title}
				</span>
				{actions ? <div class="p-panel-actions">{actions}</div> : null}
			</div>
			<div class="p-panel-body" aria-labelledby={bodyId}>
				{children}
			</div>
		</section>
	);
}
