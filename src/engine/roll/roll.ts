/**
 * The roll canvas: one canvas, its state, and the mixins that paint it.
 *
 * A roll owns exactly one 2D canvas and one overlay canvas. All document and view state lives on
 * the instance — the legacy editor read the same values from window globals and signals — so a
 * caller drives it by writing fields through methods and asking for a frame.
 *
 * This module declares the state and the data entry points; the behaviour is mixed on afterwards:
 * `view.ts` (camera and layout), `notes.ts` (notes, selection, clipboard) and `render.ts` (the
 * canvas backing store, the adaptive render scale, the static layer cache, the animation loops and
 * `render()`), which paints through `paint-grid`, `paint-notes` and `paint-panel` in the order the
 * legacy `render()` used.
 */

import { RULER_BAR_HEIGHT, getConfig, getTimelineBarHeight, type RollConfig } from './config';
import { bindRollEvents } from './interactions';
import { bindTouchEvents } from './touch';
import { bindWheelEvents } from './wheel';
import { installNotesMethods } from './notes';
import { detectDesktop, installRenderMethods } from './render';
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
	/** 唯一时间值: 浮点 tick, 由 store 写入, 绘制与命中只读它. */
	playheadTick: number | null = 0;
	totalTicks = 0;
	isPlaying = false;
	smoothScrollEnabled = false;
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

	// ============ 播放头位置 ============
	/**
	 * 用于渲染的 tick.
	 *
	 * 时间本身已是浮点, 这里不再插值: 任何补间都会变成第二个时钟.
	 */
	_getDisplayTick(): number {
		return this.playheadTick != null ? this.playheadTick : 0;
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

	/** 丢弃已结束的播放高亮. */
	_processPlayHighlights(): void {
		const now = performance.now();
		for (const key of Object.keys(this._playHighlights)) {
			const highlight = this._playHighlights[key];
			if (now - highlight.startTime >= highlight.duration) delete this._playHighlights[key];
		}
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
installRenderMethods(Roll);

/** 建立一个已初始化的 roll; 调用方负责给它喂数据并在尺寸变化时调用 `_setupCanvas`. */
export function createRoll(canvas: HTMLCanvasElement): Roll {
	const roll = new Roll(canvas);
	roll.init();
	return roll;
}
