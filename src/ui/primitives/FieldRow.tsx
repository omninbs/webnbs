/**
 * Label-and-control row for property panels and forms.
 *
 * The row owns Blender's two-column geometry: a fixed label column, a fluid control area and an
 * optional suffix or hint. `stacked` places the label above the control for compact dialogs;
 * `indent` marks a dependent row; `disabled` dims the row. An empty `label` keeps the label column
 * as a spacer so action buttons align with the controls above them.
 */

import type { ComponentChildren } from 'preact';
import { cx } from './util';

export interface FieldRowProps {
	id?: string;
	label?: ComponentChildren;
	/** Connects the label to an input id. */
	htmlFor?: string;
	children?: ComponentChildren;
	/** Trailing readout or unit outside the control. */
	suffix?: ComponentChildren;
	hint?: ComponentChildren;
	layout?: 'inline' | 'stacked';
	disabled?: boolean;
	indent?: boolean;
	class?: string;
	labelClass?: string;
	controlClass?: string;
	hidden?: boolean;
}

export function FieldRow({
	id,
	label,
	htmlFor,
	children,
	suffix,
	hint,
	layout = 'inline',
	disabled = false,
	indent = false,
	class: extra,
	labelClass,
	controlClass,
	hidden,
}: FieldRowProps) {
	const hasLabel = label !== undefined && label !== null;
	const labelNode = !hasLabel ? null : htmlFor && label !== '' ? (
		<label class={cx('p-row-label', labelClass)} for={htmlFor}>
			{label}
		</label>
	) : (
		<span class={cx('p-row-label', label === '' && 'p-row-label--spacer', labelClass)}>
			{label}
		</span>
	);
	return (
		<div
			id={id}
			hidden={hidden}
			class={cx(
				'p-row',
				layout === 'stacked' ? 'p-row--stacked' : 'p-row--inline',
				hasLabel && 'p-row--labeled',
				indent && 'p-row--indent',
				disabled && 'p-row--disabled',
				extra,
			)}
		>
			{hasLabel ? labelNode : null}
			<div class={cx('p-row-control', controlClass)}>
				{children}
				{suffix !== undefined && suffix !== null ? <span class="p-row-suffix">{suffix}</span> : null}
			</div>
			{hint !== undefined && hint !== null ? <div class="p-row-hint">{hint}</div> : null}
		</div>
	);
}
