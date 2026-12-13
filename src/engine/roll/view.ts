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
	LayerGroup,
	SegmentAnnotationMode,
	SegmentMuteInfo,
	SegmentPreviewMode,
	TimelineMapMode,
	TimelinePosition,
} from './view-chrome';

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

	...rollChromeMethods,
};

/** 混入 `Roll` 的相机/布局方法签名. */
export type RollViewMethods = typeof rollViewMethods;
