/**
 * The roll canvas: one canvas, its state, and the frame pipeline that paints it.
 *
 * A roll owns exactly one 2D canvas and one overlay canvas. All document and view state lives on
 * the instance — the legacy editor read the same values from window globals and signals — so a
 * caller drives it by writing fields through methods and asking for a frame.
 *
 * Painting is delegated to three sibling modules, in the order the legacy `render()` used: the
 * background and grid first (cached in an offscreen layer keyed on scroll, zoom, row count and
 * canvas size), then the notes, then the track panel, which overlaps both.
 */

import { RENDER_PIXEL_BUDGET, RULER_BAR_HEIGHT, getConfig, getTimelineBarHeight, type RollConfig } from './config';
import { bindRollEvents } from './interactions';
import { bindTouchEvents } from './touch';
import { bindWheelEvents } from './wheel';
import { installNotesMethods } from './notes';
import { paintGrid, paintProgressBar, paintTimeline } from './paint-grid';
import { paintNotes, paintPlaybackOverlay, paintPlayhead } from './paint-notes';
import { paintTrackPanel } from './paint-panel';
import {
	rollViewMethods,
	type AudioBufferMap,
	type AudioClip,
	type AudioLane,
	type LayerGroup,
	type LyricClip,
	type LyricLane,
	type RollViewMethods,
	type RowLayout,
	type SegmentAnnotationMode,
	type SegmentLane,
	type SegmentMuteInfo,
	type SegmentPreviewMode,
	type TimelineMapMode,
	type TrackAnimState,
} from './view';

// ============ 数据模型 ============
/** 一个音符: (tick, layer) 唯一占用一个格子; `id` 在进入 Roll 时分配. */
export interface RollNote {
	id?: string;
	tick: number;
	layer: number;
	instrument: number;
	key: number;
	velocity: number;
	pan: number;
	pitch: number;
}

/** 音轨信息: 名称 / 静音 / 独奏 / 音量. */
export interface TrackInfo {
	name: string;
	muted: boolean;
	solo: boolean;
	volume: number;
}

/** 工具模式, 与 legacy 的 currentTool 取值一致. */
export type RollTool = 'default' | 'select' | 'eraser' | 'brush' | 'performance';

/** 放置/删除动画队列的一项. */
export interface NoteAnim {
	tick: number;
	layer: number;
	startTime: number;
	duration: number;
	type: string;
}

/** 播放高亮窗口 (音符播放时点亮). */
export interface PlayHighlight {
	startTime: number;
	duration: number;
}

/** 播放跟随方式: 按页 / 按刻 / 按帧. */
export type FollowMode = 'page' | 'tick' | 'frame';

/** 跟随状态: 是否开启、方式, 以及是否居中锁定播放头. */
export interface FollowState {
	enabled: boolean;
	mode: FollowMode;
	centered: boolean;
}

/** 输入能力判定: 触屏手机横屏也要保留移动端控件, 因此看指针类型而不只看宽度. */
function detectDesktop(): boolean {
	const coarse = !!(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
	return !coarse && window.innerWidth >= 769;
}

// ============ 构造 ============
/** 钢琴卷帘画布. */
export class Roll {
	readonly canvas: HTMLCanvasElement;

	ctx: CanvasRenderingContext2D;

	// ---- 数据 ----
	notes: RollNote[] = [];
	selectedNotes: Record<string, boolean> = {};
	clipboard: RollNote[] = [];
	_noteIdCounter = 1;

	// ---- 视图 ----
	scrollX = 0;
	scrollY = 0;
	zoom: number;
	zoomX = 1;   // 横向额外缩放 (片段编辑模式可独立调整)
	zoomY = 1;   // 纵向额外缩放
	displayWidth = 0;
	displayHeight = 0;
	/** 音符间隔 (左右内边距, 单位 px; 0-16; 不持久, 仅当前工程). */
	notePadding = 0;

	// ---- 性能优化: RAF 节流 + 音符空间索引 ----
	_renderRAF: number | null = null;
	_notesByTick: Record<number, number[]> = {};
	_noteIndexDirty = true;
	/** layer -> instrument, 供面板上色时免去每帧遍历所有音符. */
	_layerInstrument: Record<number, number> = {};

	// ---- 自适应渲染比例 ----
	_renderScale = 0;
	_maxRenderScale = 1;
	_lastFrameSampleAt = 0;
	_frameSamples: number[] = [];
	_fastFrameSince = 0;
	_lastScaleChangeAt = 0;
	_overlayHidden = false;
	_scaleAnchor: { w: number; h: number; dpr: number } | null = null;
	/** 用户设定的帧率上限, 决定自调优的每帧预算. */
	renderFpsLimit = 60;

	// ---- 离屏 Canvas: 静态层缓存 (背景/网格/静音蒙版) ----
	_staticLayerCanvas: HTMLCanvasElement | null = null;
	_staticLayerCtx: CanvasRenderingContext2D | null = null;
	_staticLayerDirty = true;
	_staticLayerScrollX = -1;
	_staticLayerScrollY = -1;
	_staticLayerZoom = -1;
	_staticLayerZoomY = -1;
	_staticLayerTrackCount = -1;
	_staticLayerTotalTicks = -1;
	_staticLayerWidth = -1;
	_staticLayerHeight = -1;
	/** 编辑区原点 (侧边板宽度 + 时间栏高度) 的缓存签名. */
	_staticLayerOriginSig = '';

	// ---- 覆盖层 Canvas (播放头/进度标记) ----
	_overlayCanvas: HTMLCanvasElement | null = null;
	_overlayCtx: CanvasRenderingContext2D | null = null;

	// ---- 选择框: 锚点网格坐标 (避免滚动时选择框偏移) ----
	_selectStartTick = 0;
	_selectStartLayer = 0;

	// ---- 鼠标/触屏手势状态 (拖拽判定会读它们) ----
	_mouseDown = false;
	_mouseButton = -1;
	_dragStartX = 0;
	_dragStartY = 0;
	_dragNoteStart: Record<string, unknown> = {};
	_dragPreview: Record<string, unknown> | null = null;
	_hasMoved = false;
	_isSelecting = false;
	_selectionRect: { x0: number; y0: number; x1: number; y1: number } | null = null;
	/** 桌面端点击/拖动判定阈值 (px). */
	_dragThreshold = 6;
	_pendingPlace = false;
	_isPanning = false;
	_panButton = -1;
	_spaceHeld = false;
	_isDraggingNote = false;
	_isDraggingPlayhead = false;
	_isDraggingProgressBar = false;
	_isTimelineDrag = false;
	_isDraggingTrack = false;
	_volumeKnobDrag: Record<string, unknown> | null = null;
	_lyricDrag: Record<string, unknown> | null = null;
	_audioDrag: Record<string, unknown> | null = null;
	_segDrag: Record<string, unknown> | null = null;
	_segLyricDrag: Record<string, unknown> | null = null;
	_segSeekDrag = false;
	_scrollAnimRAF: number | null = null;

	// ---- 长按/动画状态 ----
	_noteAnims: NoteAnim[] = [];
	_playHighlights: Record<string, PlayHighlight> = {};
	_trackHighlights: Record<string, PlayHighlight[]> = {};
	_animLoopRunning = false;
	_animLoopRAF: number | null = null;
	/** 播放渲染循环: 播放期间每帧重绘, 让播放头与跟随滚动按显示帧率推进. */
	_playLoopRunning = false;
	_playLoopRAF: number | null = null;
	_btnGlowDirty = false;
	/** 系统「减少动态效果」: 跳过 canvas 内的小动画, 直接呈现最终状态. */
	_reduceMotion = false;

	// ---- 当前乐器 / 当前工具模式 ----
	currentInstrument = 0;
	currentTool: RollTool = 'default';
	performanceSelectedLayers: number[] = [];
	_highlightLayer = -1;
	/** 通用选轨模式 (歌曲压缩等复用): null | 'compression'. */
	_trackSelectMode: 'compression' | null = null;
	compressionSelectedLayers: number[] = [];
	_showKeyLabels = false;

	// ---- 音轨信息 (layer -> track info) ----
	trackInfo: Record<number, TrackInfo> = {};

	// ---- 创作辅助 / 悬停预览 ----
	assistConfig: unknown = null;
	_hoverSustainCells: { tick: number; layer: number; velocity: number }[] | null = null;
	_findHighlightId: string | null = null;

	// ---- 播放头 / 区间 ----
	playheadTick: number | null = 0;
	currentTick = 0;
	totalTicks = 0;
	isPlaying = false;
	smoothScrollEnabled = false;
	_tickDuration = 0;
	_lastTickTime = 0;
	_smoothedPlayheadTick: number | null = null;
	_playbackViewHold = false;
	_playbackReturnRAF: number | null = null;
	regionStart = -1;
	regionEnd = -1;

	// ---- 播放跟随 (由应用层设置) ----
	followProgress = true;
	followMode: FollowMode = 'frame';

	// ---- 歌词标注 ----
	lyricTicks: LyricClip[] = [];
	lyricLanes: LyricLane[] = [];
	lyricSelectedId: string | null = null;
	lyricSelectedIds: string[] = [];
	DEFAULT_LYRIC_DURATION = 4;

	// ---- 片段编辑模式 ----
	segmentsEditMode = false;
	segmentLanes: SegmentLane[] = [];
	_segScrollY = 0;
	_segHover: Record<string, unknown> | null = null;
	_segmentPreview: Record<string, unknown> | null = null;
	_segMarquee: Record<string, unknown> | null = null;
	_segKeyMin = 0;
	_segKeyMax = 87;
	_segKeyDirty = true;
	/** 片段模式独立横向缩放 (与 NBS 的 zoom/zoomX 完全隔离). */
	_segZoomX = 1;
	_segZoomInit = false;
	_zoomEndAt = 0;
	_zoomEndTimer: number | null = null;
	/** 应用层读入的片段缩放 (引擎不读写 localStorage). */
	savedSegmentZoomX: number | null = null;
	_segThumbCache: Record<string, unknown> = {};
	/** 片段模式的缩放持久化回调. */
	onSegmentZoomPersist: ((zoomX: number) => void) | null = null;
	/** 片段轨道高度变化回调. */
	onSegmentLaneHeightChange: (() => void) | null = null;

	// ---- 时间栏/轨道分组标注 ----
	/** 音符缩略图纵轴映射: 'pitch' 按音高 / 'track' 按轨道位置. */
	timelineMapMode: TimelineMapMode = 'track';
	/** 片段预览模式: 'track' / 'pitch' / 'physical' (默认). */
	segmentPreviewMode: SegmentPreviewMode = 'physical';
	/** 标注片段轨道信息: both / lane / notes / off (默认仅音轨栏). */
	segmentAnnotationMode: SegmentAnnotationMode = 'lane';
	_nbsLayerGroups: LayerGroup[] = [];
	_annColorCache: Record<number, string> | null = null;
	_segmentMuteRel: SegmentMuteInfo | null = null;
	/** 时间栏位置: false=顶部 (默认) / true=底部. */
	timelineAtBottom = false;
	_tlHeight: number;
	/** 底部预留高度 (px): 钢琴键盘展开时底部时间栏让位于键盘上方. */
	_kbReserve = 0;
	_baseTimelineHeight: number;
	_lyricLaneBase: number | null = null;
	_miniMapDirty = true;

	// ---- 音频轨道 ----
	audioLanes: AudioLane[] = [];
	audioClips: AudioClip[] = [];
	audioSelectedId: string | null = null;
	audioBuffers: AudioBufferMap | null = null;
	_audioPeaks: Record<string, unknown> = {};
	_wavePeaks: Record<string, unknown> = {};
	_audioHover: Record<string, unknown> | null = null;
	DEFAULT_AUDIOCLIP_DURATION = 4;

	// ---- 行布局缓存 ----
	_rowLayoutSig: string | null = null;
	_rowLayoutCache: RowLayout | null = null;

	// ---- 轨道排序动画 ----
	_trackAnim: TrackAnimState = { off: {}, target: {}, raf: null, active: false };
	_trackAnimPendingReorder: { from: number; to: number; kind: string } | null = null;

	// ---- 可折叠面板 ----
	_isDesktop: boolean;
	_panelAnimating = false;
	_panelTargetWidth: number;
	_panelAnimStart = 0;
	_panelAnimStartWidth: number;
	_currentPanelWidth: number;
	_trackNameInput: { remove(): void } | null = null;

	// ---- 面板透明度 (0-1, 1=不透明) ----
	panelAlpha = 1;
	trackPanelAlpha = 1;
	/** 网格透明度 (0=不透明, 1=完全透明). */
	gridOpacity = 0;
	volumeOpacityEnabled = false;
	trackHighlightEnabled = false;
	trackHighlightColorEnabled = true;
	trackHighlightPositionMode: 'pitch' | 'volume' = 'pitch';

	// ---- 动态音轨数量 / 全量重绘标记 ----
	trackCount = 1;

	/** 当前选中的音调 (钢琴键盘); -1 表示未选中. */
	_selectedKey = -1;

	/** 片段轨道滚动回调: 侧边板跟随滚动重排. */
	onSegmentScroll: ((y: number) => void) | null = null;
	_fullRedrawNeeded = true;
	_lastRenderAt = 0;

	_cfg: RollConfig;

	constructor(canvas: HTMLCanvasElement) {
		this.canvas = canvas;
		const ctx = canvas.getContext('2d', { alpha: true });
		if (!ctx) throw new Error('Roll: 2D context unavailable');
		this.ctx = ctx;
		this._cfg = getConfig();
		this.zoom = this._cfg.defaultZoom;

		this._tlHeight = getTimelineBarHeight() + RULER_BAR_HEIGHT;
		this._baseTimelineHeight = this._cfg.timelineHeight;

		const isDesktop = detectDesktop();
		const defaultPanelW = isDesktop ? 220 : 134;
		this._isDesktop = isDesktop;
		this._panelTargetWidth = defaultPanelW;
		this._panelAnimStartWidth = defaultPanelW;
		this._currentPanelWidth = defaultPanelW;

		this._reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
	}

	// ============ 生命周期 ============
	/** 建立画布尺寸、装上事件、画出第一帧; 由 `createRoll` 调用一次. */
	init(): void {
		this._setupCanvas();
		this.bindEvents();
		this.render();
	}

	/**
	 * 事件挂载点.
	 *
	 * 鼠标、触屏与键盘的分派不属于本模块: 手势模块绑定到这里, 读同一份状态字段.
	 */
	bindEvents(): void {
		bindRollEvents(this);
		bindWheelEvents(this);
		bindTouchEvents(this);
	}

	// ============ Canvas 设置 ============
	/** 按容器尺寸重建画布后备缓冲区与渲染比例; 容器不可见时保持上一次有效尺寸. */
	_setupCanvas(): void {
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
	}

	/**
	 * 按当前 `_renderScale` 重建主画布与 overlay 的后备缓冲区并重设坐标缩放.
	 *
	 * 自调优只走这里, 不重算布局, 避免 `_setupCanvas` 内 `setTimelinePosition` 触发 render 递归;
	 * 调用前必须已有有效的 displayWidth/Height, 且 overlay 已创建.
	 */
	_resizeBackingStore(): void {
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
	}

	/**
	 * 是否处于拖拽手势 (拖拽期间禁止重建画布, 避免掉帧与指针状态错乱).
	 *
	 * 覆盖鼠标拖拽、框选、平移、轨道排序、歌词/音频块拖动等全部手势; 返回 true 表示本帧不可
	 * 调整渲染比例.
	 */
	_isDraggingGesture(): boolean {
		return !!(this._mouseDown || this._isDraggingNote || this._isDraggingPlayhead
			|| this._isDraggingProgressBar || this._isTimelineDrag || this._isSelecting
			|| this._isPanning || this._isDraggingTrack || this._lyricDrag || this._audioDrag
			|| this._volumeKnobDrag || this._segDrag || this._segLyricDrag || this._segSeekDrag);
	}

	/**
	 * 应用新的渲染比例并重建后备缓冲区 (1 为下限, `_maxRenderScale` 为上限).
	 *
	 * 比例未变化时直接返回, 避免无谓清空画布; 切换后清空帧样本, 让下一次判断重新积累.
	 */
	_setRenderScale(scale: number): void {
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
	}

	/**
	 * 帧耗时自调优: 用相邻 `render()` 的 performance.now() 差值做滚动平均.
	 *
	 * 门槛随用户帧率上限缩放: 超出预算 1.6 倍降一档, 保持在预算 1.1 倍内持续约 1.5s 升一档;
	 * 2s 冷却 + 拖拽中冻结; 空闲/后台间隔 (>200ms) 不计入样本.
	 */
	_trackFrameCost(): void {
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
	}

	// ============ 播放头位置 ============
	/**
	 * 获取当前用于渲染的 tick.
	 *
	 * 播放中按 tick 间隔做线性插值, 使播放头平滑; 非播放时优先使用跳转补间的当前值.
	 */
	_getDisplayTick(): number {
		let tick: number = this.playheadTick != null ? this.playheadTick : this.currentTick;
		if (this.isPlaying && this._lastTickTime && this._tickDuration > 0) {
			const elapsed = performance.now() - this._lastTickTime;
			const frac = Math.max(0, Math.min(1, elapsed / this._tickDuration));
			tick += frac;
		} else if (this._smoothedPlayheadTick != null) {
			tick = this._smoothedPlayheadTick;
		}
		return tick;
	}

	/**
	 * 跟随状态: 是否开启、按什么方式跟随, 以及播放头是否居中锁定.
	 *
	 * 值由应用层写入字段, 引擎不读应用状态.
	 */
	_followState(): FollowState {
		const enabled = this.followProgress !== false;
		const mode = this.followMode;
		return { enabled: enabled, mode: mode, centered: enabled && mode !== 'page' };
	}

	/** 居中跟随目标 scrollX: 播放头固定在可视区左 1/3. */
	_followScrollTarget(tick: number, w: number, pw: number, cellW: number, mode: FollowMode): number {
		const visible = w - pw;
		const playheadX = pw + visible / 3;
		// 按刻量化到整 tick, 按帧连续
		const t = mode === 'tick' ? Math.floor(tick) : tick;
		const target = t * cellW + pw - playheadX;
		return Math.max(0, Math.min(target, this._getMaxScrollX()));
	}

	/** 按页跟随目标 scrollX: 以可视内容宽度为一页做页对齐 (书本翻页). */
	_pageScrollTarget(tick: number, w: number, pw: number, cellW: number): number {
		const pageW = Math.max(1, w - pw);
		const x = tick * cellW;
		const target = pageW * Math.floor(x / pageW);
		return Math.max(0, Math.min(target, this._getMaxScrollX()));
	}

	/** 每帧调用: 按跟随开关 + 跟随方式决定 scrollX. */
	_applyPlaybackAutoScroll(): void {
		if (!this.isPlaying) return;
		// 播放中用户正在拖动查看 (平移/进度条): 暂停自动翻页
		if (this._playbackViewHold || this._playbackReturnRAF) return;
		const w = this.displayWidth;
		const pw = this._editOriginX();
		const cellW = this._cfg.cellW * this._zoomX();
		if (!(w > 0) || !(cellW > 0)) return;
		const fs = this._followState();
		const tick = this._getDisplayTick();
		if (!Number.isFinite(tick)) return;
		// 关闭跟随: 只有播放头越过可视区边界时才翻一次, 把它带回可视范围
		if (!fs.enabled) {
			const screenX = tick * cellW - this.scrollX + pw;
			if (screenX < pw || screenX > w) {
				this.scrollX = this._pageScrollTarget(tick, w, pw, cellW);
				this._fullRedrawNeeded = true;
			}
			return;
		}
		// 开启跟随: 居中跟随固定播放头, 按页走书本翻页
		const target = fs.centered
			? this._followScrollTarget(tick, w, pw, cellW, fs.mode)
			: this._pageScrollTarget(tick, w, pw, cellW);
		if (Math.abs(target - this.scrollX) > 0.01) {
			this.scrollX = target;
			this._fullRedrawNeeded = true;
		}
	}

	// ============ 动画队列 ============
	/** 丢弃已结束的放置/删除动画. */
	_processNoteAnims(): void {
		const now = performance.now();
		const alive: NoteAnim[] = [];
		for (const anim of this._noteAnims) {
			if (now - anim.startTime < anim.duration) alive.push(anim);
		}
		this._noteAnims = alive;
	}

	/** 丢弃已结束的播放高亮. */
	_processPlayHighlights(): void {
		const now = performance.now();
		for (const key of Object.keys(this._playHighlights)) {
			const highlight = this._playHighlights[key];
			if (now - highlight.startTime >= highlight.duration) delete this._playHighlights[key];
		}
	}

	/** 是否还有未结束的高亮. */
	_hasActiveHighlights(): boolean {
		return Object.keys(this._playHighlights).length > 0
			|| Object.keys(this._trackHighlights).length > 0;
	}

	/** 30fps 动画循环: 只在音符动画/播放高亮存活期间运行. */
	_startAnimLoop(): void {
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
	}

	/**
	 * 播放期间的渲染循环.
	 *
	 * 位置只在 tick 边界变化, 但播放头与跟随滚动必须按显示帧率插值, 否则画面会按 tempo 的
	 * 频率一跳一跳地走. 循环只在播放时存在, 暂停即停, 因此停播后不占一帧.
	 */
	_startPlayLoop(): void {
		if (this._playLoopRunning) return;
		this._playLoopRunning = true;
		const step = (): void => {
			if (!this._playLoopRunning) return;
			if (!this.isPlaying) {
				this._playLoopRunning = false;
				this._playLoopRAF = null;
				return;
			}
			this.render();
			this._playLoopRAF = requestAnimationFrame(step);
		};
		this._playLoopRAF = requestAnimationFrame(step);
	}

	_stopPlayLoop(): void {
		this._playLoopRunning = false;
		if (this._playLoopRAF !== null) {
			cancelAnimationFrame(this._playLoopRAF);
			this._playLoopRAF = null;
		}
	}

	// ============ 覆盖层 ============
	/** 显隐播放头覆盖层; 播放中隐藏它, 把播放头画进主画布以省一层全屏合成. */
	_setOverlayHidden(hidden: boolean): void {
		const next = !!hidden;
		if (this._overlayHidden === next) return;
		this._overlayHidden = next;
		if (this._overlayCanvas) {
			this._overlayCanvas.style.display = next ? 'none' : '';
		}
	}

	/**
	 * 重绘播放头覆盖层.
	 *
	 * 覆盖层只承载播放头与进度标记, 画法属于播放指示器绘制, 由后续绘制模块接上; 这里保持调用
	 * 顺序与显隐约定不变.
	 */
	redrawPlaybackOverlay(): void {
		if (!this._overlayCtx) return;
		if (this._overlayHidden) {
			if (this.isPlaying) return;
			this._setOverlayHidden(false);
			this.requestRender();
			return;
		}
		paintPlaybackOverlay(this);
	}

	/** 主画布上的播放头 (播放中绘制). */
	_drawPlayhead(): void {
		paintPlayhead(this);
	}

	/** 片段编辑模式的多轨时间线绘制; 片段子系统未接入时保持为空实现. */
	_renderSegmentEditor(): void {}

	// ============ 静态层 ============
	/**
	 * 确保离屏静态层与当前视图一致, 返回是否可以整层贴图.
	 *
	 * 静态层装的是与音符无关的底图 (背景/网格/静音蒙版), 因此缓存键是滚动、缩放、行数、画布
	 * 像素尺寸与编辑区布局; 任一项变化即重建, 音符与面板仍每帧现画.
	 */
	_ensureStaticLayer(): boolean {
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
	}

	// ============ 渲染 ============
	/**
	 * 画一帧.
	 *
	 * 顺序与 legacy 的 `render()` 一致: 静态层 (背景/网格/蒙版) 贴图, 音符, 再画覆盖其上的音轨
	 * 面板; 播放指示器最后落在主画布或覆盖层上.
	 */
	render(): void {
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
	}

	/**
	 * RAF 节流的 render: 一帧内多次调用只绘制一次.
	 *
	 * rAF 在窗口失焦/被覆盖时可能被降频甚至暂停, 若长时间没有真正绘制则同步补一帧, 保证滚轮
	 * 缩放等交互不会"没反应".
	 */
	requestRender(): void {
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
	}

	/** 请求全量重绘 (立即). */
	requestFullRedraw(): void {
		this._fullRedrawNeeded = true;
		this.render();
	}

	// ============ 音符索引 ============
	/** 重建音符空间索引 (按 tick 分桶) + 层→乐器颜色缓存. */
	_rebuildNoteIndex(): void {
		this._notesByTick = {};
		this._layerInstrument = {};
		for (let i = 0; i < this.notes.length; i++) {
			const note = this.notes[i];
			const tick = note.tick;
			if (!this._notesByTick[tick]) this._notesByTick[tick] = [];
			this._notesByTick[tick].push(i);
			// 记录每层第一个音符的乐器 (用于面板颜色显示)
			if (this._layerInstrument[note.layer] === undefined) {
				this._layerInstrument[note.layer] = note.instrument;
			}
		}
		this._noteIndexDirty = false;
	}

	/** 标记索引为脏 (在 addNote/removeNote/paste/moveNote 时调用). */
	_markNoteIndexDirty(): void {
		this._noteIndexDirty = true;
		this._miniMapDirty = true;
	}

	/** 音符 id 是否已存在. */
	_noteIdExists(id: string): boolean {
		for (const note of this.notes) {
			if (note.id === id) return true;
		}
		return false;
	}

	/**
	 * 生成全局唯一音符 id.
	 *
	 * 防御: 若 `_noteIdCounter` 因重置/空洞而撞上已存在 id, 继续递增直到唯一; id 是选中、移动、
	 * 播放高亮等所有状态按 id 索引的键, 重复会导致音符共享状态错乱.
	 */
	_nextId(): string {
		let id: string;
		do {
			id = 'note_' + this._noteIdCounter++;
		} while (this._noteIdExists(id));
		return id;
	}

	/** 扫描现有音符 id 的最大序号, 将计数器重置为其 + 1. */
	_recalcNoteIdCounter(): void {
		let maxNum = 0;
		for (const note of this.notes) {
			const id = note.id;
			if (!id) continue;
			const m = /^note_(\d+)$/.exec(id);
			if (m) {
				const num = parseInt(m[1], 10);
				if (num > maxNum) maxNum = num;
			}
		}
		this._noteIdCounter = maxNum + 1;
	}

	// ============ 数据入口 ============
	/**
	 * 整体替换音符列表.
	 *
	 * 底层防重叠: 同一 (tick, layer) 只保留第一个音符; 缺 id 的补一个, 并把 id 计数器重置到最
	 * 大序号之后.
	 */
	setNotesData(notes: RollNote[] | null | undefined): void {
		const src = notes || [];
		const seen: Record<string, boolean> = {};
		const cleaned: RollNote[] = [];
		for (const note of src) {
			const key = note.tick + '_' + note.layer;
			if (seen[key]) continue;
			seen[key] = true;
			cleaned.push(note);
		}
		this.notes = cleaned;
		for (const note of this.notes) {
			if (!note.id) note.id = this._nextId();
		}
		this._recalcNoteIdCounter();
		this._markNoteIndexDirty();
		this.selectedNotes = {};
		this._fullRedrawNeeded = true;
		this.render();
	}

	/** 当前音符列表 (只读视图由调用方自行复制). */
	getNotes(): RollNote[] {
		return this.notes;
	}

	/** 设置音轨信息 (静音/独奏变化影响静态层的蒙版). */
	setTrackInfo(layer: number, info: TrackInfo): void {
		this.trackInfo[layer] = info;
		this._staticLayerDirty = true;
	}

	/** 取音轨信息; 未设置时返回默认行信息. */
	getTrackInfo(layer: number): TrackInfo {
		return this.trackInfo[layer]
			|| { name: 'Layer ' + (layer + 1), muted: false, solo: false, volume: 100 };
	}

	/** 切换工具模式; 离开演奏模式时清空演奏选轨. */
	setTool(tool: RollTool): void {
		this.currentTool = tool;
		this._hoverSustainCells = null;
		if (tool !== 'performance') {
			this.performanceSelectedLayers = [];
			this._highlightLayer = -1;
		}
		this._fullRedrawNeeded = true;
		this.render();
	}

	/** 当前格是否有音符 (触控/鼠标放置时的障碍判定). */
	_noteAtCell(tick: number, layer: number): boolean {
		for (const note of this.notes) {
			if (note.tick === tick && note.layer === layer) return true;
		}
		return false;
	}
}

/** 混入相机/布局方法后的 `Roll`. */
export interface Roll extends RollViewMethods {}

Object.assign(Roll.prototype, rollViewMethods);
installNotesMethods(Roll);

/** 建立一个已初始化的 roll; 调用方负责给它喂数据并在尺寸变化时调用 `_setupCanvas`. */
export function createRoll(canvas: HTMLCanvasElement): Roll {
	const roll = new Roll(canvas);
	roll.init();
	return roll;
}
