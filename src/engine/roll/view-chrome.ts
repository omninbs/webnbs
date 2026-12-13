/**
 * The roll's chrome and scale: the timeline bar, the panel and segment frames, and the zoom.
 *
 * Chrome is everything painted around the grid that the edit area is carved out of — the timeline
 * bar (progress bar plus ruler, at the top or mirrored to the bottom), the track panel column and
 * the segment editor's toolbar and lanes. Every band here is derived from a position and a height
 * instead of being stored twice, so a painter and a hit test cannot disagree about which zone a
 * pixel is in, and the setters that only change what a minimap or a thumbnail draws sit with them.
 *
 * The scale those frames are measured in lives here too: the overall `zoom`, the per-axis factors
 * and the segment editor's own horizontal zoom. The methods are mixed onto `Roll` through `view.ts`
 * with the legacy bodies unchanged.
 */

import {
	RULER_BAR_HEIGHT,
	getTimelineBarHeight,
	getTimelineBarLevel,
	setTimelineBarLevel,
	type TimelineBarLevel,
} from './config';
import type { Roll } from './roll';

/** 一条水平带 (时间栏 / 进度条 / 标尺) 的上下边与高度. */
export interface BandRect {
	top: number;
	bottom: number;
	height: number;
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
 * Timeline bar, frame metrics and zoom of `Roll`.
 *
 * Each method declares `this: Roll` because it is mixed onto the prototype: the body is the legacy
 * body with `this._x` intact, so a painter and a hit test measure the same band and lane.
 */
export const rollChromeMethods = {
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

	/** 片段轨道固定高度 (剪辑软件风格, 需要容纳音符缩略图). */
	_segLaneH(this: Roll): number {
		return 48;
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
