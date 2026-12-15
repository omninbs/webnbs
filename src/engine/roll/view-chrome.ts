/**
 * The roll's chrome and scale: the timeline bar, the panel frames and the zoom.
 *
 * Chrome is everything painted around the grid that the edit area is carved out of — the timeline
 * bar (progress bar plus ruler, at the top or mirrored to the bottom) and the track panel column.
 * Every band here is derived from a position and a height instead of being stored twice, so a
 * painter and a hit test cannot disagree about which zone a pixel is in, and the setters that only
 * change what a minimap draws sit with them.
 *
 * The scale those frames are measured in lives here too: the overall `zoom` and the per-axis
 * factors. The methods are mixed onto `Roll` through `view.ts` with the legacy bodies unchanged.
 */

import {
	RULER_BAR_HEIGHT,
	getTimelineBarHeight,
	getTimelineBarLevel,
	setTimelineBarLevel,
	type TimelineBarLevel,
} from './config';
import type { Roll } from './roll';

/** Top edge, bottom edge and height of one horizontal band (timeline bar / progress bar / ruler). */
export interface BandRect {
	top: number;
	bottom: number;
	height: number;
}

/** Timeline minimap vertical axis: 'pitch' by pitch / 'track' by track position. */
export type TimelineMapMode = 'pitch' | 'track';
/** Timeline bar position: 'top' (default) / 'bottom'. */
export type TimelinePosition = 'top' | 'bottom';

/** Discrete zoom ladder; both ends include a stop so stepping in and out retraces the scale exactly. */
export const ZOOM_STOPS: readonly number[] = [0.15, 0.2, 0.25, 0.33, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];

/** The next zoom stop beyond `scale` in `direction`, or `null` when no stop remains. */
export function nextZoomStop(scale: number, direction: 1 | -1): number | null {
	if (direction > 0) return ZOOM_STOPS.find((stop) => stop > scale + 1e-6) ?? null;
	for (let index = ZOOM_STOPS.length - 1; index >= 0; index -= 1) {
		const stop = ZOOM_STOPS[index];
		if (stop < scale - 1e-6) return stop;
	}
	return null;
}

/**
 * Timeline bar, frame metrics and zoom of `Roll`.
 *
 * Each method declares `this: Roll` because it is mixed onto the prototype: the body is the legacy
 * body with `this._x` intact, so a painter and a hit test measure the same band and lane.
 */
export const rollChromeMethods = {
	// ============ Timeline bar geometry (single source of truth for the top/bottom layout) ============
	/**
	 * Sets the "timeline bar view height": 'small' (default) / 'medium' / 'large'.
	 *
	 * A height change must go through setTimelinePosition so everything is recomputed together (_tlHeight /
	 * edit-area origin / lyric lane), otherwise the bottom layout keeps the top layout's height and the
	 * content ends up misaligned with the timeline bar.
	 */
	setTimelineBarHeight(this: Roll, level: TimelineBarLevel): void {
		setTimelineBarLevel(level);
		if (this._cfg) this._cfg.progressBarHeight = getTimelineBarHeight();
		this._lyricLaneBase = null;
		this.setTimelinePosition(this.timelineAtBottom ? 'bottom' : 'top');
	},

	/** Current "timeline bar view height" level. */
	getTimelineBarLevel(this: Roll): TimelineBarLevel {
		return getTimelineBarLevel();
	},

	/**
	 * Timeline bar position: 'top' (default) / 'bottom'.
	 *
	 * Bottom mode: the edit area starts at y=0 and the timeline bar is painted at the canvas bottom
	 * (ruler on top, progress bar below).
	 */
	setTimelinePosition(this: Roll, pos: TimelinePosition): void {
		const atBottom = pos === 'bottom';
		this.timelineAtBottom = atBottom;
		const tlHeight = getTimelineBarHeight() + RULER_BAR_HEIGHT;
		this._tlHeight = tlHeight;
		this._cfg.timelineHeight = atBottom ? 0 : tlHeight;
		this._baseTimelineHeight = atBottom ? 0 : tlHeight;
		this._lyricLaneBase = this._cfg.timelineHeight;
		this._applyLyricsLaneHeight();
		this._miniMapDirty = true;
		this._clampScrollX();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Timeline minimap vertical axis: 'pitch' by pitch / 'track' by track position. */
	setTimelineMapMode(this: Roll, mode: TimelineMapMode): void {
		this.timelineMapMode = mode === 'pitch' ? 'pitch' : 'track';
		this._miniMapDirty = true;
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Whole timeline bar region (progress bar + time ruler). */
	_timelineRect(this: Roll): BandRect {
		const tlHeight = this._tlHeight || (getTimelineBarHeight() + RULER_BAR_HEIGHT);
		// Bottom mode: the reserved height (piano keyboard) must not push the timeline bar off the canvas, so keep at least its own height
		const bottom = this.timelineAtBottom
			? Math.max(tlHeight, this.displayHeight - this._kbReserve)
			: tlHeight;
		return { top: bottom - tlHeight, bottom: bottom, height: tlHeight };
	},

	/** Progress bar (navigator / note minimap) region. */
	_progressBarRect(this: Roll): BandRect {
		const tl = this._timelineRect();
		let barH = Math.min(tl.height, this._cfg.progressBarHeight);
		if (!(barH > 0)) barH = tl.height;
		// Top layout: the progress bar hugs the timeline bar's top edge; bottom layout: its bottom edge (mirrored)
		const bottom = this.timelineAtBottom ? tl.bottom : barH;
		return { top: bottom - barH, bottom: bottom, height: barH };
	},

	/** Time ruler region (below the progress bar in top mode; above it in bottom mode, mirroring the layout). */
	_rulerRect(this: Roll): BandRect {
		const tl = this._timelineRect();
		const pb = this._progressBarRect();
		if (this.timelineAtBottom) {
			return { top: tl.top, bottom: pb.top, height: Math.max(0, pb.top - tl.top) };
		}
		return { top: pb.bottom, bottom: tl.bottom, height: Math.max(0, tl.bottom - pb.bottom) };
	},

	/** Top edge of the edit area (the part outside the timeline bar). */
	_editAreaTop(this: Roll): number {
		return this.timelineAtBottom ? 0 : this._timelineRect().bottom;
	},

	/** Bottom edge of the edit area (the part outside the timeline bar). */
	_editAreaBottom(this: Roll): number {
		return this.timelineAtBottom ? this._timelineRect().top : this.displayHeight;
	},

	/** Zone inside the timeline bar: 'progress' progress bar / 'ruler' time ruler / null edit area. */
	_timelineZoneAt(this: Roll, y: number): 'progress' | 'ruler' | null {
		const pb = this._progressBarRect();
		if (pb.height > 0 && y >= pb.top && y < pb.bottom) return 'progress';
		const rb = this._rulerRect();
		if (rb.height > 0 && y >= rb.top && y < rb.bottom) return 'ruler';
		return null;
	},

	/** Bottom reserve height: call with the keyboard height when the piano keyboard expands, 0 when it collapses. */
	setBottomReserve(this: Roll, h: number): void {
		const reserve = Math.max(0, Number(h) || 0);
		if (this._kbReserve === reserve) return;
		this._kbReserve = reserve;
		this._miniMapDirty = true;
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Syncs `_baseTimelineHeight` with the current mode: the lyric lane now uses plain rows, so the timeline bar is always just the ruler height. */
	_applyLyricsLaneHeight(this: Roll): void {
		if (!this._cfg) return;
		this._baseTimelineHeight = this._cfg.timelineHeight;
	},

	// ============ Zoom ============
	/** Horizontal zoom factor: the overall `zoom`. */
	_zoomX(this: Roll): number {
		// NBS mode removed per-axis horizontal zoom (zoomX is always 1), so only the overall zoom applies
		return this.zoom;
	},

	/** Vertical zoom factor: overall `zoom` × per-axis `zoomY`. */
	_zoomY(this: Roll): number {
		return this.zoom * (this.zoomY || 1);
	},

	/** Sets the overall zoom (0.15~4); when an anchor is given, the world point under it stays put. */
	setZoom(this: Roll, zoom: number, anchorX?: number, anchorY?: number): void {
		const newZoom = Math.max(ZOOM_STOPS[0], Math.min(ZOOM_STOPS[ZOOM_STOPS.length - 1], zoom));
		if (anchorX !== undefined && anchorY !== undefined) {
			const cellW = this._cfg.cellW;
			const cellH = this._cfg.cellH;
			const worldX = (anchorX - this._editOriginX() + this.scrollX) / (cellW * this._zoomX());
			const worldY = (anchorY - this._editOriginY() + this.scrollY) / (cellH * this._zoomY());
			this.zoom = newZoom;
			this.zoomX = 1;
			this.zoomY = 1;
			this.scrollX = worldX * cellW * this._zoomX() - anchorX + this._editOriginX();
			this.scrollY = worldY * cellH * this._zoomY() - anchorY + this._editOriginY();
			this._clampScrollX();
			this._clampScrollY();
		} else {
			this.zoom = newZoom;
			this.zoomX = 1;
			this.zoomY = 1;
			this._clampScrollX();
			this._clampScrollY();
		}
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/** Moves the overall zoom one stop along the ladder; false when the ladder has no next stop. */
	stepZoom(this: Roll, direction: 1 | -1, anchorX?: number, anchorY?: number): boolean {
		const next = nextZoomStop(this.zoom || 1, direction);
		if (next === null) return false;
		this.setZoom(next, anchorX, anchorY);
		return true;
	},

	/**
	 * Per-axis zoom: axis = 'x' horizontal / 'y' vertical.
	 *
	 * Horizontal zoom is gone, so Ctrl+wheel behaves like a plain wheel (overall zoom that keeps the
	 * pointer anchor).
	 */
	setZoomAxis(this: Roll, axis: 'x' | 'y', factor: number, anchorX?: number, anchorY?: number): void {
		if (!Number.isFinite(factor) || factor <= 0.05) return;
		const cellW = this._cfg.cellW;
		const cellH = this._cfg.cellH;
		if (axis === 'y') {
			const cy = anchorY !== undefined ? anchorY : this.displayHeight / 2;
			const wy = (cy - this._editOriginY() + this.scrollY) / Math.max(0.0001, cellH * this._zoomY());
			this.zoomY = Math.max(0.25, Math.min(4, (this.zoomY || 1) * factor));
			this.scrollY = wy * cellH * this._zoomY() - cy + this._editOriginY();
			this._clampScrollY();
		} else {
			// NBS mode: horizontal zoom is gone, so Ctrl+wheel behaves like a plain wheel (overall zoom keeping the pointer anchor)
			const cx = anchorX !== undefined
				? anchorX : (this._currentPanelWidth + (this.displayWidth - this._currentPanelWidth) / 2);
			const wx = (cx - this._editOriginX() + this.scrollX) / Math.max(0.0001, cellW * this._zoomX());
			this.zoom = Math.max(0.15, Math.min(4, (this.zoom || 1) * factor));
			this.scrollX = wx * cellW * this._zoomX() - cx + this._editOriginX();
			this._clampScrollX();
		}
		this._fullRedrawNeeded = true;
		// Coalesce high-frequency wheel events through RAF: a synchronous render would block the main thread while the wheel keeps turning
		this.requestRender();
	},

	/**
	 * Two-finger horizontal pinch (NBS mode): changes only the pixels per tick, keeping the row height.
	 *
	 * zoomY is adjusted in the opposite direction to cancel zoom's effect on the vertical cell height;
	 * during a free two-finger pinch the vertical axis is driven separately by `setZoomAxis('y')`, so the
	 * compensation is skipped when skipRowCompensation is true.
	 */
	_pinchZoomHorizontal(this: Roll, factor: number, anchorX?: number, anchorY?: number, skipRowCompensation?: boolean): void {
		if (!Number.isFinite(factor) || factor <= 0.05) return;
		const cellW = this._cfg.cellW;
		const cx = anchorX !== undefined
			? anchorX : (this._currentPanelWidth + (this.displayWidth - this._currentPanelWidth) / 2);
		const wx = (cx - this._editOriginX() + this.scrollX) / Math.max(0.0001, cellW * this._zoomX());
		const oldZoom = this.zoom || 1;
		const oldZoomY = this.zoomY || 1;
		const newZoom = Math.max(0.15, Math.min(4, oldZoom * factor));
		if (Math.abs(newZoom - oldZoom) < 1e-9) return;
		this.zoom = newZoom;
		if (!skipRowCompensation) {
			this.zoomY = Math.max(0.25, Math.min(4, oldZoomY * oldZoom / newZoom));
		}
		this.scrollX = wx * cellW * this._zoomX() - cx + this._editOriginX();
		this._clampScrollX();
		void anchorY;
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/** Resets the per-axis zoom. */
	resetZoomAxis(this: Roll): void {
		this.zoomX = 1;
		this.zoomY = 1;
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Current overall zoom. */
	getZoom(this: Roll): number {
		return this.zoom;
	},

	/** Scrolls so the given tick is centred; a tick left of zero centres too. */
	scrollToTick(this: Roll, tick: number): void {
		const centerX = this.displayWidth / 2;
		this.scrollX = tick * this._cfg.cellW * this._zoomX() + this._editOriginX() - centerX;
		this._clampScrollX();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Current screen x of the given tick. */
	getCurrentTickScreenX(this: Roll, tick: number): number {
		return tick * this._cfg.cellW * this._zoomX() - this.scrollX + this._editOriginX();
	},

	// ============ Panel width / collapse animation ============
	/** Computes the label panel width: wide enough for the longest group name, capped so the grid keeps its room. */
	_calculatePanelWidth(this: Roll): number {
		if (!this.panelVisible) return 0;
		const ctx = this.ctx;
		if (!ctx) return this._cfg.sidePanelWidth;
		ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
		let longestW = 0;
		if (this.panelLabels.length > 0) {
			for (const label of this.panelLabels) {
				const name = label.name || 'Track ' + label.track;
				longestW = Math.max(longestW, ctx.measureText(name).width);
			}
		} else {
			for (let layer = 0; layer < this.trackCount; layer++) {
				const info = this.getTrackInfo(layer);
				if (info.readOnly || info.continuation) continue;
				const name = info.name || 'Track ' + (layer + 1);
				longestW = Math.max(longestW, ctx.measureText(name).width);
			}
		}
		const minW = this._isDesktop ? 140 : 120;
		const maxW = this._isDesktop ? 480 : 240;
		return Math.max(minW, Math.min(maxW, Math.ceil(longestW) + 24));
	},

	/** Shows or hides the left track panel column; Track view hides it because the track is the page. */
	setPanelVisible(this: Roll, visible: boolean): void {
		if (this.panelVisible === visible) return;
		this.panelVisible = visible;
		this._panelAnimating = false;
		this._panelTargetWidth = visible ? this._calculatePanelWidth() : 0;
		this._currentPanelWidth = this._panelTargetWidth;
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Updates the panel width (called when the tracks change). */
	updatePanelWidth(this: Roll): void {
		if (this._panelAnimating) return;
		const newWidth = this._calculatePanelWidth();
		if (!this.panelVisible) {
			this._currentPanelWidth = 0;
			this._panelTargetWidth = 0;
		} else if (this._panelTargetWidth > 0) {
			this._currentPanelWidth = newWidth;
			this._panelTargetWidth = newWidth;
		}
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Collapses/expands the panel (animated, 250ms easeOutCubic). */
	setPanelCollapsed(this: Roll, collapsed: boolean): void {
		if (!this.panelVisible) return;
		if (collapsed && this._trackNameInput) {
			this._trackNameInput.remove();
			this._trackNameInput = null;
		}
		this._panelTargetWidth = collapsed ? 0 : this._calculatePanelWidth();
		if (!this._panelAnimating) {
			this._panelAnimating = true;
			this._panelAnimStart = Date.now();
			this._panelAnimStartWidth = this._currentPanelWidth;
			this._animatePanel();
		}
	},

	/** One panel width animation frame (250ms easeOutCubic). */
	_animatePanel(this: Roll): void {
		const elapsed = (Date.now() - this._panelAnimStart) / 250;
		if (elapsed >= 1) {
			this._currentPanelWidth = this._panelTargetWidth;
			this._panelAnimating = false;
		} else {
			const t = 1 - Math.pow(1 - elapsed, 3);
			const startW = this._panelAnimStartWidth || 134;
			this._currentPanelWidth = startW + (this._panelTargetWidth - startW) * t;
			requestAnimationFrame(() => this._animatePanel());
		}
		this._fullRedrawNeeded = true;
		this.render();
	},
};
