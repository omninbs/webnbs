/**
 * Shared fixed-coordinate placement for anchored popups.
 *
 * A popup is mounted at the document root so no scrolling container can clip it. Its trigger's
 * viewport rectangle decides whether the panel opens below or above, and horizontal clamping keeps
 * it inside the window margin; callers only describe their preferred size and gap.
 */

export interface PopupPlacement {
	left: number;
	top?: number;
	bottom?: number;
	minWidth?: number;
}

export interface PopupOptions {
	/** Preferred width in pixels; omitted when the trigger width sets the minimum. */
	width?: number;
	/** Match the trigger width as `minWidth`, used by select lists. */
	matchTrigger?: boolean;
	/** Preferred height in pixels; enables the vertical flip/clamp decisions. */
	height?: number;
	/** Space between trigger and panel. */
	gap?: number;
	/** Viewport inset on every edge. */
	margin?: number;
	/** Open above when the space below is smaller than this value and above is larger. */
	flipBelow?: number;
}

export function placePopup(trigger: HTMLElement | null, options: PopupOptions): PopupPlacement | null {
	if (!trigger) return null;
	const rect = trigger.getBoundingClientRect();
	const margin = options.margin ?? 8;
	const gap = options.gap ?? 4;
	const maxWidth = Math.max(0, window.innerWidth - margin * 2);
	const triggerWidth = options.matchTrigger ? Math.min(rect.width, maxWidth) : 0;
	const preferred = options.width ?? triggerWidth;
	const left = Math.min(Math.max(margin, rect.left), Math.max(margin, window.innerWidth - preferred - margin));
	const below = window.innerHeight - rect.bottom;
	const above = rect.top;
	const flip = options.height !== undefined
		&& below < (options.flipBelow ?? options.height)
		&& above > below;
	const minWidth = options.matchTrigger ? triggerWidth : undefined;
	if (flip) return { left, bottom: window.innerHeight - rect.top + gap, minWidth };
	if (options.height !== undefined) {
		const top = Math.min(rect.bottom + gap, Math.max(margin, window.innerHeight - options.height - margin));
		return { left, top, minWidth };
	}
	return { left, top: rect.bottom + gap, minWidth };
}
