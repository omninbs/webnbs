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
import { paintGrid, paintProgressBar, paintTimeline } from './paint-grid';
import { paintNotes, paintPlaybackOverlay, paintPlayhead } from './paint-notes';
import { paintTrackPanel } from './paint-panel';
import type { NoteAnim, Roll } from './roll';

/** 输入能力判定: 触屏手机横屏也要保留移动端控件, 因此看指针类型而不只看宽度. */
export function detectDesktop(): boolean {
	const coarse = !!(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
	return !coarse && window.innerWidth >= 769;
}

export const rollRenderMethods = {
	// ============ Canvas 设置 ============
	/** 按容器尺寸重建画布后备缓冲区与渲染比例; 容器不可见时保持上一次有效尺寸. */
	_setupCanvas(this: Roll): void {
		const container = this.canvas.parentElement;
		if (!container) return;
		const rect = container.getBoundingClientRect();
		const cs = window.getComputedStyle(container);
		// 容器暂时不可见 (切换窗口/隐藏标签页) 时不重建: 否则会用兜底尺寸覆盖有效尺寸,
		// 之后所有绘制与命中都会错位
		if ((!(rect.width > 0) || !(rect.height > 0)) && this.displayWidth > 1 && this.displayHeight > 1) {
			return;
		}
		const padLeft = parseFloat(cs.paddingLeft) || 0;
		const padRight = parseFloat(cs.paddingRight) || 0;
		const padTop = parseFloat(cs.paddingTop) || 0;
		const padBottom = parseFloat(cs.paddingBottom) || 0;
		this.displayWidth = Math.max(1, (rect.width || 800) - padLeft - padRight);
		this.displayHeight = Math.max(1, (rect.height || 400) - padTop - padBottom);

		// 自适应渲染比例: 用设备像素预算替代固定 DPR 上限, 大屏/高 DPR 时自动降采样
		// (上限仍为 min(DPR,2); 预算约 3.2e6 设备像素, 低于 1 会明显发虚, 故下限 1)
		let maxDpr = Math.min(window.devicePixelRatio || 1, 2);
		const displayPx = Math.max(1, this.displayWidth * this.displayHeight);
		if (displayPx * maxDpr * maxDpr > RENDER_PIXEL_BUDGET) {
			maxDpr = Math.sqrt(RENDER_PIXEL_BUDGET / displayPx);
			if (maxDpr < 1) maxDpr = 1;
		}
		this._maxRenderScale = maxDpr;
		// 布局尺寸或 DPR 变化时重置上限: 窗口缩回后必须能恢复到原生分辨率
		const anchor = this._scaleAnchor;
		const layoutChanged = !anchor || anchor.w !== this.displayWidth
			|| anchor.h !== this.displayHeight || anchor.dpr !== maxDpr;
		this._scaleAnchor = { w: this.displayWidth, h: this.displayHeight, dpr: maxDpr };
		// 尺寸未变时保留自调优降档后的比例; 变化时回到上限重新评估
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
		// 高度档位/时间栏位置可能在本次重建前发生变化, 统一重算编辑区几何
		// (getConfig 会重置 timelineHeight, 必须重新套用顶部/底部布局)
		this.setTimelinePosition(this.timelineAtBottom ? 'bottom' : 'top');
		this._miniMapDirty = true;

		const newIsDesktop = detectDesktop();
		if (newIsDesktop !== this._isDesktop) {
			this._isDesktop = newIsDesktop;
			// 片段模式的左边界是固定侧边板宽度, 不能被 NBS 音轨栏宽度覆盖
			if (!this.segmentsEditMode) {
				const newPanelW = newIsDesktop ? 220 : 134;
				this._panelTargetWidth = newPanelW;
				this._panelAnimStartWidth = newPanelW;
				this._currentPanelWidth = newPanelW;
			}
		}
		if (this.segmentsEditMode) this._currentPanelWidth = this.getSegmentPanelWidth();

		this._fullRedrawNeeded = true;
	},

	/**
	 * 按当前 `_renderScale` 重建主画布与 overlay 的后备缓冲区并重设坐标缩放.
	 *
	 * 自调优只走这里, 不重算布局, 避免 `_setupCanvas` 内 `setTimelinePosition` 触发 render 递归;
	 * 调用前必须已有有效的 displayWidth/Height, 且 overlay 已创建.
	 */
	_resizeBackingStore(this: Roll): void {
		const dpr = this._renderScale > 0 ? this._renderScale : 1;
		const cw = Math.max(1, Math.round(this.displayWidth * dpr));
		const ch = Math.max(1, Math.round(this.displayHeight * dpr));
		// 仅在像素尺寸真正变化时才重设 canvas.width/height:
		// 赋值会重建后备缓冲区 (清空 + 重新分配), 反复 resize 时是无谓开销
		if (this.canvas.width !== cw || this.canvas.height !== ch) {
			this.canvas.width = cw;
			this.canvas.height = ch;
		}
		this.canvas.style.width = this.displayWidth + 'px';
		this.canvas.style.height = this.displayHeight + 'px';

		// alpha:true 透明画布, 透出容器 CSS 背景/网页背景图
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
		// 重建冷却: 自适应调档与窗口 resize 共用, 保证最多约每 2s 重建一次
		this._lastScaleChangeAt = performance.now();
	},

	/**
	 * 是否处于拖拽手势 (拖拽期间禁止重建画布, 避免掉帧与指针状态错乱).
	 *
	 * 覆盖鼠标拖拽、框选、平移、轨道排序、歌词/音频块拖动等全部手势; 返回 true 表示本帧不可
	 * 调整渲染比例.
	 */
	_isDraggingGesture(this: Roll): boolean {
		return !!(this._mouseDown || this._isDraggingNote || this._isDraggingPlayhead
			|| this._isDraggingProgressBar || this._isTimelineDrag || this._isSelecting
			|| this._isPanning || this._isDraggingTrack || this._lyricDrag || this._audioDrag
			|| this._volumeKnobDrag || this._segDrag || this._segLyricDrag || this._segSeekDrag);
	},

	/**
	 * 应用新的渲染比例并重建后备缓冲区 (1 为下限, `_maxRenderScale` 为上限).
	 *
	 * 比例未变化时直接返回, 避免无谓清空画布; 切换后清空帧样本, 让下一次判断重新积累.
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
	 * 帧耗时自调优: 用相邻 `render()` 的 performance.now() 差值做滚动平均.
	 *
	 * 门槛随用户帧率上限缩放: 超出预算 1.6 倍降一档, 保持在预算 1.1 倍内持续约 1.5s 升一档;
	 * 2s 冷却 + 拖拽中冻结; 空闲/后台间隔 (>200ms) 不计入样本.
	 */
	_trackFrameCost(this: Roll): void {
		const now = performance.now();
		const last = this._lastFrameSampleAt;
		this._lastFrameSampleAt = now;
		const samples = this._frameSamples;
		// 动画循环固定 30fps, 会被误判为慢帧, 因此只在播放时调档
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

		// 慢帧: 超出预算 1.6 倍, 立即降一档 (0.25), 不低于 1
		if (avg > budget * 1.6 && cooled && !dragging && scale > 1) {
			this._setRenderScale(Math.max(1, scale - 0.25));
			return;
		}
		// 快帧: 需要持续保持在预算 1.1 倍内, 再逐步升回当前屏幕允许的上限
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

	// ============ 动画队列 ============
	/** 丢弃已结束的放置/删除动画. */
	_processNoteAnims(this: Roll): void {
		const now = performance.now();
		const alive: NoteAnim[] = [];
		for (const anim of this._noteAnims) {
			if (now - anim.startTime < anim.duration) alive.push(anim);
		}
		this._noteAnims = alive;
	},

	/** 是否还有未结束的高亮. */
	_hasActiveHighlights(this: Roll): boolean {
		return Object.keys(this._playHighlights).length > 0
			|| Object.keys(this._trackHighlights).length > 0;
	},

	/** 30fps 动画循环: 只在音符动画/播放高亮存活期间运行. */
	_startAnimLoop(this: Roll): void {
		if (this._animLoopRunning) return;
		this._animLoopRunning = true;
		let lastAnimFrame = 0;
		const step = (timestamp: number): void => {
			if (!this._animLoopRunning) return;
			// 节流: 最多 30fps (每 33ms 渲染一次)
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
	 * 播放期间的渲染循环.
	 *
	 * 位置只在 tick 边界变化, 但播放头与跟随滚动必须按显示帧率插值, 否则画面会按 tempo 的
	 * 频率一跳一跳地走. 循环只在播放时存在, 暂停即停, 因此停播后不占一帧.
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

	// ============ 覆盖层 ============
	/** 显隐播放头覆盖层; 播放中隐藏它, 把播放头画进主画布以省一层全屏合成. */
	_setOverlayHidden(this: Roll, hidden: boolean): void {
		const next = !!hidden;
		if (this._overlayHidden === next) return;
		this._overlayHidden = next;
		if (this._overlayCanvas) {
			this._overlayCanvas.style.display = next ? 'none' : '';
		}
	},

	/**
	 * 重绘播放头覆盖层.
	 *
	 * 覆盖层只承载播放头与进度标记, 画法属于播放指示器绘制, 由后续绘制模块接上; 这里保持调用
	 * 顺序与显隐约定不变.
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

	/** 主画布上的播放头 (播放中绘制). */
	_drawPlayhead(this: Roll): void {
		paintPlayhead(this);
	},

	/** 片段编辑模式的多轨时间线绘制; 片段子系统未接入时保持为空实现. */
	_renderSegmentEditor(this: Roll): void {},

	// ============ 静态层 ============
	/**
	 * 确保离屏静态层与当前视图一致, 返回是否可以整层贴图.
	 *
	 * 静态层装的是与音符无关的底图 (背景/网格/静音蒙版), 因此缓存键是滚动、缩放、行数、画布
	 * 像素尺寸与编辑区布局; 任一项变化即重建, 音符与面板仍每帧现画.
	 */
	_ensureStaticLayer(this: Roll): boolean {
		const w = this.displayWidth;
		const h = this.displayHeight;
		if (!(w > 0) || !(h > 0)) return false;
		const scale = this._renderScale > 0 ? this._renderScale : 1;
		const cw = Math.max(1, Math.round(w * scale));
		const ch = Math.max(1, Math.round(h * scale));
		// 缓存键必须覆盖所有影响底图布局的量: 编辑区原点, 时间栏高度/位置, 底部预留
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

	// ============ 渲染 ============
	/**
	 * 画一帧.
	 *
	 * 顺序与 legacy 的 `render()` 一致: 静态层 (背景/网格/蒙版) 贴图, 音符, 再画覆盖其上的音轨
	 * 面板; 播放指示器最后落在主画布或覆盖层上.
	 */
	render(this: Roll): void {
		// 先按上一帧的真实间隔自调优渲染比例 (可能重建后备缓冲区)
		this._trackFrameCost();
		const ctx = this.ctx;
		const w = this.displayWidth;
		const h = this.displayHeight;

		// 片段编辑模式: 独立的多轨剪辑时间线 (不使用钢琴卷帘渲染)
		if (this.segmentsEditMode) {
			this._processNoteAnims();
			this._applyPlaybackAutoScroll();
			this._renderSegmentEditor();
			if (this._overlayCanvas) {
				this._setOverlayHidden(false);
				this.redrawPlaybackOverlay();
			}
			this._lastRenderAt = performance.now();
			return;
		}

		if (!this._animLoopRunning) {
			this._processNoteAnims();
			this._processPlayHighlights();
		}
		// 如果还有活着的动画且动画循环未运行, 启动刷新
		if ((this._noteAnims.length > 0 || this._hasActiveHighlights()) && !this._animLoopRunning) {
			this._startAnimLoop();
		}

		// 播放自动翻页 (NBS 与片段模式共用同一套设置)
		this._applyPlaybackAutoScroll();

		// 清除上一帧内容: 画布透明, 必须清空否则滑动时旧帧像素残留产生残影
		ctx.clearRect(0, 0, w, h);

		// 静态层: 背景 + 网格 + 静音蒙版. 播放中每帧都在滚动, 重建离屏缓存等于把网格画两遍,
		// 因此直接画进主画布; 停播后的第一帧再重建缓存.
		if (!this.isPlaying && this._ensureStaticLayer() && this._staticLayerCanvas) {
			ctx.drawImage(this._staticLayerCanvas, 0, 0, w, h);
		} else {
			paintGrid(this, ctx);
			if (this.isPlaying) this._staticLayerDirty = true;
		}

		// 动态层: 音符 → 歌词/音频块 → 时间栏 → 覆盖音符的音轨信息栏
		paintNotes(this, ctx);
		paintTimeline(this, ctx);
		paintProgressBar(this, ctx);
		paintTrackPanel(this, ctx);

		// 播放中: 播放头与进度标记直接画进主画布, 并隐藏 overlay (少一层全屏合成)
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
		// 按钮高亮还在缓动中: 继续下一帧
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
	 * RAF 节流的 render: 一帧内多次调用只绘制一次.
	 *
	 * rAF 在窗口失焦/被覆盖时可能被降频甚至暂停, 若长时间没有真正绘制则同步补一帧, 保证滚轮
	 * 缩放等交互不会"没反应".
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

	/** 请求全量重绘 (立即). */
	requestFullRedraw(this: Roll): void {
		this._fullRedrawNeeded = true;
		this.render();
	},
};

/** 本模块提供的全部方法签名. */
export type RollRenderMethodSet = typeof rollRenderMethods;

/** 混入 `Roll` 的画布、渲染比例与帧管线方法, 含它们读写的私有字段. */
export interface RollRenderMethods extends RollRenderMethodSet {}

/** 把画布重建、自适应渲染比例与帧管线挂到 `Roll.prototype` 上 (由 roll.ts 调用一次). */
export function installRenderMethods(RollCtor: { prototype: object }): void {
	Object.assign(RollCtor.prototype, rollRenderMethods);
}

declare module './roll' {
	/** `Roll` 拿到画布/渲染比例/帧管线方法后的实例类型. */
	interface Roll extends RollRenderMethods {}
}
