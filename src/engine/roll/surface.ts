/**
 * The roll's public surface: its measured extent, its visible window and the moves the app may ask for.
 *
 * The canvas owns its camera — `scrollX`/`scrollY` and the zoom it draws with — so the app never keeps
 * a second one. These methods are the whole contract around that ownership: a caller reads the window
 * and the size from the surface and writes the window and the scale back through it, which is why a
 * fit or a zoom command can only ever move the canvas that is actually mounted.
 *
 * The session values the surface cannot own are pushed in instead of derived here: `setContentStart`
 * carries the document's floor (so the camera can show ticks left of zero), `setFollow` carries the
 * transport's follow switch and `setSoloedLayers` mirrors the app's solo set onto the panel rows and
 * the mute mask. The surface never writes any of them itself.
 *
 * The methods are mixed onto `Roll` by `roll.ts`; each declares `this: Roll` for the same reason the
 * other mixins do, so a body reads the same fields and the same numbers as the painter.
 */

import type { Roll } from './roll';
import type { Timebase } from '@/core/music';
import { clipSpot, spotBounds, type HintSpot } from './hints';

/** Canvas extent in CSS pixels, measured from the mounted container. */
export interface SurfaceSize {
	width: number;
	height: number;
}

/** The slice of the document the drawing area shows, in document units. */
export interface RollWindow {
	/** Fractional tick at the left edge of the drawing area. */
	leftTick: number;
	/** Fractional row at the top edge; rows are layers and lane rows in paint order. */
	topRow: number;
	/** Ticks across the drawing area at the current scale. */
	ticks: number;
	/** Rows down the drawing area at the current scale. */
	rows: number;
}

/** The write half of `RollWindow`: the spans follow the scale, so a caller only scrolls. */
export type RollWindowTarget = Partial<Pick<RollWindow, 'leftTick' | 'topRow'>>;

/** A window move smaller than this is invisible, so it is not a repaint. */
const SUB_PIXEL = 0.5;

/** The smallest scale a fit may choose: below it a row is a smear, so the song is scrolled instead. */
const FIT_FLOOR = 0.5;

/** The value when it is a real number, otherwise the one already in place. */
function finiteOr(value: number | undefined, fallback: number): number {
	return value !== undefined && Number.isFinite(value) ? value : fallback;
}

/** Camera and session methods of `Roll`. */
export const rollSurfaceMethods = {
	/** Measured CSS extent of the canvas, as the last layout pass reported it. */
	size(this: Roll): SurfaceSize {
		return { width: this.displayWidth, height: this.displayHeight };
	},

	/** The window on screen now, derived from the scroll and the measured size. */
	getWindow(this: Roll): RollWindow {
		const cellW = this._cfg.cellW * this._zoomX();
		const cellH = this._cfg.cellH * this._zoomY();
		const width = Math.max(0, this.displayWidth - this._editOriginX());
		const height = this._visibleEditHeight();
		return {
			leftTick: cellW > 0 ? this.scrollX / cellW : 0,
			topRow: cellH > 0 ? this.scrollY / cellH : 0,
			ticks: cellW > 0 ? width / cellW : 0,
			rows: cellH > 0 ? height / cellH : 0,
		};
	},

	/**
	 * Scrolls the window to a left tick and/or top row, clamped by the same limits a drag respects.
	 *
	 * A left tick left of zero is a place in the document's negative region, not a mistake: only the
	 * camera's own `[startTick, max]` range limits it. A move that lands on the pixel already drawn is
	 * dropped, so a follower may ask every frame without forcing a full repaint; the spans stay
	 * whatever the current scale makes them.
	 */
	setWindow(this: Roll, next: RollWindowTarget): void {
		const current = this.getWindow();
		const leftTick = finiteOr(next.leftTick, current.leftTick);
		const topRow = finiteOr(next.topRow, current.topRow);
		const scrollX = leftTick * this._cfg.cellW * this._zoomX();
		const scrollY = topRow * this._cfg.cellH * this._zoomY();
		if (Math.abs(scrollX - this.scrollX) < SUB_PIXEL && Math.abs(scrollY - this.scrollY) < SUB_PIXEL) {
			return;
		}
		this.scrollX = scrollX;
		this.scrollY = scrollY;
		this._clampScrollX();
		this._clampScrollY();
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/**
	 * Pushes the document's floor: zero, or the earliest negative tick its notes or loop occupy.
	 *
	 * The camera's left limit follows it, so a view already parked left of the new floor is pulled back
	 * into the legal range and repainted once. The mount pushes it beside `totalTicks`, which stays the
	 * length above this floor.
	 */
	setContentStart(this: Roll, tick: number): void {
		const next = Number.isFinite(tick) ? Math.min(0, tick) : 0;
		if (next === this.startTick) return;
		this.startTick = next;
		this._clampScrollX();
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/** Carries the document's bar grid, so the grid and the ruler divide a bar by its own beats. */
	setTimebase(this: Roll, timebase: Timebase): void {
		if (this.timebase && this.timebase.ticksPerBar === timebase.ticksPerBar) return;
		this.timebase = timebase;
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/** Multiplies the scale by a factor around the centre of the drawing area, inside the roll's limits. */
	/** Moves the scale one stop in or out around the centre of the drawing area. */
	zoomStep(this: Roll, direction: 1 | -1): void {
		const centreX = this._editOriginX() + Math.max(0, this.displayWidth - this._editOriginX()) / 2;
		const centreY = this._editOriginY() + this._visibleEditHeight() / 2;
		this.stepZoom(direction, centreX, centreY);
	},

	/**
	 * Resets the view to the home scale: the default zoom, the document floor on the left, the first row on top.
	 *
	 * Opening a document must never choose a scale for the user. A true fit on a long song shrinks the
	 * cells until a layer row is a few pixels tall, so the home view keeps the readable default and
	 * lets the user zoom out on purpose.
	 */
	resetView(this: Roll): void {
		const startTick = Number.isFinite(this.startTick) ? Math.min(0, this.startTick) : 0;
		this.setZoom(this._cfg.defaultZoom);
		this.setWindow({ leftTick: startTick, topRow: 0 });
	},

	/**
	 * Frames the document: its length across and every row down, at one scale both axes can hold.
	 *
	 * The roll's two axes share the overall zoom, so a fit takes the smaller of the two fits and pins
	 * the window to the document's floor — the left edge of the negative region when the song has one —
	 * and to its first row. The scale never drops below a readable floor: below that a song is framed
	 * by scrolling, not by shrinking every cell to a smear.
	 */
	fitContent(this: Roll): void {
		const editWidth = Math.max(0, this.displayWidth - this._editOriginX());
		const editHeight = this._visibleEditHeight();
		if (!(editWidth > 0) || !(editHeight > 0)) return;
		const startTick = Number.isFinite(this.startTick) ? Math.min(0, this.startTick) : 0;
		const ticks = Math.max(1, this.totalTicks - startTick);
		const rows = Math.max(1, this._rowCount());
		const scale = Math.max(FIT_FLOOR, Math.min(
			1,
			editWidth / (ticks * this._cfg.cellW),
			editHeight / (rows * this._cfg.cellH),
		));
		this.setZoom(scale);
		this.setWindow({ leftTick: startTick, topRow: 0 });
	},

	/** Viewport rectangle of the selected notes, or `null` when nothing selected is on screen. */
	focusSpot(this: Roll): HintSpot | null {
		const cellW = this._cfg.cellW * this._zoomX();
		const cellH = this._cfg.cellH * this._zoomY();
		if (!(cellW > 0) || !(cellH > 0)) return null;
		const bounds = this.canvas.getBoundingClientRect();
		const clip: HintSpot = {
			left: bounds.left + this._currentPanelWidth,
			top: bounds.top + this._editOriginY(),
			width: Math.max(0, bounds.width - this._currentPanelWidth),
			height: Math.max(0, bounds.height - this._editOriginY()),
		};
		const spots: HintSpot[] = [];
		for (const note of this.notes) {
			if (!note.id || !this.selectedNotes[note.id]) continue;
			spots.push({
				left: bounds.left + this._tickToScreen(note.tick),
				top: bounds.top + this._layerToScreen(note.layer),
				width: cellW,
				height: cellH,
			});
		}
		const box = spotBounds(spots);
		return box ? clipSpot(box, clip) : null;
	},

	/** Sets whether the frame hook keeps the playhead in view; the transport's follow preference lands here. */
	setFollow(this: Roll, on: boolean): void {
		this.followProgress = on;
	},

	/**
	 * Mirrors the session's soloed rows onto the panel and the mute mask; the app owns the set.
	 *
	 * A row that changes is the only reason to repaint, and the static layer holds the mute mask, so a
	 * song or solo change costs one rebuild.
	 */
	setSoloedLayers(this: Roll, layers: readonly number[]): void {
		const soloed = new Set(layers);
		for (const layer of layers) {
			const span = Math.max(1, Math.floor(this.getTrackInfo(layer).span ?? 1));
			for (let offset = 0; offset < span; offset++) soloed.add(layer + offset);
		}
		let changed = false;
		for (let layer = 0; layer < this.trackCount; layer++) {
			const info = this.getTrackInfo(layer);
			const solo = soloed.has(layer);
			if (info.solo === solo) continue;
			this.trackInfo[layer] = { ...info, solo };
			changed = true;
		}
		if (!changed) return;
		this._staticLayerDirty = true;
		this._fullRedrawNeeded = true;
		this.render();
	},
};

/** Every method signature this module provides. */
export type RollSurfaceMethodSet = typeof rollSurfaceMethods;

/** The camera and session methods mixed onto `Roll`. */
export interface RollSurfaceMethods extends RollSurfaceMethodSet {}
