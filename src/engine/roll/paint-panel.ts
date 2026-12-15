/**
 * Global track panel painter: pure labels only, one label row per track group.
 *
 * The panel paints its backdrop and divider, then each visible group label through the shared
 * label layout model: one layer row tall, top-aligned to the group, sticky under the viewport top
 * while the group scrolls and clamped so it never leaves its group. There are no controls and no
 * inline name editor here; the track settings panel in Track view owns those actions.
 */

import { layoutPanelLabels, visibleLabelSpan, type PanelLabelGeometry } from './panel-labels';
import type { Roll } from './roll';

interface PanelHoverState {
	_trackPanelHover?: { layer: number; type: string } | null;
}

/** Truncates a label to the remaining width with an ASCII ellipsis. */
function fitLabel(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
	if (ctx.measureText(text).width <= maxWidth) return text;
	let fitted = text;
	while (fitted.length > 1 && ctx.measureText(fitted + '..').width > maxWidth) fitted = fitted.slice(0, -1);
	return fitted + '..';
}

/** Paints the track panel: backdrop, divider, then the pure group labels and text-only lane rows. */
export function paintTrackPanel(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const pw = roll._currentPanelWidth;
	if (pw <= 0) return;
	const cfg = roll._cfg;
	const top = cfg.timelineHeight;
	const bottom = roll.displayHeight;
	const cellH = cfg.cellH * roll._zoomY();

	ctx.fillStyle = 'rgba(29,29,29, ' + roll.trackPanelAlpha + ')';
	ctx.fillRect(0, top, pw, Math.max(0, bottom - top));

	ctx.strokeStyle = 'rgba(255,255,255,0.1)';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(pw - 0.5, top);
	ctx.lineTo(pw - 0.5, bottom);
	ctx.stroke();

	const geometry: PanelLabelGeometry = {
		rowTop: (row) => roll._layerToScreen(row),
		rowHeight: cellH,
		viewportTop: top,
		viewportBottom: bottom,
	};
	const hovered = (roll as Roll & PanelHoverState)._trackPanelHover;
	const rects = layoutPanelLabels(roll.panelLabels, geometry);

	ctx.save();
	ctx.beginPath();
	ctx.rect(0, top, pw, Math.max(0, bottom - top));
	ctx.clip();
	ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';

	for (const rect of rects) {
		const span = visibleLabelSpan(rect, geometry);
		if (!span) continue;
		const active = !!hovered && hovered.type === 'label' && hovered.layer === rect.label.row;
		if (active) {
			ctx.fillStyle = 'rgba(255,255,255,0.08)';
			ctx.fillRect(0, span.top, pw, span.bottom - span.top);
		}
		ctx.fillStyle = rect.label.muted ? 'rgba(255,255,255,0.42)' : '#d2d2d2';
		const name = rect.label.name || 'Track ' + rect.label.track;
		ctx.fillText(fitLabel(ctx, name, pw - 16), 10, rect.top + rect.height / 2);
	}
	paintLaneLabels(roll, ctx, geometry, pw);
	ctx.restore();
}

/** Lyric and audio lane rows are labels too: text only, one row each, no controls. */
function paintLaneLabels(roll: Roll, ctx: CanvasRenderingContext2D, geometry: PanelLabelGeometry, pw: number): void {
	paintLaneSet(roll, ctx, geometry, pw, roll.lyricLanes.length, (lane) => roll._rowIndexOfLyric(lane), (lane) => roll.lyricLanes[lane]?.name ?? 'Lyric ' + (lane + 1));
	paintLaneSet(roll, ctx, geometry, pw, roll._audioLaneCount(), (lane) => roll._rowIndexOfAudio(lane), (lane) => roll.audioLanes[lane]?.name ?? 'Audio ' + (lane + 1));
}

function paintLaneSet(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	geometry: PanelLabelGeometry,
	pw: number,
	count: number,
	rowOf: (lane: number) => number,
	nameOf: (lane: number) => string,
): void {
	for (let lane = 0; lane < count; lane++) {
		const row = rowOf(lane);
		if (row < 0) continue;
		const y = roll._rowScreenY(row);
		if (y + geometry.rowHeight <= geometry.viewportTop || y >= geometry.viewportBottom) continue;
		ctx.fillStyle = 'rgba(255,255,255,0.55)';
		ctx.fillText(fitLabel(ctx, nameOf(lane), pw - 16), 10, y + geometry.rowHeight / 2);
	}
}
