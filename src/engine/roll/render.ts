/**
 * The roll's frame pipeline: canvas backing store, adaptive render scale, layers and loops.
 *
 * The canvas is sized from its container (falling back to the last valid size while the container
 * is hidden), the device-pixel budget caps the scale, and the frame cost of playback tunes it
 * between 1 and that cap. Only this module reallocates the backing buffers, so nothing else has to
 * know that a resolution change clears the canvas.
 *
 * A frame is the legacy `render()` order — the cached background/grid/mute-mask layer is blitted,
 * the notes and the timeline bands follow, and the track panel covers both; the playhead lands on
 * the main canvas while playing and on the overlay canvas while paused. During playback the static
 * layer is painted straight into the main canvas instead of being rebuilt, because the view scrolls
 * every frame and a rebuild would draw the grid twice.
 *
 * The loops are the only place the roll asks for time of its own: a 30fps loop expires note and
 * track highlight animations, a display-rate loop redraws while the transport plays. Both exist only
 * for as long as their state does. Rebuilding the backing store is forbidden during a drag, and the
 * scale is only re-evaluated while the transport plays — the idle loop runs at 30fps and would read
 * as a slow frame. Layout is not recomputed here: `_setupCanvas` does that once, then defers to
 * `setTimelinePosition`, which would recurse through `render`.
 *
 * The methods are mixed onto `Roll` by `installRenderMethods`, exactly like `rollViewMethods`; one
 * pruner (`_processPlayHighlights`) stays on the class because `notes.ts` replaces it.
 */

import { RENDER_PIXEL_BUDGET, getConfig } from './config';
import { paintGrid, paintProgressBar, paintSelectionRect, paintTimeline } from './paint-grid';
import { paintNotes, paintPlaybackOverlay, paintPlayhead } from './paint-notes';
import { paintTrackPanel } from './paint-panel';
import type { NoteAnim, Roll } from './roll';

/** Input capability test: a touch phone in landscape must keep the mobile controls, so look at the pointer type rather than the width alone. */
export function detectDesktop(): boolean {
	const coarse = !!(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
	return !coarse && window.innerWidth >= 769;
}

export const rollRenderMethods = {
	// ============ Canvas setup ============
	/** Rebuilds the canvas backing store and render scale from the container size; keeps the last valid size while the container is hidden. */
	_setupCanvas(this: Roll): void {
		const container = this.canvas.parentElement;
		if (!container) return;
		const rect = container.getBoundingClientRect();
		const cs = window.getComputedStyle(container);
		// While the container is temporarily hidden (window switch / hidden tab), do not rebuild: the fallback
		// size would overwrite the valid one and every later paint and hit test would be misaligned
		if ((!(rect.width > 0) || !(rect.height > 0)) && this.displayWidth > 1 && this.displayHeight > 1) {
			return;
		}
		const padLeft = parseFloat(cs.paddingLeft) || 0;
		const padRight = parseFloat(cs.paddingRight) || 0;
		const padTop = parseFloat(cs.paddingTop) || 0;
		const padBottom = parseFloat(cs.paddingBottom) || 0;
		this.displayWidth = Math.max(1, (rect.width || 800) - padLeft - padRight);
		this.displayHeight = Math.max(1, (rect.height || 400) - padTop - padBottom);

		// Adaptive render scale: a device-pixel budget replaces a fixed DPR cap, so large screens / high DPR are downsampled
		// (the cap stays min(DPR,2); the budget is about 3.2e6 device pixels, below 1 the output looks visibly
		// blurry, hence the lower bound of 1)
		let maxDpr = Math.min(window.devicePixelRatio || 1, 2);
		const displayPx = Math.max(1, this.displayWidth * this.displayHeight);
		if (displayPx * maxDpr * maxDpr > RENDER_PIXEL_BUDGET) {
			maxDpr = Math.sqrt(RENDER_PIXEL_BUDGET / displayPx);
			if (maxDpr < 1) maxDpr = 1;
		}
		this._maxRenderScale = maxDpr;
		// Reset the cap when the layout size or DPR changes: shrinking the window must restore native resolution
		const anchor = this._scaleAnchor;
		const layoutChanged = !anchor || anchor.w !== this.displayWidth
			|| anchor.h !== this.displayHeight || anchor.dpr !== maxDpr;
		this._scaleAnchor = { w: this.displayWidth, h: this.displayHeight, dpr: maxDpr };
		// Keep the self-tuned (possibly lowered) scale while the size is unchanged; on a change go back to the cap and re-evaluate
		if (layoutChanged) this._renderScale = maxDpr;
		if (!(this._renderScale > 0) || this._renderScale > maxDpr) this._renderScale = maxDpr;

		if (!this._overlayCanvas) {
			this._overlayCanvas = document.createElement('canvas');
			this._overlayCanvas.setAttribute('aria-hidden', 'true');
			this._overlayCanvas.style.position = 'absolute';
			this._overlayCanvas.style.left = '0';
			this._overlayCanvas.style.top = '0';
			this._overlayCanvas.style.width = '100%';
			this._overlayCanvas.style.height = '100%';
			this._overlayCanvas.style.pointerEvents = 'none';
			this._overlayCanvas.style.zIndex = '2';
			container.appendChild(this._overlayCanvas);
		}
		this._resizeBackingStore();

		this._cfg = getConfig();
		if (this.zoom < 0.5) this.zoom = this._cfg.defaultZoom;
		// The height level / timeline position may have changed before this rebuild, so recompute the edit area
		// geometry as a whole (getConfig resets timelineHeight, so the top/bottom layout must be reapplied)
		this.setTimelinePosition(this.timelineAtBottom ? 'bottom' : 'top');
		this._miniMapDirty = true;

		const newIsDesktop = detectDesktop();
		if (newIsDesktop !== this._isDesktop) {
			this._isDesktop = newIsDesktop;
			const newPanelW = this.panelVisible ? this._cfg.sidePanelWidth : 0;
			this._panelTargetWidth = newPanelW;
			this._panelAnimStartWidth = newPanelW;
			this._currentPanelWidth = newPanelW;
		}
		if (!this.panelVisible) {
			this._panelTargetWidth = 0;
			this._panelAnimStartWidth = 0;
			this._currentPanelWidth = 0;
		}

		this._fullRedrawNeeded = true;
	},

	/**
	 * Rebuilds the main canvas and overlay backing stores at the current `_renderScale` and resets the coordinate scale.
	 *
	 * Self-tuning only goes through here and never recomputes the layout, so `setTimelinePosition` inside
	 * `_setupCanvas` cannot recurse into render; displayWidth/Height must already be valid and the overlay
	 * must already exist.
	 */
	_resizeBackingStore(this: Roll): void {
		const dpr = this._renderScale > 0 ? this._renderScale : 1;
		const cw = Math.max(1, Math.round(this.displayWidth * dpr));
		const ch = Math.max(1, Math.round(this.displayHeight * dpr));
		// Only reassign canvas.width/height when the pixel size really changed:
		// an assignment rebuilds the backing store (clear + reallocate), which is wasted work on repeated resizes
		if (this.canvas.width !== cw || this.canvas.height !== ch) {
			this.canvas.width = cw;
			this.canvas.height = ch;
		}
		this.canvas.style.width = this.displayWidth + 'px';
		this.canvas.style.height = this.displayHeight + 'px';

		// alpha:true keeps the canvas transparent so the container's CSS background / page background image shows through
		const newCtx = this.canvas.getContext('2d', { alpha: true });
		if (newCtx) this.ctx = newCtx;
		this.ctx.setTransform(1, 0, 0, 1, 0, 0);
		this.ctx.scale(dpr, dpr);

		if (this._overlayCanvas) {
			if (this._overlayCanvas.width !== cw || this._overlayCanvas.height !== ch) {
				this._overlayCanvas.width = cw;
				this._overlayCanvas.height = ch;
			}
			this._overlayCanvas.style.width = this.displayWidth + 'px';
			this._overlayCanvas.style.height = this.displayHeight + 'px';
			this._overlayCtx = this._overlayCanvas.getContext('2d', { alpha: true });
			if (this._overlayCtx) {
				this._overlayCtx.setTransform(1, 0, 0, 1, 0, 0);
				this._overlayCtx.scale(dpr, dpr);
			}
		}
		// Rebuild cooldown: shared by self-tuning and window resize, keeping rebuilds to at most about one per 2s
		this._lastScaleChangeAt = performance.now();
	},

	/**
	 * Whether a drag gesture is in progress (no canvas rebuild during a drag, to avoid dropped frames and
	 * corrupted pointer state).
	 *
	 * Covers every gesture: mouse drag, marquee, pan, track reorder, lyric/audio block drags; true means the
	 * render scale must not change this frame.
	 */
	_isDraggingGesture(this: Roll): boolean {
		return !!(this._mouseDown || this._isDraggingNote || this._isDraggingPlayhead
			|| this._isDraggingProgressBar || this._isTimelineDrag || this._isSelecting
			|| this._isPanning || this._isDraggingTrack || this._lyricDrag || this._audioDrag
			|| this._volumeKnobDrag || this._segDrag || this._segLyricDrag || this._segSeekDrag);
	},

	/**
	 * Applies a new render scale and rebuilds the backing store (1 is the lower bound, `_maxRenderScale` the upper).
	 *
	 * Returns early when the scale is unchanged, avoiding a pointless canvas clear; after a switch the frame
	 * samples are dropped so the next decision accumulates from scratch.
	 */
	_setRenderScale(this: Roll, scale: number): void {
		const maxScale = this._maxRenderScale > 0 ? this._maxRenderScale : 1;
		let next = scale;
		if (next > maxScale) next = maxScale;
		if (next < 1) next = 1;
		if (!(next > 0) || Math.abs(next - this._renderScale) < 0.001) return;
		this._renderScale = next;
		this._resizeBackingStore();
		this._fullRedrawNeeded = true;
		if (this._frameSamples) this._frameSamples.length = 0;
		this._fastFrameSince = 0;
		this._lastFrameSampleAt = 0;
	},

	/**
	 * Frame-cost self-tuning: a rolling average of the performance.now() delta between consecutive `render()` calls.
	 *
	 * The thresholds scale with the user's frame-rate cap: past 1.6x the budget drops one step, staying under
	 * 1.1x of it for about 1.5s raises one step; 2s cooldown plus a freeze while dragging; idle/background gaps
	 * (>200ms) are not sampled.
	 */
	_trackFrameCost(this: Roll): void {
		const now = performance.now();
		const last = this._lastFrameSampleAt;
		this._lastFrameSampleAt = now;
		const samples = this._frameSamples;
		// The animation loop is a fixed 30fps and would be misread as a slow frame, so the scale only adapts while playing
		if (!this.isPlaying) {
			samples.length = 0;
			this._fastFrameSince = 0;
			return;
		}
		if (!last) return;
		const dt = now - last;
		if (dt > 200) {
			samples.length = 0;
			this._fastFrameSince = 0;
			return;
		}
		samples.push(dt);
		if (samples.length > 30) samples.shift();
		if (samples.length < 15) return;

		let sum = 0;
		for (const sample of samples) sum += sample;
		const avg = sum / samples.length;
		const scale = this._renderScale > 0 ? this._renderScale : 1;
		const maxScale = this._maxRenderScale > 0 ? this._maxRenderScale : 1;
		const cooled = now - (this._lastScaleChangeAt || 0) >= 2000;
		const dragging = this._isDraggingGesture();
		const fpsLimit = this.renderFpsLimit || 60;
		const budget = 1000 / fpsLimit;

		// Slow frame: past 1.6x the budget, drop one step (0.25) at once, never below 1
		if (avg > budget * 1.6 && cooled && !dragging && scale > 1) {
			this._setRenderScale(Math.max(1, scale - 0.25));
			return;
		}
		// Fast frame: hold under 1.1x the budget for a while, then step back up towards the cap the current screen allows
		if (avg < budget * 1.1) {
			if (!this._fastFrameSince) this._fastFrameSince = now;
		} else {
			this._fastFrameSince = 0;
		}
		if (this._fastFrameSince && cooled && !dragging
			&& now - this._fastFrameSince >= 1500 && scale < maxScale - 0.001) {
			this._setRenderScale(Math.min(maxScale, scale + 0.25));
		}
	},

	// ============ Animation queue ============
	/** Drops place/delete animations that have finished. */
	_processNoteAnims(this: Roll): void {
		const now = performance.now();
		const alive: NoteAnim[] = [];
		for (const anim of this._noteAnims) {
			if (now - anim.startTime < anim.duration) alive.push(anim);
		}
		this._noteAnims = alive;
	},

	/** Whether any highlight is still running. */
	_hasActiveHighlights(this: Roll): boolean {
		return Object.keys(this._playHighlights).length > 0
			|| Object.keys(this._trackHighlights).length > 0;
	},

	/** 30fps animation loop: runs only while note animations / playback highlights are alive. */
	_startAnimLoop(this: Roll): void {
		if (this._animLoopRunning) return;
		this._animLoopRunning = true;
		let lastAnimFrame = 0;
		const step = (timestamp: number): void => {
			if (!this._animLoopRunning) return;
			// Throttle: at most 30fps (one render every 33ms)
			if (timestamp - lastAnimFrame < 33) {
				this._animLoopRAF = requestAnimationFrame(step);
				return;
			}
			lastAnimFrame = timestamp;
			this._processNoteAnims();
			this._processPlayHighlights();
			if (!this.isPlaying) this.render();
			if (this._noteAnims.length > 0 || this._hasActiveHighlights()) {
				this._animLoopRAF = requestAnimationFrame(step);
			} else {
				this._animLoopRunning = false;
				this._animLoopRAF = null;
			}
		};
		this._animLoopRAF = requestAnimationFrame(step);
	},

	/**
	 * Render loop while the transport plays.
	 *
	 * Position only changes on tick boundaries, but the playhead and the follow scroll must interpolate at the
	 * display rate, otherwise the picture steps forward at the tempo's rate. The loop exists only while
	 * playing and stops on pause, so it costs no frame once stopped.
	 */
	_startPlayLoop(this: Roll): void {
		if (this._playLoopRunning) return;
		this._playLoopRunning = true;
		const step = (): void => {
			if (!this._playLoopRunning) return;
			if (!this.isPlaying) {
				this._playLoopRunning = false;
				this._playLoopRAF = null;
				return;
			}
			if (!this._surfaceCovered()) this.render();
			this._playLoopRAF = requestAnimationFrame(step);
		};
		this._playLoopRAF = requestAnimationFrame(step);
	},

	_stopPlayLoop(this: Roll): void {
		this._playLoopRunning = false;
		if (this._playLoopRAF !== null) {
			cancelAnimationFrame(this._playLoopRAF);
			this._playLoopRAF = null;
		}
	},

	// ============ Overlay ============
	/** Shows/hides the playhead overlay; it is hidden during playback and the playhead is painted into the main canvas instead, saving one full-screen composite. */
	_setOverlayHidden(this: Roll, hidden: boolean): void {
		const next = !!hidden;
		if (this._overlayHidden === next) return;
		this._overlayHidden = next;
		if (this._overlayCanvas) {
			this._overlayCanvas.style.display = next ? 'none' : '';
		}
	},

	/**
	 * Repaints the playhead overlay.
	 *
	 * The overlay only carries the playhead and the progress marker; drawing them belongs to the playback
	 * indicator painters and is wired up by a later paint module. The call order and the show/hide contract
	 * stay unchanged here.
	 */
	redrawPlaybackOverlay(this: Roll): void {
		if (!this._overlayCtx) return;
		if (this._overlayHidden) {
			if (this.isPlaying) return;
			this._setOverlayHidden(false);
			this.requestRender();
			return;
		}
		paintPlaybackOverlay(this);
	},

	/** Playhead on the main canvas (drawn during playback). */
	_drawPlayhead(this: Roll): void {
		paintPlayhead(this);
	},

	// ============ Static layer ============
	/**
	 * Ensures the offscreen static layer matches the current view; returns whether it can be blitted whole.
	 *
	 * The static layer holds the note-independent background (background/grid/mute mask), so the cache key is
	 * scroll, zoom, row count, canvas pixel size and edit area layout; any change rebuilds it, while the notes
	 * and the panel are still painted fresh every frame.
	 */
	_ensureStaticLayer(this: Roll): boolean {
		const w = this.displayWidth;
		const h = this.displayHeight;
		if (!(w > 0) || !(h > 0)) return false;
		const scale = this._renderScale > 0 ? this._renderScale : 1;
		const cw = Math.max(1, Math.round(w * scale));
		const ch = Math.max(1, Math.round(h * scale));
		// The cache key must cover everything that affects the background layout: edit area origin, timeline height/position, bottom reserve
		const originSig = this._editOriginX() + '|' + this._editOriginY() + '|' + this._tlHeight
			+ '|' + this._kbReserve + '|' + (this.timelineAtBottom ? 'bottom' : 'top');
		const clean = !this._staticLayerDirty
			&& this._staticLayerScrollX === this.scrollX
			&& this._staticLayerScrollY === this.scrollY
			&& this._staticLayerZoom === this._zoomX()
			&& this._staticLayerZoomY === this._zoomY()
			&& this._staticLayerTrackCount === this.trackCount
			&& this._staticLayerTotalTicks === this.totalTicks
			&& this._staticLayerWidth === cw
			&& this._staticLayerHeight === ch
			&& this._staticLayerOriginSig === originSig;
		if (clean && this._staticLayerCanvas) return true;

		if (!this._staticLayerCanvas) this._staticLayerCanvas = document.createElement('canvas');
		const layer = this._staticLayerCanvas;
		if (layer.width !== cw || layer.height !== ch) {
			layer.width = cw;
			layer.height = ch;
		}
		const layerCtx = layer.getContext('2d');
		if (!layerCtx) return false;
		this._staticLayerCtx = layerCtx;
		layerCtx.setTransform(1, 0, 0, 1, 0, 0);
		layerCtx.clearRect(0, 0, cw, ch);
		layerCtx.scale(scale, scale);
		paintGrid(this, layerCtx);

		this._staticLayerScrollX = this.scrollX;
		this._staticLayerScrollY = this.scrollY;
		this._staticLayerZoom = this._zoomX();
		this._staticLayerZoomY = this._zoomY();
		this._staticLayerTrackCount = this.trackCount;
		this._staticLayerTotalTicks = this.totalTicks;
		this._staticLayerWidth = cw;
		this._staticLayerHeight = ch;
		this._staticLayerOriginSig = originSig;
		this._staticLayerDirty = false;
		return true;
	},

	// ============ Render ============
	/**
	 * Paints one frame.
	 *
	 * The order matches the legacy `render()`: blit the static layer (background/grid/mask), draw the notes,
	 * then the track panel on top; the playback indicator lands last on the main canvas or the overlay.
	 */
	render(this: Roll): void {
		// Self-tune the render scale from the real gap of the previous frame first (may rebuild the backing store)
		this._trackFrameCost();
		const ctx = this.ctx;
		const w = this.displayWidth;
		const h = this.displayHeight;

		if (!this._animLoopRunning) {
			this._processNoteAnims();
			this._processPlayHighlights();
		}
		// With animations still alive and no loop running, start refreshing
		if ((this._noteAnims.length > 0 || this._hasActiveHighlights()) && !this._animLoopRunning) {
			this._startAnimLoop();
		}

		// Playback auto-scroll
		this._applyPlaybackAutoScroll();

		// Clear the previous frame: the canvas is transparent, and leaving it would smear old pixels while scrolling
		ctx.clearRect(0, 0, w, h);

		// Static layer: background + grid + mute mask. During playback the view scrolls every frame, so
		// rebuilding the offscreen cache would draw the grid twice; paint straight into the main canvas and
		// rebuild the cache on the first frame after playback stops.
		if (!this.isPlaying && this._ensureStaticLayer() && this._staticLayerCanvas) {
			ctx.drawImage(this._staticLayerCanvas, 0, 0, w, h);
		} else {
			paintGrid(this, ctx);
			if (this.isPlaying) this._staticLayerDirty = true;
		}

		// Dynamic layer: notes → marquee → lyric/audio blocks → timeline bar → track info panel covering the notes
		paintNotes(this, ctx);
		paintSelectionRect(this, ctx);
		paintTimeline(this, ctx);
		paintProgressBar(this, ctx);
		paintTrackPanel(this, ctx);

		// During playback: the playhead and progress marker go straight into the main canvas and the overlay is hidden (one full-screen composite less)
		if (this._overlayCanvas) {
			if (this.isPlaying) {
				this._setOverlayHidden(true);
				this._drawPlayhead();
			} else {
				this._setOverlayHidden(false);
				this.redrawPlaybackOverlay();
			}
		} else {
			this._drawPlayhead();
		}

		this._lastRenderAt = performance.now();
		// Button highlight is still easing: continue with the next frame
		if (this._btnGlowDirty && !this._reduceMotion) {
			this._btnGlowDirty = false;
			this.requestRender();
		}
	},

	/**
	 * Whether another surface owns the screen right now.
	 *
	 * Painting a covered canvas buys nothing and still costs a full frame, so the loops ask this
	 * before drawing. The piano window marks the page while it is up, and a detached canvas never
	 * needs pixels either.
	 */
	_surfaceCovered(this: Roll): boolean {
		return document.body.classList.contains('view-piano') || !this.canvas.isConnected;
	},

	/**
	 * RAF-throttled render: several calls within one frame paint once.
	 *
	 * rAF can be throttled or even paused while the window is unfocused/covered, so if nothing has really been
	 * painted for a while, paint one frame synchronously, keeping wheel zoom and friends from looking
	 * unresponsive.
	 */
	requestRender(this: Roll): void {
		if (this._surfaceCovered()) return;
		if (this._renderRAF) return;
		const now = performance.now();
		if (now - (this._lastRenderAt || 0) > 120) {
			this.render();
			return;
		}
		this._renderRAF = requestAnimationFrame(() => {
			this._renderRAF = null;
			this.render();
		});
	},

	/** Requests a full redraw (immediately). */
	requestFullRedraw(this: Roll): void {
		this._fullRedrawNeeded = true;
		this.render();
	},
};

/** Every method signature this module provides. */
export type RollRenderMethodSet = typeof rollRenderMethods;

/** Canvas, render-scale and frame-pipeline methods mixed onto `Roll`, including the private fields they read and write. */
export interface RollRenderMethods extends RollRenderMethodSet {}

/** Attaches the canvas rebuild, adaptive render scale and frame pipeline to `Roll.prototype` (called once by roll.ts). */
export function installRenderMethods(RollCtor: { prototype: object }): void {
	Object.assign(RollCtor.prototype, rollRenderMethods);
}

declare module './roll' {
	/** Instance type of `Roll` once it has the canvas/render-scale/frame-pipeline methods. */
	interface Roll extends RollRenderMethods {}
}
