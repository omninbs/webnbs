/**
 * Global track panel painter: pure track labels, dashed group boundaries and the extra new-track row marker.
 *
 * The panel paints its backdrop and divider, dashed rules between track groups, each visible group
 * label through the shared label layout model, and a plus marker on the trailing new-track row.
 * The whole group sidebar belongs to its track for hit testing; there are no inline controls here
 * and the track settings panel in Track view owns track actions.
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

	ctx.fillStyle = '#1d1d1d';
	ctx.fillRect(0, top, pw, Math.max(0, bottom - top));

	ctx.strokeStyle = '#333333';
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

	// Dashed boundaries distinguish track groups in the sidebar and align with the grid rows.
	ctx.strokeStyle = 'rgba(255,255,255,0.22)';
	ctx.lineWidth = 1;
	ctx.setLineDash([4, 3]);
	ctx.beginPath();
	for (let index = 1; index < roll.panelLabels.length; index++) {
		const y = roll._layerToScreen(roll.panelLabels[index].row);
		if (y <= top || y >= bottom) continue;
		ctx.moveTo(0, Math.round(y) + 0.5);
		ctx.lineTo(pw, Math.round(y) + 0.5);
	}
	ctx.stroke();
	if (roll.newTrackStart >= 0) {
		const y = roll._layerToScreen(roll.newTrackStart);
		if (y > top && y < bottom) {
			ctx.strokeStyle = 'rgba(111,169,230,0.5)';
			ctx.beginPath();
			ctx.moveTo(0, Math.round(y) + 0.5);
			ctx.lineTo(pw, Math.round(y) + 0.5);
			ctx.stroke();
		}
	}
	ctx.setLineDash([]);

	if (hovered?.type === 'newtrack' && roll.newTrackStart >= 0) {
		const row = roll._rowIndexOfTrack(hovered.layer);
		const y = row >= 0 ? roll._rowScreenY(row) : roll._rowY(roll._rowCount());
		if (y + cellH > top && y < bottom) {
			ctx.fillStyle = 'rgba(255,255,255,0.05)';
			ctx.fillRect(0, Math.max(top, y), pw, Math.min(bottom, y + cellH) - Math.max(top, y));
		}
	}

	for (const rect of rects) {
		const span = visibleLabelSpan(rect, geometry);
		if (!span) continue;
		const active = !!hovered && hovered.type === 'label' && hovered.layer === rect.label.row;
		if (active) {
			const groupTop = geometry.rowTop(rect.label.row);
			const groupBottom = groupTop + Math.max(1, rect.label.rows) * cellH;
			const from = Math.max(top, groupTop);
			const to = Math.min(bottom, groupBottom);
			if (to > from) {
				ctx.fillStyle = 'rgba(255,255,255,0.05)';
				ctx.fillRect(0, from, pw, to - from);
			}
		}
		ctx.fillStyle = rect.label.muted ? 'rgba(255,255,255,0.42)' : '#d2d2d2';
		const name = rect.label.name || 'Track ' + rect.label.track;
		ctx.fillText(fitLabel(ctx, name, pw - 16), 10, rect.top + rect.height / 2);
	}
	if (roll.newTrackStart >= 0) {
		const row = roll._rowIndexOfTrack(roll.newTrackStart);
		const y = row >= 0 ? roll._rowScreenY(row) : roll._rowY(roll._rowCount());
		if (y + cellH > top && y < bottom) {
			const cy = (Math.max(top, y) + Math.min(bottom, y + cellH)) / 2;
			ctx.strokeStyle = '#a8c6e8';
			ctx.lineWidth = 1.5;
			ctx.beginPath();
			ctx.moveTo(13, cy - 4);
			ctx.lineTo(13, cy + 4);
			ctx.moveTo(9, cy);
			ctx.lineTo(17, cy);
			ctx.stroke();
		}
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
