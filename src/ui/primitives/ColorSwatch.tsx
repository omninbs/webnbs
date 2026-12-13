/**
 * Small colour square, optionally labelled and optionally selectable.
 *
 * The swatch is the only control that carries arbitrary colour: the colour is data supplied by the
 * document, while the ring that marks the active choice comes from the accent token so selection
 * stays consistent with every other list.
 *
 * A swatch with no `onSelect` is a readout, not a control, and renders without button semantics.
 */

import type { ComponentChildren } from 'preact';
import { cx } from './util';

export interface ColorSwatchProps {
	/** Any CSS colour; the value comes from the document, not from the design tokens. */
	color: string;
	label?: string;
	selected?: boolean;
	/** Square edge in pixels. */
	size?: number;
	onSelect?: () => void;
	title?: string;
	class?: string;
}

export function ColorSwatch({
	color,
	label,
	selected = false,
	size = 16,
	onSelect,
	title,
	class: extra,
}: ColorSwatchProps) {
	const kind = cx('p-swatch', selected && 'is-selected', extra);
	const box = (
		<span class="p-swatch-box" style={{ width: `${size}px`, height: `${size}px`, background: color }} />
	);
	const content: ComponentChildren = (
		<>
			{box}
			{label ? <span class="p-swatch-label">{label}</span> : null}
		</>
	);

	if (!onSelect) {
		return (
			<span class={kind} title={title}>
				{content}
			</span>
		);
	}
	return (
		<button type="button" class={kind} title={title} aria-pressed={selected} onClick={onSelect}>
			{content}
		</button>
	);
}
