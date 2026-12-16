/**
 * Clip block painter for the layer surface.
 *
 * Clips sit on their derived display rows behind notes and show the source track name; they are
 * flat opaque blocks, never derived note copies, so the original track stays the only owner of its
 * notes.
 */

import type { Roll } from './roll';

/** Width of one pixel unit used by the clip block inset. */
const CLIP_PAD = 2;

/** Paints every placed clip block intersecting the edit area. */
export function paintClips(roll: Roll, ctx: CanvasRenderingContext2D): void {
	if (roll.clips.length === 0) return;
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	const w = roll.displayWidth;
	const h = roll.displayHeight;
	const cellW = cfg.cellW * roll._zoomX();
	const cellH = cfg.cellH * roll._zoomY();
	const top = cfg.timelineHeight;
	if (w <= pw || h <= top) return;

	ctx.save();
	ctx.beginPath();
	ctx.rect(pw, top, w - pw, h - top);
	ctx.clip();
	ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';

	for (const clip of roll.clips) {
		const x = roll._tickToScreen(clip.tick);
		const y = roll._layerToScreen(clip.layer);
		const width = Math.max(2, clip.length * cellW);
		if (x + width < pw || x > w || y + cellH < top || y > h) continue;
		const bx = Math.max(pw, x + CLIP_PAD);
		const bw = Math.min(w, x + width - CLIP_PAD) - bx;
		const by = y + CLIP_PAD;
		const bh = Math.max(4, cellH - CLIP_PAD * 2);
		if (bw <= 0 || bh <= 0) continue;

		ctx.fillStyle = '#334d6b';
		ctx.fillRect(bx, by, bw, bh);
		ctx.strokeStyle = '#6fa9e6';
		ctx.lineWidth = 1;
		ctx.strokeRect(Math.round(bx) + 0.5, Math.round(by) + 0.5, Math.max(1, Math.round(bw) - 1), Math.max(1, Math.round(bh) - 1));
		ctx.fillStyle = '#6fa9e6';
		ctx.fillRect(bx, by, Math.min(3, bw), bh);

		const label = clip.name || `#${clip.source}`;
		if (bw > 26 && bh >= 12) {
			ctx.save();
			ctx.beginPath();
			ctx.rect(bx + 6, by, bw - 8, bh);
			ctx.clip();
			ctx.fillStyle = '#e6e6e6';
			ctx.fillText(label, bx + 7, by + bh / 2);
			ctx.restore();
		}
	}
	ctx.restore();
}
