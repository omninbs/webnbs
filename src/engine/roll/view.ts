/**
 * Roll geometry: the document rows, the tick/layer ⇄ pixel conversions, and the scroll limits that
 * clamp them.
 *
 * The canvas mixes three coordinate systems — a tick/layer document, an interleaved row list (NBS
 * tracks plus lyric and audio lanes) and screen pixels. A row number stops being a layer number as
 * soon as a lane may sit between two tracks, so the row layout here is the one source of row
 * numbers, and the conversions live beside it so a painter, a hit test and a gesture can never
 * disagree about which cell a pixel is over.
 *
 * The methods are the legacy prototype methods, mixed onto `Roll` in `roll.ts`; the arithmetic and
 * the constants are unchanged, including the one extra screen of horizontal scroll margin. The
 * timeline bar, the panel frames and the zoom are composed from `view-chrome` and re-exported
 * below, so the rest of the app still imports `./view`.
 */

import type { Roll } from './roll';
import { rollChromeMethods } from './view-chrome';

export type {
	BandRect,
	TimelineMapMode,
	TimelinePosition,
} from './view-chrome';

// ============ Row model types ============
/** Lyric lane (an extra lane): drawn below NBS track `after`, with -1 meaning above every track. */
export interface LyricLane {
	id: string;
	name: string;
	after?: number | null;
}

/** Audio lane (an extra lane): same mechanism as lyric lanes, its row holds audio clips. */
export interface AudioLane {
	id: string;
	name: string;
	after?: number | null;
	volume?: number;
	muted?: boolean;
}

/** Externally injected audio waveform sources; only references are held and the Roll never owns a buffer. */
export interface AudioBufferEntry {
	name?: string;
	buffer: AudioBuffer;
	duration: number;
}

/** Audio buffer table, keyed by bufferId. */
export type AudioBufferMap = Record<string, AudioBufferEntry>;

/** Audio clip (a snapshot of external data; a drag mutates the fields directly and commits through a callback). */
export interface AudioClip {
	id: string;
	lane: number;
	tick: number;
	dur: number;
	offsetSec?: number;
	bufferId?: string;
	gain?: number;
	name?: string;
	missing?: boolean;
}

/** Lyric clip (fixed duration, always >= 1 tick). */
export interface LyricClip {
	id: string;
	tick: number;
	text: string;
	duration: number;
	lane: number;
}

/** One interleaved row: NBS track / lyric lane / audio lane. */
export type RowItem =
	| { type: 'track'; layer: number }
	| { type: 'lyric'; lane: number }
	| { type: 'audio'; lane: number };

/** Row layout: `rows` is the paint order, and the three index tables map layer / lyric lane / audio lane to row numbers. */
export interface RowLayout {
	rows: RowItem[];
	trackRow: number[];
	lyricRow: number[];
	audioRow: number[];
}

/** Vertical extent of one row: top edge and height (the row inset is already included). */
export interface RowRect {
	top: number;
	h: number;
}

/** Track reorder animation state: `off` / `target` are keyed by row number. */
export interface TrackAnimState {
	off: Record<number, number>;
	target: Record<number, number>;
	raf: number | null;
	active: boolean;
}

/**
 * Camera, layout and zoom methods of `Roll`.
 *
 * Each method declares `this: Roll` because it is mixed onto the prototype: the body is the legacy
 * body with `this._x` intact, so the caller sees the same fields and the same numbers.
 */
export const rollViewMethods = {
	// ============ Horizontal scrolling ============
	/** Max scrollX: the whole document width (the negative extent included) − visible width, plus one extra screen of margin so the end of the content can be scrolled past. */
	_getMaxScrollX(this: Roll): number {
		const cellW = this._cfg ? this._cfg.cellW * this._zoomX() : 16;
		const startTick = Number.isFinite(this.startTick) ? Math.min(0, this.startTick) : 0;
		const contentWidth = Math.max(0, (this.totalTicks - startTick) * cellW);
		// The visible area uses the side panel width, matching the origin of _tickToScreen
		const editWidth = Math.max(0, this.displayWidth - this._editOriginX());
		if (contentWidth <= editWidth) return 0;
		const extraMargin = editWidth;
		return Math.max(0, contentWidth - editWidth + extraMargin);
	},

	/**
	 * Least scrollX: the document's floor minus one screen of lead-in.
	 *
	 * Negative time is only reachable if there is somewhere left of zero to scroll to, so the camera
	 * always allows one viewport of empty space before the document's first tick. A note drawn there
	 * moves the floor itself: `contentStart` then includes it, and the lead-in moves with it.
	 */
	_getMinScrollX(this: Roll): number {
		const cellW = this._cfg ? this._cfg.cellW * this._zoomX() : 16;
		const startTick = Number.isFinite(this.startTick) ? Math.min(0, this.startTick) : 0;
		const editWidth = Math.max(0, this.displayWidth - this._editOriginX());
		return (startTick - editWidth / cellW) * cellW;
	},

	/** Clamps scrollX to [minScrollX, maxScrollX]; must run after a zoom, timeline or canvas size change. */
	_clampScrollX(this: Roll): void {
		if (!Number.isFinite(this.scrollX)) this.scrollX = 0;
		this.scrollX = Math.max(this._getMinScrollX(), Math.min(this._getMaxScrollX(), this.scrollX));
	},

	/** Vertical scroll range: content height minus the edit area height, so neither the first nor the last row can leave the view. */
	_getMaxScrollY(this: Roll): number {
		const cellH = this._cfg ? this._cfg.cellH * this._zoomY() : 16;
		const contentHeight = Math.max(0, this._rowCount() * cellH);
		return Math.max(0, contentHeight - this._visibleEditHeight());
	},

	/** Clamps scrollY back to [0, maxScrollY]; the top is always the first layer's upper edge. */
	_clampScrollY(this: Roll): void {
		if (!Number.isFinite(this.scrollY)) this.scrollY = 0;
		this.scrollY = Math.max(0, Math.min(this._getMaxScrollY(), this.scrollY));
	},

	/** Visible height of the edit area (canvas height minus the timeline bar). */
	_visibleEditHeight(this: Roll): number {
		return Math.max(0, this.displayHeight - this._editOriginY());
	},

	/**
	 * Top navigator: scrolls the view by the x ratio (pages left/right).
	 *
	 * With `animate = true` a quick easing smooths the jump (a click); with false the view follows the
	 * pointer directly (a drag).
	 */
	_scrollFromSliderX(this: Roll, x: number, animate: boolean): void {
		const scale = this._cfg.cellW * this._zoomX();
		const target = this._progressXToTick(x) * scale + this._editOriginX();
		const clamped = Math.max(this._getMinScrollX(), Math.min(this._getMaxScrollX(), target));
		if (animate) {
			this._animateScrollTo(clamped);
			return;
		}
		this._cancelScrollAnim();
		this.scrollX = clamped;
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/** Smoothly scrolls to the target scrollX (easeOutCubic, 120~260ms, a little longer for longer distances). */
	_animateScrollTo(this: Roll, target: number): void {
		const minScroll = this._getMinScrollX();
		const maxScroll = this._getMaxScrollX();
		if (!Number.isFinite(target)) return;
		let destination = target;
		if (destination < minScroll) destination = minScroll;
		if (destination > maxScroll) destination = maxScroll;
		this._cancelScrollAnim();
		const from = this.scrollX;
		const dist = destination - from;
		if (Math.abs(dist) < 0.5) {
			this.scrollX = destination;
			this._fullRedrawNeeded = true;
			this.requestRender();
			return;
		}
		const startTime = performance.now();
		const dur = Math.min(260, Math.max(120, Math.abs(dist) * 0.45));
		const step = (now: number): void => {
			const t = Math.min(1, (now - startTime) / dur);
			const e = 1 - Math.pow(1 - t, 3);
			this.scrollX = from + dist * e;
			this._fullRedrawNeeded = true;
			this.render();
			if (t < 1) {
				this._scrollAnimRAF = requestAnimationFrame(step);
			} else {
				this._scrollAnimRAF = null;
				this.scrollX = destination;
				this._fullRedrawNeeded = true;
				this.render();
			}
		};
		this._scrollAnimRAF = requestAnimationFrame(step);
	},

	/** Cancels the scroll easing in flight. */
	_cancelScrollAnim(this: Roll): void {
		if (this._scrollAnimRAF) {
			cancelAnimationFrame(this._scrollAnimRAF);
			this._scrollAnimRAF = null;
		}
	},

	// ============ Coordinate conversions ============
	/** Left origin of the edit area: the track panel width. */
	_editOriginX(this: Roll): number {
		return this._currentPanelWidth;
	},

	/** Top origin of the edit area: the timeline height. */
	_editOriginY(this: Roll): number {
		return this._cfg.timelineHeight;
	},

	/** x → tick (rounded down). */
	_screenToTick(this: Roll, screenX: number): number {
		return Math.floor((screenX - this._editOriginX() + this.scrollX) / (this._cfg.cellW * this._zoomX()));
	},

	/** x → tick (rounded to the nearest). */
	_screenToTickNearest(this: Roll, screenX: number): number {
		return Math.round((screenX - this._editOriginX() + this.scrollX) / (this._cfg.cellW * this._zoomX()));
	},

	/** x → tick (float, for smooth positions while dragging). */
	_screenToTickFloat(this: Roll, screenX: number): number {
		return (screenX - this._editOriginX() + this.scrollX) / (this._cfg.cellW * this._zoomX());
	},

	/** y → NBS track (layer); a lyric row or empty space returns -1 (no notes on lyric rows). */
	_screenToLayer(this: Roll, screenY: number): number {
		const row = this._rowAt(screenY);
		if (!Number.isFinite(row) || row < 0) return -1;
		const item = this._rowLayout().rows[row];
		if (!item || item.type !== 'track') return -1;
		return item.layer;
	},

	/** tick → screen x. */
	_tickToScreen(this: Roll, tick: number): number {
		return tick * this._cfg.cellW * this._zoomX() - this.scrollX + this._editOriginX();
	},

	/** Tick → x on the navigator: the bar spans the document from its floor to its end. */
	_progressTickToX(this: Roll, tick: number): number {
		const start = Number.isFinite(this.startTick) ? Math.min(0, this.startTick) : 0;
		const span = Math.max(1, this.totalTicks - start);
		return ((tick - start) / span) * this.displayWidth;
	},

	/** x on the navigator → tick, the inverse of `_progressTickToX`. */
	_progressXToTick(this: Roll, x: number): number {
		const start = Number.isFinite(this.startTick) ? Math.min(0, this.startTick) : 0;
		const span = Math.max(1, this.totalTicks - start);
		return start + (x / Math.max(1, this.displayWidth)) * span;
	},

	/** Row number of an NBS track (out of range falls to the first row / past all rows, which helps boundary painting). */
	_trackRowOrEdge(this: Roll, layer: number): number {
		const row = this._rowIndexOfTrack(layer);
		if (row >= 0) return row;
		return layer < 0 ? 0 : this._rowCount();
	},

	/** Raw base coordinate of a track row (without the track reorder animation offset; used for hit tests / DOM placement / drop indicators). */
	_layerBaseY(this: Roll, layer: number): number {
		return this._rowY(this._trackRowOrEdge(layer));
	},

	/** Track reorder animation: the current vertical animation offset of this NBS track (0 when idle). */
	_trackOffsetOf(this: Roll, layer: number): number {
		return this._rowOffsetOf(this._trackRowOrEdge(layer));
	},

	/** layer → screen y; a float layer is supported (during a drag preview the integer part locates the row and the fraction offsets by row height). */
	_layerToScreen(this: Roll, layer: number): number {
		const baseLayer = Math.floor(layer);
		const frac = layer - baseLayer;
		const row = this._trackRowOrEdge(baseLayer);
		return this._rowY(row) + this._rowOffsetOf(row) + frac * this._cfg.cellH * this._zoomY();
	},

	// ============ Row model: NBS tracks + lyric lanes + audio lanes (interleaved) ============
	/**
	 * Injects the lyric lane list.
	 *
	 * The argument is a snapshot of app state, so it is copied into lightweight objects first and then
	 * diffed; a repaint only happens on a real change, keeping every frame of synchronisation from
	 * triggering a full redraw.
	 */
	setLyricLanes(this: Roll, lanes: LyricLane[] | null | undefined): void {
		const list: LyricLane[] = [];
		if (Array.isArray(lanes)) {
			for (const lane of lanes) {
				const src = lane || ({} as LyricLane);
				list.push({ id: src.id, name: src.name, after: src.after });
			}
		}
		let changed = list.length !== (this.lyricLanes ? this.lyricLanes.length : 0);
		if (!changed && this.lyricLanes) {
			for (let i = 0; i < list.length; i++) {
				const a = list[i] || ({} as LyricLane);
				const b = this.lyricLanes[i] || ({} as LyricLane);
				if (a.id !== b.id || a.name !== b.name || a.after !== b.after) {
					changed = true;
					break;
				}
			}
		}
		this.lyricLanes = list;
		this._rowLayoutSig = null;
		if (!changed) return;
		if (this.lyricSelectedId != null) {
			let still = false;
			for (const clip of this.lyricTicks) {
				if (clip.id === this.lyricSelectedId) {
					still = true;
					break;
				}
			}
			if (!still) this.lyricSelectedId = null;
		}
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/** Number of lyric lanes. */
	_lyricLaneCount(this: Roll): number {
		return this.lyricLanes && this.lyricLanes.length ? this.lyricLanes.length : 0;
	},

	/** Insertion position of a lyric lane (below which NBS track, -1 = topmost), clamped to the current track count. */
	_lyricAfterOf(this: Roll, lane: number): number {
		const trackCount = Math.max(0, this.trackCount | 0);
		const src = this.lyricLanes ? this.lyricLanes[lane] : null;
		const raw = src && src.after != null ? Number(src.after) : -1;
		let after = Number.isFinite(raw) ? Math.trunc(raw) : trackCount - 1;
		if (after < -1) after = trackCount - 1;
		if (after > trackCount - 1) after = trackCount - 1;
		if (after < -1) after = -1;
		return after;
	},

	/**
	 * Row layout (with a signature cache).
	 *
	 * The rows are the interleaved list of NBS track rows, lyric rows and audio rows; inside one after
	 * bucket the order is NBS track row → lyric row → audio row. Because a lyric row can sit between any
	 * two NBS tracks, a row number is no longer a layer, so every row-number conversion must go through
	 * here.
	 */
	_rowLayout(this: Roll): RowLayout {
		const trackCount = Math.max(0, this.trackCount | 0);
		const lanes = this.lyricLanes || [];
		const audioLanes = this.audioLanes || [];
		let sig = trackCount + '|';
		for (let s = 0; s < lanes.length; s++) {
			sig += (lanes[s].id || '') + '@' + this._lyricAfterOf(s) + ',';
		}
		for (let sa = 0; sa < audioLanes.length; sa++) {
			sig += 'A' + (audioLanes[sa].id || '') + '@' + this._audioAfterOf(sa) + ',';
		}
		if (this._rowLayoutSig === sig && this._rowLayoutCache) return this._rowLayoutCache;

		const buckets: Record<number, number[]> = {};
		for (let i = 0; i < lanes.length; i++) {
			const after = this._lyricAfterOf(i);
			if (!buckets[after]) buckets[after] = [];
			buckets[after].push(i);
		}
		const audioBuckets: Record<number, number[]> = {};
		for (let ia = 0; ia < audioLanes.length; ia++) {
			const after = this._audioAfterOf(ia);
			if (!audioBuckets[after]) audioBuckets[after] = [];
			audioBuckets[after].push(ia);
		}

		const rows: RowItem[] = [];
		const trackRow: number[] = [];
		const lyricRow: number[] = [];
		const audioRow: number[] = [];
		const pushLyricBucket = (key: number): void => {
			const arr = buckets[key];
			if (!arr) return;
			for (const lane of arr) {
				lyricRow[lane] = rows.length;
				rows.push({ type: 'lyric', lane: lane });
			}
		};
		const pushAudioBucket = (key: number): void => {
			const arr = audioBuckets[key];
			if (!arr) return;
			for (const lane of arr) {
				audioRow[lane] = rows.length;
				rows.push({ type: 'audio', lane: lane });
			}
		};

		pushLyricBucket(-1);
		pushAudioBucket(-1);
		for (let layer = 0; layer < trackCount; layer++) {
			trackRow[layer] = rows.length;
			rows.push({ type: 'track', layer: layer });
			pushLyricBucket(layer);
			pushAudioBucket(layer);
		}

		const layout: RowLayout = { rows: rows, trackRow: trackRow, lyricRow: lyricRow, audioRow: audioRow };
		this._rowLayoutSig = sig;
		this._rowLayoutCache = layout;
		return layout;
	},

	/** Row number of an NBS track (-1 when not found). */
	_rowIndexOfTrack(this: Roll, layer: number): number {
		const row = this._rowLayout().trackRow[layer];
		return Number.isFinite(row) ? row : -1;
	},

	/** Row number of a lyric lane (-1 when not found). */
	_rowIndexOfLyric(this: Roll, lane: number): number {
		const row = this._rowLayout().lyricRow[lane];
		return Number.isFinite(row) ? row : -1;
	},

	/** Total row count. */
	_rowCount(this: Roll): number {
		return this._rowLayout().rows.length;
	},

	/** Top y of a row (row is an index into `_rowLayout().rows` and no longer a layer). */
	_rowY(this: Roll, row: number): number {
		return row * this._cfg.cellH * this._zoomY() - this.scrollY + this._editOriginY();
	},

	/** Track reorder animation: the vertical animation offset of this row (keyed by row number, 0 when idle). */
	_rowOffsetOf(this: Roll, row: number): number {
		if (!this._trackAnim || !this._trackAnim.off) return 0;
		return this._trackAnim.off[row] || 0;
	},

	/** Screen y of a row (including the track reorder animation offset). */
	_rowScreenY(this: Roll, row: number): number {
		return this._rowY(row) + this._rowOffsetOf(row);
	},

	/** Screen y of a lyric lane row (including the animation offset); a missing lane falls past all rows. */
	_lyricRowScreenY(this: Roll, lane: number): number {
		const row = this._rowIndexOfLyric(lane);
		if (row < 0) return this._rowY(this._rowCount());
		return this._rowScreenY(row);
	},

	/** Which row the y coordinate lands on (may be out of range; the caller decides). */
	_rowAt(this: Roll, y: number): number {
		const cellH = this._cfg.cellH * this._zoomY();
		if (!(cellH > 0)) return 0;
		return Math.floor((y - this._editOriginY() + this.scrollY) / cellH);
	},

	/** Row number of a lyric lane (-1 when not found). */
	_lyricRow(this: Roll, lane: number): number {
		return this._rowIndexOfLyric(lane);
	},

	/** Lyric lane index under y; -1 when the row is not a lyric row. */
	_lyricLaneAtY(this: Roll, y: number): number {
		const row = this._rowAt(y);
		const item = this._rowLayout().rows[row];
		if (!item || item.type !== 'lyric') return -1;
		return item.lane;
	},

	/** Lyric lane index closest to y (vertical snapping while dragging lyric clips). */
	_screenToLyricLaneFloat(this: Roll, y: number): number {
		if (this._lyricLaneCount() <= 0) return 0;
		const cellH = this._cfg.cellH * this._zoomY();
		if (!(cellH > 0)) return 0;
		const fRow = (y - this._editOriginY() + this.scrollY) / cellH;
		const layout = this._rowLayout();
		let bestLane = 0;
		let bestDist = Infinity;
		for (let i = 0; i < layout.rows.length; i++) {
			const item = layout.rows[i];
			if (item.type !== 'lyric') continue;
			const d = Math.abs(i + 0.5 - fRow);
			if (d < bestDist) {
				bestDist = d;
				bestLane = item.lane;
			}
		}
		return bestLane;
	},

	/** Vertical extent of a lyric lane row (same height as an NBS track row, with a small inset above and below the clip; includes the animation offset). */
	_lyricRowRect(this: Roll, lane: number): RowRect {
		const cellH = this._cfg.cellH * this._zoomY();
		const pad = Math.min(3, cellH * 0.12);
		return { top: this._lyricRowScreenY(lane) + pad, h: Math.max(4, cellH - pad * 2) };
	},

	// ============ Audio lanes (same mechanism as lyric lanes, the row holds audio clips) ============
	/** Injects the audio lane list (external data, copied into a read-only snapshot and then diffed). */
	setAudioLanes(this: Roll, lanes: AudioLane[] | null | undefined): void {
		const list: AudioLane[] = [];
		if (Array.isArray(lanes)) {
			for (const lane of lanes) {
				const src = lane || ({} as AudioLane);
				list.push({ id: src.id, name: src.name, after: src.after, volume: src.volume, muted: src.muted });
			}
		}
		let changed = list.length !== (this.audioLanes ? this.audioLanes.length : 0);
		if (!changed && this.audioLanes) {
			for (let i = 0; i < list.length; i++) {
				const a = list[i] || ({} as AudioLane);
				const b = this.audioLanes[i] || ({} as AudioLane);
				if (a.id !== b.id || a.name !== b.name || a.after !== b.after
					|| a.volume !== b.volume || a.muted !== b.muted) {
					changed = true;
					break;
				}
			}
		}
		this.audioLanes = list;
		this._rowLayoutSig = null;
		if (!changed) return;
		if (this.audioSelectedId != null) {
			let still = false;
			for (const clip of this.audioClips) {
				if (clip.id === this.audioSelectedId) {
					still = true;
					break;
				}
			}
			if (!still) this.audioSelectedId = null;
		}
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/**
	 * Injects the audio waveform source table `{ id: { name, buffer, duration } }`.
	 *
	 * The waveform cache is only dropped when the reference itself is replaced; buffers added to the same
	 * object keep their existing peaks, so every track edit does not recompute every waveform.
	 */
	setAudioBuffers(this: Roll, map: AudioBufferMap | null | undefined): void {
		const next = map || null;
		const changed = this.audioBuffers !== next;
		this.audioBuffers = next;
		if (changed) {
			this._audioPeaks = {};
			this._wavePeaks = {};
		}
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/** Number of audio lanes. */
	_audioLaneCount(this: Roll): number {
		return this.audioLanes && this.audioLanes.length ? this.audioLanes.length : 0;
	},

	/** Insertion position of an audio lane (below which NBS track, -1 = topmost), clamped to the current track count. */
	_audioAfterOf(this: Roll, lane: number): number {
		const trackCount = Math.max(0, this.trackCount | 0);
		const src = this.audioLanes ? this.audioLanes[lane] : null;
		const raw = src && src.after != null ? Number(src.after) : -1;
		let after = Number.isFinite(raw) ? Math.trunc(raw) : trackCount - 1;
		if (after < -1) after = trackCount - 1;
		if (after > trackCount - 1) after = trackCount - 1;
		if (after < -1) after = -1;
		return after;
	},

	/** Row number of an audio lane (-1 when not found). */
	_rowIndexOfAudio(this: Roll, lane: number): number {
		const row = this._rowLayout().audioRow[lane];
		return Number.isFinite(row) ? row : -1;
	},

	/** Screen y of an audio lane row (including the animation offset); a missing lane falls past all rows. */
	_audioRowScreenY(this: Roll, lane: number): number {
		const row = this._rowIndexOfAudio(lane);
		if (row < 0) return this._rowY(this._rowCount());
		return this._rowScreenY(row);
	},

	/** Audio lane index under y; -1 when the row is not an audio row. */
	_audioLaneAtY(this: Roll, y: number): number {
		const row = this._rowAt(y);
		const item = this._rowLayout().rows[row];
		if (!item || item.type !== 'audio') return -1;
		return item.lane;
	},

	/** Audio lane index closest to y (vertical snapping while dragging audio clips). */
	_screenToAudioLaneFloat(this: Roll, y: number): number {
		if (this._audioLaneCount() <= 0) return 0;
		const cellH = this._cfg.cellH * this._zoomY();
		if (!(cellH > 0)) return 0;
		const fRow = (y - this._editOriginY() + this.scrollY) / cellH;
		const layout = this._rowLayout();
		let bestLane = 0;
		let bestDist = Infinity;
		for (let i = 0; i < layout.rows.length; i++) {
			const item = layout.rows[i];
			if (item.type !== 'audio') continue;
			const d = Math.abs(i + 0.5 - fRow);
			if (d < bestDist) {
				bestDist = d;
				bestLane = item.lane;
			}
		}
		return bestLane;
	},

	/** Vertical extent of an audio lane row (same height as an NBS track row; includes the animation offset). */
	_audioRowRect(this: Roll, lane: number): RowRect {
		const cellH = this._cfg.cellH * this._zoomY();
		const pad = Math.min(3, cellH * 0.12);
		return { top: this._audioRowScreenY(lane) + pad, h: Math.max(4, cellH - pad * 2) };
	},

	...rollChromeMethods,
};

/** Camera/layout method signatures mixed onto `Roll`. */
export type RollViewMethods = typeof rollViewMethods;
