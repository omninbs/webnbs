/**
 * Titled group for property panels, settings pages and dialog forms.
 *
 * A section owns the heading rhythm and the vertical stack of its rows; it is always visible and
 * never folds. `description` sits beneath the heading, `actions` reserves the trailing side of the
 * heading for a compact action, and the `p-section--subgroup` modifier marks a subordinate group.
 */

import type { ComponentChildren } from 'preact';
import { cx } from './util';

export interface SectionProps {
	id?: string;
	title?: ComponentChildren;
	description?: ComponentChildren;
	actions?: ComponentChildren;
	children?: ComponentChildren;
	class?: string;
}

export function Section({ id, title, description, actions, children, class: extra }: SectionProps) {
	return (
		<section id={id} class={cx('p-section', extra)}>
			{title !== undefined || actions !== undefined ? (
				<div class="p-section-header">
					{title !== undefined ? <h3 class="p-section-title">{title}</h3> : null}
					{actions ? <div class="p-section-actions">{actions}</div> : null}
				</div>
			) : null}
			{description !== undefined ? <p class="p-section-description">{description}</p> : null}
			<div class="p-section-body">{children}</div>
		</section>
	);
}
