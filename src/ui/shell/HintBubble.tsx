/**
 * The one overlay that shows what the last operation did.
 *
 * An anchored reading is a solid pill beside the cursor or beside the object the operation acted
 * on, flipped to the first side that fits the viewport; an unanchored keyboard reading is a short
 * breadcrumb trail centred above the status strip. Both stay above dialogs and tooltips and take
 * no pointer events, so no control is ever hidden from the gesture it is reporting.
 */

import './hint.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '@/ui/primitives/Icon';
import {
	bubbleHint,
	installPointerTracking,
	keyboardHints,
	pointerAt,
	type HintEntry,
	type HintSpot,
} from '@/app/store/hint';

/** Gap between the cursor and the pill, on the horizontal and vertical axes. */
const OFFSET_X = 14;
const OFFSET_Y = 20;
/** Gap between an operation's subject and its pill. */
const SPOT_GAP = 8;
/** Minimum distance from every viewport edge. */
const MARGIN = 8;

export function HintBubble() {
	useEffect(() => installPointerTracking(), []);

	const hint = bubbleHint.value;
	const at = pointerAt.value;
	const pill = useRef<HTMLDivElement>(null);
	const [position, setPosition] = useState({ left: -9999, top: -9999 });

	useLayoutEffect(() => {
		if (!hint || !pill.current || hint.anchor.kind === 'trail') return;
		const rect = pill.current.getBoundingClientRect();
		const next = hint.anchor.kind === 'pointer' ? pointerPosition(at, rect) : spotPosition(hint.anchor.rect, rect);
		if (next) setPosition(next);
	}, [hint, at?.x, at?.y]);

	return (
		<div class="hint-layer">
			{hint ? (
				<div
					ref={pill}
					key={hint.key}
					class={`hint-bubble hint-bubble--${hint.tone}`}
					style={`left:${position.left}px;top:${position.top}px`}
					role="status"
				>
					<Icon name={hint.icon} size={13} />
					<span class="hint-label">{hint.label}</span>
					{hint.value ? <span class="hint-value">{hint.value}</span> : null}
				</div>
			) : null}
			{keyboardHints.value.length > 0 ? (
				<div class="hint-crumbs" role="status" aria-live="polite">
					{keyboardHints.value.map((entry, index) => (
						<HintCrumb key={entry.key} entry={entry} first={index === 0} />
					))}
				</div>
			) : null}
		</div>
	);
}

function pointerPosition(at: { x: number; y: number } | null, pill: DOMRect): { left: number; top: number } | null {
	if (!at) return null;
	let left = at.x + OFFSET_X;
	let top = at.y + OFFSET_Y;
	if (left + pill.width + MARGIN > window.innerWidth) left = at.x - pill.width - OFFSET_X;
	if (top + pill.height + MARGIN > window.innerHeight) top = at.y - pill.height - OFFSET_Y;
	return { left: Math.max(MARGIN, left), top: Math.max(MARGIN, top) };
}

function spotPosition(rect: HintSpot, pill: DOMRect): { left: number; top: number } {
	const centreX = rect.left + rect.width / 2;
	const centreY = rect.top + rect.height / 2;
	const left = centreX - pill.width / 2;
	const below = { left, top: centreY + SPOT_GAP };
	const above = { left, top: centreY - pill.height - SPOT_GAP };
	const chosen = fits(below, pill) ? below : fits(above, pill) ? above : below;
	return {
		left: clamp(chosen.left, MARGIN, window.innerWidth - pill.width - MARGIN),
		top: clamp(chosen.top, MARGIN, window.innerHeight - pill.height - MARGIN),
	};
}

function fits(at: { left: number; top: number }, pill: DOMRect): boolean {
	return (
		at.left >= MARGIN &&
		at.top >= MARGIN &&
		at.left + pill.width <= window.innerWidth - MARGIN &&
		at.top + pill.height <= window.innerHeight - MARGIN
	);
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(Math.max(min, max), value));
}

function HintCrumb({ entry, first }: { entry: HintEntry; first: boolean }) {
	return (
		<div class={`hint-bubble hint-bubble--${entry.tone}`} key={entry.key}>
			{first ? null : <Icon name="ChevronRight" size={10} class="hint-separator" />}
			<Icon name={entry.icon} size={12} />
			<span class="hint-label">{entry.label}</span>
			{entry.value ? <span class="hint-value">{entry.value}</span> : null}
		</div>
	);
}
