/**
 * Global view panel labels: the one pure-label row each track group shows on the left.
 *
 * A label is presentation data for one track group: its identity, the group's first display row,
 * span and name. The model owns the one label geometry rule: the label is exactly one layer row
 * tall, starts at the group top, sticks to the viewport top while the group scrolls beneath it and
 * is clamped to the group bottom so it never overflows its group. The group span it carries makes
 * the whole sidebar of a track open that track; painter and hit test read the same layout so what
 * is drawn and what is clickable can never disagree.
 */

/** One group's panel label. */
export interface PanelLabel {
	/** Track id owning the group. */
	track: number;
	/** First display row owned by the group. */
	row: number;
	/** Rows covered by the group; the label may move within them but never beyond. */
	rows: number;
	name: string;
	muted?: boolean;
}

/** Screen geometry the label layout needs; row coordinates come from the roll's current camera. */
export interface PanelLabelGeometry {
	rowTop(row: number): number;
	rowHeight: number;
	viewportTop: number;
	viewportBottom: number;
}

/** One label placed on screen for this frame. */
export interface PanelLabelRect {
	label: PanelLabel;
	top: number;
	height: number;
}

/** The sticky top of a one-row label inside its group: top-aligned, sticky at the viewport top, clamped to the group bottom. */
export function stickyLabelTop(groupTop: number, groupHeight: number, labelHeight: number, viewportTop: number): number {
	const lowest = Math.max(groupTop, groupTop + groupHeight - labelHeight);
	return Math.max(groupTop, Math.min(Math.max(groupTop, viewportTop), lowest));
}

/** Places every visible group label; groups wholly outside the viewport are skipped. */
export function layoutPanelLabels(labels: readonly PanelLabel[], geometry: PanelLabelGeometry): PanelLabelRect[] {
	const rects: PanelLabelRect[] = [];
	const height = Math.max(1, geometry.rowHeight);
	for (const label of labels) {
		const groupTop = geometry.rowTop(label.row);
		const groupHeight = Math.max(1, label.rows) * height;
		const groupBottom = groupTop + groupHeight;
		if (groupBottom <= geometry.viewportTop || groupTop >= geometry.viewportBottom) continue;
		rects.push({
			label,
			top: stickyLabelTop(groupTop, groupHeight, height, geometry.viewportTop),
			height,
		});
	}
	return rects;
}

/** The visible part of a label rect after clamping it to the viewport, or null when no pixel remains. */
export function visibleLabelSpan(
	rect: PanelLabelRect,
	geometry: PanelLabelGeometry,
): { top: number; bottom: number } | null {
	const top = Math.max(rect.top, geometry.viewportTop);
	const bottom = Math.min(rect.top + rect.height, geometry.viewportBottom);
	return bottom > top ? { top, bottom } : null;
}

/** Label rect under the pointer, or null; the caller expands it to the group span for full-sidebar hits. */
export function panelLabelAt(
	labels: readonly PanelLabel[],
	geometry: PanelLabelGeometry,
	x: number,
	y: number,
	panelWidth: number,
): PanelLabelRect | null {
	if (x < 0 || x >= panelWidth) return null;
	for (const rect of layoutPanelLabels(labels, geometry)) {
		const span = visibleLabelSpan(rect, geometry);
		if (!span || y < span.top || y >= span.bottom) continue;
		return rect;
	}
	return null;
}
