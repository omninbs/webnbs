/**
 * Roll camera and layout: scroll limits, the timeline bands, the row model and zoom.
 *
 * The canvas mixes three coordinate systems — a tick/layer document, an interleaved row list (NBS
 * tracks plus lyric and audio lanes) and screen pixels. Every conversion between them lives here so
 * a painter, a hit test and a gesture can never disagree about which cell a pixel is over.
 *
 * The methods are the legacy prototype methods, mixed onto `Roll` in `roll.ts`; the arithmetic and
 * the constants are unchanged, including the one extra screen of horizontal scroll margin and the
 * mirrored layout used when the timeline sits at the bottom.
 */

import {
	RULER_BAR_HEIGHT,
	getTimelineBarHeight,
	getTimelineBarLevel,
	setTimelineBarLevel,
	type TimelineBarLevel,
} from './config';
import type { Roll } from './roll';

// ============ 行模型类型 ============
/** 歌词轨道 (额外轨道): 显示在第 `after` 条 NBS 轨道下方, -1 表示所有轨道之上. */
export interface LyricLane {
	id: string;
	name: string;
	after?: number | null;
}

/** 音频轨道 (额外轨道): 机制同歌词轨道, 行内放音频块. */
export interface AudioLane {
	id: string;
	name: string;
	after?: number | null;
	volume?: number;
	muted?: boolean;
}

/** 外部注入的音频波形来源; 仅存引用, Roll 不拥有 buffer. */
export interface AudioBufferEntry {
	name?: string;
	buffer: AudioBuffer;
	duration: number;
}

/** 音频 buffer 表, key 为 bufferId. */
export type AudioBufferMap = Record<string, AudioBufferEntry>;

/** 音频块 (外部数据快照, 拖动期间由手势直接改字段再回调提交). */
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

/** 歌词块 (固定时长, 恒 >= 1 tick). */
export interface LyricClip {
	id: string;
	tick: number;
	text: string;
	duration: number;
	lane: number;
}

/** 片段编辑模式的一条轨道; 只保留布局需要的字段, 片段渲染由片段子系统负责. */
export interface SegmentLane {
	id?: string;
	name?: string;
	height: number;
	muted?: boolean;
	solo?: boolean;
	volume?: number;
	special?: { kind: string };
}

/** 交集显示的一行: NBS 轨道 / 歌词轨道 / 音频轨道. */
export type RowItem =
	| { type: 'track'; layer: number }
	| { type: 'lyric'; lane: number }
	| { type: 'audio'; lane: number };

/** 行布局: `rows` 是绘制顺序, 三个索引表把 layer / lyric lane / audio lane 映射到行号. */
export interface RowLayout {
	rows: RowItem[];
	trackRow: number[];
	lyricRow: number[];
	audioRow: number[];
}

/** 一条水平带 (时间栏 / 进度条 / 标尺) 的上下边与高度. */
export interface BandRect {
	top: number;
	bottom: number;
	height: number;
}

/** 一行的纵向显示范围: 顶边与高度 (已含行内内边距). */
export interface RowRect {
	top: number;
	h: number;
}

/** 轨道排序动画状态: `off` / `target` 以行号为键. */
export interface TrackAnimState {
	off: Record<number, number>;
	target: Record<number, number>;
	raf: number | null;
	active: boolean;
}

/** NBS 轨道 → 片段轨道的分组, 升序且不重叠. */
export interface LayerGroup {
	lane: number;
	from: number;
	to: number;
}

/** 时间栏缩略图纵轴: 'pitch' 按音高 / 'track' 按轨道位置. */
export type TimelineMapMode = 'pitch' | 'track';
/** 片段内音符预览纵轴: 'track' 按相对轨道 / 'pitch' 按音调 / 'physical' 物理音调. */
export type SegmentPreviewMode = 'track' | 'pitch' | 'physical';
/** 标注片段轨道信息: both / lane / notes / off. */
export type SegmentAnnotationMode = 'lane' | 'notes' | 'both' | 'off';
/** 时间栏位置: 'top'(默认) / 'bottom'. */
export type TimelinePosition = 'top' | 'bottom';
/** 音频块拖动时的纵向浮动目标; 片段子系统未接入时保留为不透明记录. */
export type SegmentMuteInfo = Record<number, Record<number, boolean>>;

/**
 * Camera, layout and zoom methods of `Roll`.
 *
 * Each method declares `this: Roll` because it is mixed onto the prototype: the body is the legacy
 * body with `this._x` intact, so the caller sees the same fields and the same numbers.
 */
export const rollViewMethods = {
	// ============ 横向滚动 ============
	/** 最大 scrollX: 内容宽度 − 可视宽度, 再额外留一屏余量, 允许滚出内容末尾. */
	_getMaxScrollX(this: Roll): number {
		const cellW = this._cfg ? this._cfg.cellW * this._zoomX() : 16;
		const contentWidth = Math.max(0, this.totalTicks * cellW);
		// 片段模式按侧边板宽度计算可视区, 与 _tickToScreen 的原点保持一致
		const editWidth = Math.max(0, this.displayWidth - this._editOriginX());
		if (contentWidth <= editWidth) return 0;
		const extraMargin = editWidth;
		return Math.max(0, contentWidth - editWidth + extraMargin);
	},

	/** 把 scrollX 钳制回 [0, maxScrollX]; 缩放/时间栏变化/画布尺寸变化后必须调用. */
	_clampScrollX(this: Roll): void {
		if (!Number.isFinite(this.scrollX)) this.scrollX = 0;
		this.scrollX = Math.max(0, Math.min(this._getMaxScrollX(), this.scrollX));
	},

	/** 纵向可滚动距离: 内容高度减去编辑区高度, 首行与末行都不会被滚出边界. */
	_getMaxScrollY(this: Roll): number {
		const cellH = this._cfg ? this._cfg.cellH * this._zoomY() : 16;
		const contentHeight = Math.max(0, this._rowCount() * cellH);
		return Math.max(0, contentHeight - this._visibleEditHeight());
	},

	/** 把 scrollY 钳制回 [0, maxScrollY]; 顶部始终是第一层的上边界. */
	_clampScrollY(this: Roll): void {
		if (!Number.isFinite(this.scrollY)) this.scrollY = 0;
		this.scrollY = Math.max(0, Math.min(this._getMaxScrollY(), this.scrollY));
	},

	/** 编辑区可见高度 (画布高度减去时间栏). */
	_visibleEditHeight(this: Roll): number {
		return Math.max(0, this.displayHeight - this._editOriginY());
	},

	/**
	 * 顶部导航条: 根据 x 比例滚动视图 (左右翻页).
	 *
	 * `animate = true` 时用快速缓动平滑过渡 (点击跳转), false 时直接跟手 (拖动).
	 */
	_scrollFromSliderX(this: Roll, x: number, animate: boolean): void {
		const ratio = Math.max(0, Math.min(1, x / Math.max(1, this.displayWidth)));
		const maxScroll = this._getMaxScrollX();
		const target = ratio * maxScroll;
		if (animate) {
			this._animateScrollTo(target);
			return;
		}
		this._cancelScrollAnim();
		this.scrollX = target;
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/** 平滑滚动到目标 scrollX (easeOutCubic, 120~260ms, 距离越远时长略长). */
	_animateScrollTo(this: Roll, target: number): void {
		const maxScroll = this._getMaxScrollX();
		if (!Number.isFinite(target)) return;
		let destination = target;
		if (destination < 0) destination = 0;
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

	/** 取消进行中的滚动缓动. */
	_cancelScrollAnim(this: Roll): void {
		if (this._scrollAnimRAF) {
			cancelAnimationFrame(this._scrollAnimRAF);
			this._scrollAnimRAF = null;
		}
	},

	// ============ 时间栏几何 (顶部/底部布局的唯一数据源) ============
	/**
	 * 设置「时间栏视图高度」: 'small'(默认) / 'medium' / 'large'.
	 *
	 * 高度变化必须经 setTimelinePosition 统一重算 (_tlHeight / 编辑区原点 / 歌词轨), 否则底部
	 * 布局会残留顶部布局的高度, 导致内容与时间栏错位.
	 */
	setTimelineBarHeight(this: Roll, level: TimelineBarLevel): void {
		setTimelineBarLevel(level);
		if (this._cfg) this._cfg.progressBarHeight = getTimelineBarHeight();
		this._lyricLaneBase = null;
		this.setTimelinePosition(this.timelineAtBottom ? 'bottom' : 'top');
	},

	/** 当前「时间栏视图高度」档位. */
	getTimelineBarLevel(this: Roll): TimelineBarLevel {
		return getTimelineBarLevel();
	},

	/**
	 * 时间栏位置: 'top'(默认) / 'bottom'.
	 *
	 * 底部模式: 编辑区从 y=0 开始, 时间栏绘制在画布底部 (刻度在上, 进度条在下).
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

	/** 时间栏缩略地图纵轴: 'pitch' 按音高 / 'track' 按轨道位置. */
	setTimelineMapMode(this: Roll, mode: TimelineMapMode): void {
		this.timelineMapMode = mode === 'pitch' ? 'pitch' : 'track';
		this._miniMapDirty = true;
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 片段内音符预览纵轴: 'pitch' / 'track' / 'physical' (默认), 非法值回退 'track'. */
	setSegmentPreviewMode(this: Roll, mode: SegmentPreviewMode): void {
		this.segmentPreviewMode = mode === 'pitch' || mode === 'physical' ? mode : 'track';
		this._segKeyDirty = true;
		this._segThumbCache = {};
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 片段缩略图的轨道分组: `[{ lane, from, to }]`, 升序且不重叠. */
	setLayerGroups(this: Roll, groups: LayerGroup[] | null | undefined): void {
		this._nbsLayerGroups = Array.isArray(groups) ? groups : [];
		this._annColorCache = null;
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/** 标注片段轨道信息: 'lane' 仅音轨栏 / 'notes' 仅音符面板 / 'both' / 'off'. */
	setSegmentAnnotationMode(this: Roll, mode: SegmentAnnotationMode): void {
		this.segmentAnnotationMode = mode === 'lane' || mode === 'notes' || mode === 'both' || mode === 'off'
			? mode : 'lane';
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 片段音符预览的静音信息: 「片段轨道 → 相对层 → 是否静音」, 供缩略图按静音透明度绘制. */
	setSegmentMuteInfo(this: Roll, map: SegmentMuteInfo | null | undefined): void {
		this._segmentMuteRel = map || null;
		this._segThumbCache = {};
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	/** 时间栏整体区域 (进度条 + 时间刻度标尺). */
	_timelineRect(this: Roll): BandRect {
		const tlHeight = this._tlHeight || (getTimelineBarHeight() + RULER_BAR_HEIGHT);
		// 底部模式: 预留高度 (钢琴键盘) 不能把时间栏顶出画布, 至少留出自身高度
		const bottom = this.timelineAtBottom
			? Math.max(tlHeight, this.displayHeight - this._kbReserve)
			: tlHeight;
		return { top: bottom - tlHeight, bottom: bottom, height: tlHeight };
	},

	/** 进度条 (导航条 / 音符缩略地图) 区域. */
	_progressBarRect(this: Roll): BandRect {
		const tl = this._timelineRect();
		let barH = Math.min(tl.height, this._cfg.progressBarHeight);
		if (!(barH > 0)) barH = tl.height;
		// 顶部布局: 进度条贴在时间栏上沿; 底部布局: 贴在时间栏下沿 (镜像)
		const bottom = this.timelineAtBottom ? tl.bottom : barH;
		return { top: bottom - barH, bottom: bottom, height: barH };
	},

	/** 时间刻度标尺区域 (顶部模式在进度条下方; 底部模式在进度条上方, 形成镜像). */
	_rulerRect(this: Roll): BandRect {
		const tl = this._timelineRect();
		const pb = this._progressBarRect();
		if (this.timelineAtBottom) {
			return { top: tl.top, bottom: pb.top, height: Math.max(0, pb.top - tl.top) };
		}
		return { top: pb.bottom, bottom: tl.bottom, height: Math.max(0, tl.bottom - pb.bottom) };
	},

	/** 编辑区上边界 (时间栏之外的部分). */
	_editAreaTop(this: Roll): number {
		return this.timelineAtBottom ? 0 : this._timelineRect().bottom;
	},

	/** 编辑区下边界 (时间栏之外的部分). */
	_editAreaBottom(this: Roll): number {
		return this.timelineAtBottom ? this._timelineRect().top : this.displayHeight;
	},

	/** 时间栏内分区: 'progress' 进度条 / 'ruler' 刻度标尺 / null 编辑区. */
	_timelineZoneAt(this: Roll, y: number): 'progress' | 'ruler' | null {
		const pb = this._progressBarRect();
		if (pb.height > 0 && y >= pb.top && y < pb.bottom) return 'progress';
		const rb = this._rulerRect();
		if (rb.height > 0 && y >= rb.top && y < rb.bottom) return 'ruler';
		return null;
	},

	/** 底部预留高度: 钢琴键盘展开时调用 (键盘高度), 收起时传 0. */
	setBottomReserve(this: Roll, h: number): void {
		const reserve = Math.max(0, Number(h) || 0);
		if (this._kbReserve === reserve) return;
		this._kbReserve = reserve;
		this._miniMapDirty = true;
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 依据当前模式同步 `_baseTimelineHeight`: 歌词轨道改用普通行显示, 时间栏高度恒为标尺本身. */
	_applyLyricsLaneHeight(this: Roll): void {
		if (!this._cfg) return;
		this._baseTimelineHeight = this._cfg.timelineHeight;
	},

	// ============ 坐标转换 ============
	/** 编辑区左原点: 片段模式固定为侧边板宽度, 不受 NBS 音轨栏折叠/展开影响. */
	_editOriginX(this: Roll): number {
		return this.segmentsEditMode ? this.getSegmentPanelWidth() : this._currentPanelWidth;
	},

	/** 编辑区上原点: 时间栏高度. */
	_editOriginY(this: Roll): number {
		return this._cfg.timelineHeight;
	},

	/** x → tick (向下取整). */
	_screenToTick(this: Roll, screenX: number): number {
		return Math.floor((screenX - this._editOriginX() + this.scrollX) / (this._cfg.cellW * this._zoomX()));
	},

	/** x → tick (就近取整). */
	_screenToTickNearest(this: Roll, screenX: number): number {
		return Math.round((screenX - this._editOriginX() + this.scrollX) / (this._cfg.cellW * this._zoomX()));
	},

	/** x → tick (浮点, 拖动时用于平滑位置). */
	_screenToTickFloat(this: Roll, screenX: number): number {
		return (screenX - this._editOriginX() + this.scrollX) / (this._cfg.cellW * this._zoomX());
	},

	/** y → NBS 轨道 (layer); 落在歌词轨道行或空白处返回 -1 (歌词行不允许放音符). */
	_screenToLayer(this: Roll, screenY: number): number {
		if (this.segmentsEditMode) {
			return Math.floor((screenY - this._editOriginY() + this.scrollY) / (this._cfg.cellH * this._zoomY()));
		}
		const row = this._rowAt(screenY);
		if (!Number.isFinite(row) || row < 0) return -1;
		const item = this._rowLayout().rows[row];
		if (!item || item.type !== 'track') return -1;
		return item.layer;
	},

	/** tick → 屏幕 x. */
	_tickToScreen(this: Roll, tick: number): number {
		return tick * this._cfg.cellW * this._zoomX() - this.scrollX + this._editOriginX();
	},

	/** NBS 轨道行号 (越界时落到首行 / 所有行之后, 便于绘制边界). */
	_trackRowOrEdge(this: Roll, layer: number): number {
		const row = this._rowIndexOfTrack(layer);
		if (row >= 0) return row;
		return layer < 0 ? 0 : this._rowCount();
	},

	/** 轨道行的原始基准坐标 (不含轨道排序动画偏移, 用于命中判定/DOM 定位/落点指示). */
	_layerBaseY(this: Roll, layer: number): number {
		return this._rowY(this._trackRowOrEdge(layer));
	},

	/** 轨道排序动画: 该 NBS 轨道当前的纵向动画偏移 (无动画时为 0). */
	_trackOffsetOf(this: Roll, layer: number): number {
		return this._rowOffsetOf(this._trackRowOrEdge(layer));
	},

	/** layer → 屏幕 y; 支持浮点 layer (拖动预览时整数部分定位行, 小数部分按行高偏移). */
	_layerToScreen(this: Roll, layer: number): number {
		const baseLayer = Math.floor(layer);
		const frac = layer - baseLayer;
		const row = this._trackRowOrEdge(baseLayer);
		return this._rowY(row) + this._rowOffsetOf(row) + frac * this._cfg.cellH * this._zoomY();
	},

	// ============ 行模型: NBS 轨道 + 歌词轨道 + 音频轨道 (交织显示) ============
	/**
	 * 注入歌词轨道列表.
	 *
	 * 入参是应用状态的快照, 这里复制成轻量对象再做变化检测, 只在真正变化时重绘, 避免每帧
	 * 同步都触发全量重绘.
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

	/** 歌词轨道数量. */
	_lyricLaneCount(this: Roll): number {
		return this.lyricLanes && this.lyricLanes.length ? this.lyricLanes.length : 0;
	},

	/** 某条歌词轨道的插入位置 (第几条 NBS 轨道下方, -1 = 最上方), 已按当前轨道数钳制. */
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
	 * 行布局 (带签名缓存).
	 *
	 * 行是 NBS 轨道行、歌词行、音频行的交集列表; 同一 after 桶内顺序为 NBS 轨道行 → 歌词行 →
	 * 音频行. 因为歌词行可以插在任意两条 NBS 轨道之间, 行号不再等于 layer, 一切行号换算都必须
	 * 走这里.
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

	/** NBS 轨道所在行号 (未找到返回 -1). */
	_rowIndexOfTrack(this: Roll, layer: number): number {
		const row = this._rowLayout().trackRow[layer];
		return Number.isFinite(row) ? row : -1;
	},

	/** 歌词轨道所在行号 (未找到返回 -1). */
	_rowIndexOfLyric(this: Roll, lane: number): number {
		const row = this._rowLayout().lyricRow[lane];
		return Number.isFinite(row) ? row : -1;
	},

	/** 总行数 (片段编辑模式使用自己的 lane 数). */
	_rowCount(this: Roll): number {
		// legacy 在片段模式读一个从未赋值的 SEGMENT_LANE_COUNT, 因此恒回退到 1
		if (this.segmentsEditMode) return 1;
		return this._rowLayout().rows.length;
	},

	/** 片段轨道固定高度 (剪辑软件风格, 需要容纳音符缩略图). */
	_segLaneH(this: Roll): number {
		return 48;
	},

	/** 某行的顶边 y (row 为 `_rowLayout().rows` 的索引, 不再等于 layer). */
	_rowY(this: Roll, row: number): number {
		return row * this._cfg.cellH * this._zoomY() - this.scrollY + this._editOriginY();
	},

	/** 轨道排序动画: 该行的纵向动画偏移 (键为行号, 无动画时为 0). */
	_rowOffsetOf(this: Roll, row: number): number {
		if (!this._trackAnim || !this._trackAnim.off) return 0;
		return this._trackAnim.off[row] || 0;
	},

	/** 行在屏幕上的 y (含轨道排序动画偏移). */
	_rowScreenY(this: Roll, row: number): number {
		return this._rowY(row) + this._rowOffsetOf(row);
	},

	/** 歌词轨道行的屏幕 y (含动画偏移); 轨道不存在时落到所有行之后. */
	_lyricRowScreenY(this: Roll, lane: number): number {
		const row = this._rowIndexOfLyric(lane);
		if (row < 0) return this._rowY(this._rowCount());
		return this._rowScreenY(row);
	},

	/** 命中 y 落在哪一行 (可能越界, 调用方自行判断). */
	_rowAt(this: Roll, y: number): number {
		const cellH = this._cfg.cellH * this._zoomY();
		if (!(cellH > 0)) return 0;
		return Math.floor((y - this._editOriginY() + this.scrollY) / cellH);
	},

	/** 歌词轨道所在行号 (未找到返回 -1). */
	_lyricRow(this: Roll, lane: number): number {
		return this._rowIndexOfLyric(lane);
	},

	/** y 命中的歌词轨道索引; 不是歌词行返回 -1. */
	_lyricLaneAtY(this: Roll, y: number): number {
		if (this.segmentsEditMode) return -1;
		const row = this._rowAt(y);
		const item = this._rowLayout().rows[row];
		if (!item || item.type !== 'lyric') return -1;
		return item.lane;
	},

	/** y 最接近的歌词轨道索引 (用于拖动歌词块时的纵向吸附). */
	_screenToLyricLaneFloat(this: Roll, y: number): number {
		if (this.segmentsEditMode || this._lyricLaneCount() <= 0) return 0;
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

	/** 歌词轨道行的纵向显示范围 (与 NBS 轨道行同高, 块上下留少量内边距; 含动画偏移). */
	_lyricRowRect(this: Roll, lane: number): RowRect {
		const cellH = this._cfg.cellH * this._zoomY();
		const pad = Math.min(3, cellH * 0.12);
		return { top: this._lyricRowScreenY(lane) + pad, h: Math.max(4, cellH - pad * 2) };
	},

	// ============ 音频轨道 (机制同歌词轨道, 行内放音频块) ============
	/** 注入音频轨道列表 (外部数据, 复制成只读快照后做变化检测). */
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
	 * 注入音频波形来源表 `{ id: { name, buffer, duration } }`.
	 *
	 * 仅在引用整体替换时清空波形缓存; 同一对象内追加 buffer 时保留已有峰值, 避免每次轨道编辑后
	 * 把所有波形重算一遍.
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

	/** 音频轨道数量. */
	_audioLaneCount(this: Roll): number {
		return this.audioLanes && this.audioLanes.length ? this.audioLanes.length : 0;
	},

	/** 某条音频轨道的插入位置 (第几条 NBS 轨道下方, -1 = 最上方), 已按当前轨道数钳制. */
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

	/** 音频轨道所在行号 (未找到返回 -1). */
	_rowIndexOfAudio(this: Roll, lane: number): number {
		const row = this._rowLayout().audioRow[lane];
		return Number.isFinite(row) ? row : -1;
	},

	/** 音频轨道行的屏幕 y (含动画偏移); 轨道不存在时落到所有行之后. */
	_audioRowScreenY(this: Roll, lane: number): number {
		const row = this._rowIndexOfAudio(lane);
		if (row < 0) return this._rowY(this._rowCount());
		return this._rowScreenY(row);
	},

	/** y 命中的音频轨道索引; 不是音频行返回 -1. */
	_audioLaneAtY(this: Roll, y: number): number {
		if (this.segmentsEditMode) return -1;
		const row = this._rowAt(y);
		const item = this._rowLayout().rows[row];
		if (!item || item.type !== 'audio') return -1;
		return item.lane;
	},

	/** y 最接近的音频轨道索引 (用于拖动音频块时的纵向吸附). */
	_screenToAudioLaneFloat(this: Roll, y: number): number {
		if (this.segmentsEditMode || this._audioLaneCount() <= 0) return 0;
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

	/** 音频轨道行的纵向显示范围 (与 NBS 轨道行同高; 含动画偏移). */
	_audioRowRect(this: Roll, lane: number): RowRect {
		const cellH = this._cfg.cellH * this._zoomY();
		const pad = Math.min(3, cellH * 0.12);
		return { top: this._audioRowScreenY(lane) + pad, h: Math.max(4, cellH - pad * 2) };
	},

	// ============ 片段编辑模式的布局骨架 ============
	/** 片段模式侧边板宽度 (固定). */
	getSegmentPanelWidth(this: Roll): number {
		return 120;
	},

	/** 画布内片段工具栏的顶边: 时间栏在顶部时贴在其下方, 在底部时贴画布顶边. */
	getSegmentToolbarTop(this: Roll): number {
		return this._editAreaTop() + 6;
	},

	/** 画布内片段工具栏高度. */
	getSegmentToolbarHeight(this: Roll): number {
		return 34;
	},

	/** 片段绘画区顶边 = 工具栏底部 + 间距. */
	getSegmentAreaTop(this: Roll): number {
		return this.getSegmentToolbarTop() + this.getSegmentToolbarHeight() + 10;
	},

	/** 片段绘画区纵向滚动位置. */
	getSegmentScrollY(this: Roll): number {
		return this._segScrollY || 0;
	},

	/** 片段轨道的纵向滚动写入点: 夹紧到内容范围, 变化时通知外部侧边板. */
	_setSegmentScrollY(this: Roll, value: number): void {
		const previous = this._segScrollY || 0;
		this._segScrollY = value;
		this._segClampScroll();
		if (this._segScrollY !== previous && typeof this.onSegmentScroll === 'function') {
			this.onSegmentScroll(this._segScrollY);
		}
	},

	/** 片段轨道总高度. */
	_segTotalHeight(this: Roll): number {
		const lanes = this.segmentLanes || [];
		let total = 0;
		for (const lane of lanes) total += lane.height;
		return total;
	},

	/** 片段绘画区纵向滚动钳制. */
	_segClampScroll(this: Roll): void {
		const areaH = Math.max(0, this._editAreaBottom() - this.getSegmentAreaTop());
		const max = Math.max(0, this._segTotalHeight() - areaH + 16);
		if (!Number.isFinite(this._segScrollY)) this._segScrollY = 0;
		this._segScrollY = Math.max(0, Math.min(max, this._segScrollY));
	},

	/** Alt+滚轮: 等比调整所有片段轨道高度 (28~180px). */
	_segScaleLaneHeights(this: Roll, factor: number): void {
		const lanes = this.segmentLanes || [];
		for (const lane of lanes) {
			lane.height = Math.max(28, Math.min(180, lane.height * factor));
		}
		this._segClampScroll();
		if (this.onSegmentLaneHeightChange) this.onSegmentLaneHeightChange();
		this._fullRedrawNeeded = true;
		this.requestRender();
	},

	// ============ 缩放 ============
	/** 横向缩放系数: 片段模式用独立的 `_segZoomX`, NBS 模式为整体 `zoom`. */
	_zoomX(this: Roll): number {
		// 片段模式使用独立的横向缩放, 不受 NBS 模式缩放影响
		// NBS 模式已删除横向分轴缩放 (zoomX 恒为 1), 仅整体缩放
		if (this.segmentsEditMode) return this._segZoomX || 1;
		return this.zoom;
	},

	/** 纵向缩放系数: 整体 `zoom` × 分轴 `zoomY`. */
	_zoomY(this: Roll): number {
		return this.zoom * (this.zoomY || 1);
	},

	/** 设置整体缩放 (0.15~4); 给出锚点时保持锚点对应的世界坐标不变. */
	setZoom(this: Roll, zoom: number, anchorX?: number, anchorY?: number): void {
		const newZoom = Math.max(0.15, Math.min(4, zoom));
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

	/**
	 * 分轴缩放: axis = 'x' 横向 / 'y' 纵向.
	 *
	 * 片段模式的横向缩放统一走 zoomSegment (以播放指示器为锚点), 这里的 anchorX 仅 NBS 模式使用.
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
		} else if (this.segmentsEditMode) {
			this.zoomSegment(factor);
			return;
		} else {
			// NBS 模式: 横向缩放已删除, Ctrl+滚轮等同普通滚轮 (整体缩放, 保持鼠标锚点)
			const cx = anchorX !== undefined
				? anchorX : (this._currentPanelWidth + (this.displayWidth - this._currentPanelWidth) / 2);
			const wx = (cx - this._editOriginX() + this.scrollX) / Math.max(0.0001, cellW * this._zoomX());
			this.zoom = Math.max(0.15, Math.min(4, (this.zoom || 1) * factor));
			this.scrollX = wx * cellW * this._zoomX() - cx + this._editOriginX();
			this._clampScrollX();
		}
		this._fullRedrawNeeded = true;
		// 用 RAF 合并高频滚轮事件: 同步 render 会在连续滚轮时阻塞主线程
		this.requestRender();
	},

	/**
	 * 双指横向缩放 (NBS 模式): 只改每 tick 像素宽度, 行高保持不变.
	 *
	 * 通过反向调整 zoomY 抵消 zoom 对纵向单元高度的影响; 双指自由缩放时纵向由
	 * `setZoomAxis('y')` 独立控制, 因此 skipRowCompensation 为真时跳过补偿.
	 */
	_pinchZoomHorizontal(this: Roll, factor: number, anchorX?: number, anchorY?: number, skipRowCompensation?: boolean): void {
		if (!Number.isFinite(factor) || factor <= 0.05) return;
		if (this.segmentsEditMode) {
			this.zoomSegment(factor);
			return;
		}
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

	/** 片段缩放的持久化: 交给应用层写存储, 引擎自己不动 localStorage. */
	_persistSegmentZoom(this: Roll): void {
		if (this.onSegmentZoomPersist) this.onSegmentZoomPersist(this._segZoomX);
	},

	/** 片段模式最大横向缩放: 每 tick 不超过 12.5px (100px 内最多 8 tick). */
	_segMaxZoomX(this: Roll): number {
		const cellW = Math.max(1, this._cfg ? this._cfg.cellW : 32);
		return Math.max(0.05, 12.5 / cellW);
	},

	/**
	 * 连续缩放窗口期: 期间跳过昂贵的缩略图绘制, 停手约 220ms 后补一帧完整重绘.
	 *
	 * 滚轮缩放最容易掉帧, 而缩略图是片段视图里唯一的重活, 降级它就能保持跟手.
	 */
	_markZooming(this: Roll): void {
		this._zoomEndAt = performance.now() + 220;
		if (this._zoomEndTimer) return;
		this._zoomEndTimer = window.setTimeout(() => {
			this._zoomEndTimer = null;
			if (performance.now() < (this._zoomEndAt || 0)) {
				this._markZooming();
				return;
			}
			this._zoomEndAt = 0;
			this._fullRedrawNeeded = true;
			this.requestRender();
		}, 230);
	},

	/** 是否处于连续缩放窗口期. */
	_isZooming(this: Roll): boolean {
		return !!(this._zoomEndAt && performance.now() < this._zoomEndAt);
	},

	/**
	 * 片段模式缩放 (唯一入口): 以播放指示器所在 tick 为锚点, 缩放前后该 tick 的屏幕位置不变.
	 *
	 * 播放中取插值后的播放头 tick, 所以指示器移动时缩放也不会跳变.
	 */
	zoomSegment(this: Roll, factor: number): boolean {
		if (!this.segmentsEditMode) return false;
		if (!Number.isFinite(factor) || factor <= 0.05) return false;
		const cur = this._segZoomX || 1;
		const next = Math.max(this._segMinZoomX(), Math.min(this._segMaxZoomX(), cur * factor));
		if (Math.abs(next - cur) < 1e-9) return false;  // 已到上下限
		const cellW = this._cfg.cellW;
		const originX = this._editOriginX();
		const w = this.displayWidth;
		const visW = Math.max(1, w - originX);

		// 锚点 = 播放指示器; 没有播放头时退化为视口中心对应的 tick
		let anchor = this._getDisplayTick();
		if (!Number.isFinite(anchor)) {
			anchor = (this.scrollX + visW / 2) / Math.max(0.0001, cellW * cur);
		}
		anchor = Math.max(0, anchor);

		// 锚点在缩放前的屏幕位置; 已经滚出可视区时先把它放到视口中心
		let xBefore = anchor * cellW * cur - this.scrollX + originX;
		if (xBefore < originX || xBefore > w) xBefore = originX + visW / 2;

		this._segZoomX = next;
		this.scrollX = anchor * cellW * next + originX - xBefore;
		this._clampScrollX();
		this._keepPlayheadVisible();
		this._persistSegmentZoom();
		this._markZooming();
		this._fullRedrawNeeded = true;
		this.requestRender();
		return true;
	},

	/** 缩放后保证播放头仍在可视区 (居中跟随时由 render 自动跟随, 无需处理). */
	_keepPlayheadVisible(this: Roll): void {
		if (!this.isPlaying) return;
		const fs = this._followState();
		if (fs.centered) return;
		const tick = this._getDisplayTick();
		if (!Number.isFinite(tick)) return;
		const cellW = this._cfg.cellW * this._zoomX();
		const originX = this._editOriginX();
		const x = tick * cellW - this.scrollX + originX;
		if (x < originX || x > this.displayWidth) {
			this.scrollX = Math.max(0, tick * cellW);
		}
		this._clampScrollX();
	},

	/** 片段模式轨道高度缩放 (Alt+滚轮), 与横向缩放分离. */
	zoomSegmentLanes(this: Roll, factor: number): void {
		if (!Number.isFinite(factor) || factor <= 0.05) return;
		this._segScaleLaneHeights(factor);
	},

	/** 片段模式最小横向缩放: 恰好显示全曲 (不允许比全曲更小). */
	_segMinZoomX(this: Roll): number {
		const visW = Math.max(1, this.displayWidth - this.getSegmentPanelWidth());
		const total = Math.max(1, this.totalTicks || 1);
		const cellW = Math.max(1, this._cfg ? this._cfg.cellW : 32);
		// 恰好显示全曲所需的缩放; 必须夹在 [极小值, 最大缩放] 内
		const fit = visW / total / cellW;
		return Math.max(0.12 / cellW, Math.min(this._segMaxZoomX(), fit));
	},

	/**
	 * 片段模式默认横向缩放: 约 176 tick 占满可视宽度.
	 *
	 * useSaved 为真时优先沿用 `savedSegmentZoomX` (由应用层从存储读入); 引擎不读存储.
	 */
	initSegmentZoomDefault(this: Roll, useSaved: boolean): void {
		const cellW = Math.max(1, this._cfg ? this._cfg.cellW : 32);
		const maxZ = this._segMaxZoomX();
		if (useSaved) {
			const saved = this.savedSegmentZoomX;
			if (typeof saved === 'number' && Number.isFinite(saved) && saved > 0) {
				this._segZoomX = Math.max(this._segMinZoomX(), Math.min(maxZ, saved));
				this._segZoomInit = true;
				this._clampScrollX();
				return;
			}
		}
		const visW = Math.max(1, this.displayWidth - this.getSegmentPanelWidth());
		const def = (visW / 176) / cellW;
		this._segZoomX = Math.max(this._segMinZoomX(), Math.min(maxZ, def));
		this._segZoomInit = true;
		this._clampScrollX();
		this.onSegmentZoomPersist?.(this._segZoomX);
	},

	/** 重置分轴缩放; 片段模式回到默认横向缩放并回到原点. */
	resetZoomAxis(this: Roll): void {
		if (this.segmentsEditMode) {
			this.initSegmentZoomDefault(false);
			this.scrollX = 0;
			this._segScrollY = 0;
		} else {
			this.zoomX = 1;
			this.zoomY = 1;
		}
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 当前整体缩放. */
	getZoom(this: Roll): number {
		return this.zoom;
	},

	/** 滚动到某个 tick 居中. */
	scrollToTick(this: Roll, tick: number): void {
		const centerX = this.displayWidth / 2;
		this.scrollX = tick * this._cfg.cellW * this._zoomX() + this._editOriginX() - centerX;
		this.scrollX = Math.max(0, this.scrollX);
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 某个 tick 当前的屏幕 x. */
	getCurrentTickScreenX(this: Roll, tick: number): number {
		return tick * this._cfg.cellW * this._zoomX() - this.scrollX + this._editOriginX();
	},

	// ============ 面板宽度 / 折叠动画 ============
	/** 根据最长音轨名称计算所需面板宽度 (桌面 220~320, 移动端 134~250). */
	_calculatePanelWidth(this: Roll): number {
		const ctx = this.ctx;
		if (!ctx) return this._cfg.sidePanelWidth;
		ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
		let longestW = 0;
		for (let layer = 0; layer < this.trackCount; layer++) {
			const info = this.getTrackInfo(layer);
			const name = info.name || 'Layer ' + (layer + 1);
			const w = ctx.measureText(name).width;
			if (w > longestW) longestW = w;
		}
		const minW = this._isDesktop ? 220 : 134;
		const maxW = this._isDesktop ? 320 : 250;
		return Math.max(minW, Math.min(maxW, Math.ceil(longestW) + 120));
	},

	/** 更新面板宽度 (音轨变化时调用); 片段模式固定为侧边板宽度. */
	updatePanelWidth(this: Roll): void {
		if (this._panelAnimating) return;
		// 片段模式不绘制音轨信息栏, 宽度必须固定为侧边板宽度
		// (不写 _panelTargetWidth: 它保存的是 NBS 音轨栏的折叠状态, 退出时要还原)
		if (this.segmentsEditMode) {
			this._currentPanelWidth = this.getSegmentPanelWidth();
			return;
		}
		const newWidth = this._calculatePanelWidth();
		if (this._panelTargetWidth > 0) {
			this._currentPanelWidth = newWidth;
			this._panelTargetWidth = newWidth;
		}
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 设置面板折叠/展开 (带动画, 250ms easeOutCubic); 片段模式忽略. */
	setPanelCollapsed(this: Roll, collapsed: boolean): void {
		if (this.segmentsEditMode) return;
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

	/** 面板宽度动画帧 (250ms easeOutCubic). */
	_animatePanel(this: Roll): void {
		// 动画途中进入片段模式: 立即终止, 避免继续改写左边界宽度
		if (this.segmentsEditMode) {
			this._panelAnimating = false;
			this._currentPanelWidth = this.getSegmentPanelWidth();
			this._fullRedrawNeeded = true;
			this.render();
			return;
		}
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

/** 混入 `Roll` 的相机/布局方法签名. */
export type RollViewMethods = typeof rollViewMethods;
