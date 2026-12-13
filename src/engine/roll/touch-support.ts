/**
 * Touch support of the roll canvas: the fields a press owns, the conversions it needs, pinch zoom,
 * the long-press feedback and the edge auto-scroll.
 *
 * The state values exist only because of a touch, so this module is their only writer: the mouse
 * layer adds the drag fields the two inputs share, `initTouchState` seeds the rest before the
 * listeners run, and the conversions are the legacy ones — a marquee holds grid coordinates so
 * scrolling cannot move it, a ruler or playhead drag writes a fractional tick through `onSeek`.
 *
 * The feedback and the auto-scroll are the two loops a resting finger can start: the long press
 * holds its last frame until the release opens a menu, the auto-scroll keeps the marquee fed while
 * the pointer sits at the editing edge. Neither decides what a gesture means; that is `touch.ts`.
 */

import type { TrackPanelHit } from './interactions';
import type { Roll, RollNote } from './roll';

// ============ 触摸状态 ============
/** 触摸状态机的模式; 每次按下/抬起只在其中一种. */
export type TouchMode =
	| 'none'
	| 'tap'
	| 'longpress-anim'
	| 'select'
	| 'drag-select'
	| 'pan'
	| 'zoom'
	| 'paint'
	| 'progress-drag'
	| 'timeline-drag'
	| 'playhead-drag'
	| 'volume-knob'
	| 'track-btn'
	| 'track-drag-pending'
	| 'track-drag'
	| 'lyric-blank'
	| 'audio-blank'
	| 'seg-blank';

/** 选区矩形: 网格坐标 (tick/layer), 因此滚动时不会漂移. */
export interface SelectionRect {
	tick1: number;
	layer1: number;
	tick2: number;
	layer2: number;
}

/** 音量旋钮的触摸拖动状态. */
interface VolumeKnobDrag {
	layer: number;
	startY: number;
	startVal: number;
	touch?: boolean;
	lastVal?: number;
}

/**
 * 触摸层自己的瞬时状态.
 *
 * 与鼠标共用的字段 (`_timelineDrag*`, `_trackDrag*`, `_edge*`, `_lastPaint*`, `_lastMouse*`,
 * `_suppressNextClick`) 由 `interactions.ts` 增补到 `Roll` 上, 这里不再重复声明; 只有纯触摸状态才
 * 进入这个接口, 以免两个输入层各写一份初值.
 */
export interface TouchState {
	_touchMode: TouchMode;
	_touchStartTime: number;
	_touchStartX: number;
	_touchStartY: number;
	_lastTouchX: number;
	_lastTouchY: number;
	_touchMoved: boolean;
	/** 双指间距: 总距离与初始横/纵间距 (分轴自由缩放). */
	_pinchDist: number;
	_pinchMidX: number;
	_pinchMidY: number;
	_pinchDX0: number;
	_pinchDY0: number;
	_pinchLastDX: number;
	_pinchLastDY: number;
	_pinchAxis: 'x' | 'y' | null;
	_longPressTimer: number | null;
	_longPressFired: boolean;
	_longPressIsOnNote: boolean;
	_touchedNote: RollNote | null;
	/** 长按反馈动画: 放大到 1.22 并保持最后一帧, 松开时缩小回 1. */
	_lpActive: boolean;
	_lpAnimStart: number;
	_lpAnimDuration: number;
	_isAnimating: boolean;
	_animStartTime: number;
	_animDuration: number;
	_animNoteIds: string[] | null;
	_animHoldAtEnd: boolean;
	_animShrinking: boolean;
	_shrinkStartTime: number;
	_shrinkFromScale: number;
	/** 片段编辑模式空白区的滑动主轴: null / 'scroll' (上下滚动) / 'seek' (拖动播放头). */
	_segBlankAxis: 'scroll' | 'seek' | null;
	/** 音轨面板按下等待 touchend 触发的按钮. */
	_pendingTrackButton: TrackPanelHit | null;
	_pendingTrackClientX: number;
	_pendingTrackClientY: number;
	_trackDragTimer: number | null;
	_trackDragStartY: number;
}

/** 触摸层读写的 roll: 公共相机/布局方法 + 触摸瞬时状态. */
export type TouchRoll = Roll & TouchState;

/**
 * 写入触摸状态机的初值, 与 legacy 构造函数一致.
 *
 * 监听装上之前模式/间距/动画字段全部归零, 长按时长取反馈的默认值, 因此同一个 `Roll` 重新绑定时
 * 不会带着上一次手势的残留. 由 `bindTouchEvents` 在挂监听之前调用一次.
 */
export function initTouchState(roll: TouchRoll): void {
	roll._touchMode = 'none';
	roll._touchStartTime = 0;
	roll._touchStartX = 0;
	roll._touchStartY = 0;
	roll._lastTouchX = 0;
	roll._lastTouchY = 0;
	roll._pinchDist = 0;
	roll._pinchMidX = 0;
	roll._pinchMidY = 0;
	roll._touchMoved = false;
	roll._pinchDX0 = 0;
	roll._pinchDY0 = 0;
	roll._pinchLastDX = 0;
	roll._pinchLastDY = 0;
	roll._pinchAxis = null;
	roll._segBlankAxis = null;
	roll._longPressTimer = null;
	roll._longPressFired = false;
	roll._longPressIsOnNote = false;
	roll._touchedNote = null;
	roll._isAnimating = false;
	roll._animStartTime = 0;
	roll._animNoteIds = null;
	roll._animDuration = 1000;
	roll._animHoldAtEnd = false;
	roll._animShrinking = false;
	roll._shrinkStartTime = 0;
	roll._shrinkFromScale = 1;
	roll._lpActive = false;
	roll._lpAnimStart = 0;
	roll._lpAnimDuration = LONG_PRESS_ANIM_MS;
	roll._pendingTrackButton = null;
	roll._pendingTrackClientX = 0;
	roll._pendingTrackClientY = 0;
	roll._trackDragTimer = null;
}

// ============ 状态转换 ============
// `roll.ts` 把 `_selectionRect` 声明成屏幕矩形, 但本机、legacy 与绘制层都用网格矩形.
/** 读取选框的网格矩形 (声明处的屏幕矩形形状只用于兼容). */
export function selectionRect(roll: Roll): SelectionRect | null {
	return roll._selectionRect as unknown as SelectionRect | null;
}

/** 写入选框的网格矩形. */
export function setSelectionRect(roll: Roll, rect: SelectionRect | null): void {
	roll._selectionRect = rect as unknown as Roll['_selectionRect'];
}

/** 读取音量旋钮的触摸拖动状态. */
export function volumeKnobDrag(roll: Roll): VolumeKnobDrag | null {
	return roll._volumeKnobDrag as VolumeKnobDrag | null;
}

/** 框选坐标收敛到有效网格: 指针移到音轨栏/时间栏/画布外时跟到边缘. */
function clampSelTick(tick: number): number {
	return Number.isFinite(tick) ? Math.max(0, tick) : 0;
}

function clampSelLayer(roll: Roll, layer: number, y: number): number {
	const maxLayer = Math.max(0, (roll.trackCount | 0) - 1);
	if (!Number.isFinite(layer) || layer < 0) {
		// 无法映射到轨道行 (时间栏 / 歌词行 / 画布外): 按上下位置贴到边缘
		if (typeof y === 'number' && roll.trackCount > 0) {
			const lastRow = roll._rowIndexOfTrack(roll.trackCount - 1);
			if (lastRow >= 0) {
				const lastBottom = roll._rowScreenY(lastRow) + roll._cfg.cellH * roll._zoomY();
				if (y >= lastBottom) return maxLayer;
			}
		}
		return 0;
	}
	return Math.min(maxLayer, layer);
}

/** 从屏幕坐标创建选择矩形: 只保存网格坐标 (tick/layer). */
export function makeSelectionRect(roll: Roll, x1: number, y1: number, x2: number, y2: number): SelectionRect {
	return {
		tick1: clampSelTick(roll._screenToTick(x1)),
		layer1: clampSelLayer(roll, roll._screenToLayer(y1), y1),
		tick2: clampSelTick(roll._screenToTick(x2)),
		layer2: clampSelLayer(roll, roll._screenToLayer(y2), y2),
	};
}

/** 由固定的网格锚点与当前指针位置生成选择矩形 (滚动翻页后锚点仍指向同一格). */
export function selectionRectTo(roll: Roll, x2: number, y2: number): SelectionRect {
	return {
		tick1: roll._selectStartTick,
		layer1: roll._selectStartLayer,
		tick2: clampSelTick(roll._screenToTick(x2)),
		layer2: clampSelLayer(roll, roll._screenToLayer(y2), y2),
	};
}

/** 片段模式纵向滚动 (legacy `_setSegmentScrollY`): 写入后立即夹紧. */
export function setSegmentScrollY(roll: Roll, value: number): void {
	roll._segScrollY = value;
	roll._segClampScroll();
}

/** 片段模式空白区是否命中片段绘画区 (时间栏之外). */
export function segmentAreaContains(roll: Roll, y: number): boolean {
	return y >= roll.getSegmentAreaTop() && y < roll._editAreaBottom();
}

/** 时间值跟随指针: 标尺与播放头拖动共用, 不取整. */
export function scrubTo(roll: TouchRoll, x: number): void {
	const tick = Math.max(0, roll._screenToTickFloat(x));
	roll.playheadTick = tick;
	roll.redrawPlaybackOverlay();
	roll._fullRedrawNeeded = true;
	roll.requestRender();
	roll._intents?.onSeek?.(tick);
}

/** 片段模式空白区水平滑动: 时间连续跟随手指. */
export function segSeekToX(roll: TouchRoll, x: number): void {
	const tick = roll._screenToTickFloat(x);
	if (!Number.isFinite(tick)) return;
	roll.seekToTick(Math.max(0, tick));
}

/** 结束音量旋钮拖动: 提交最终音量 (触摸不走指针锁定). */
export function finishKnobDrag(roll: Roll): void {
	const drag = volumeKnobDrag(roll);
	if (!drag) return;
	roll._volumeKnobDrag = null;
	roll._mouseDown = false;
	const info = roll.getTrackInfo(drag.layer);
	const finalValue = drag.lastVal !== undefined
		? drag.lastVal
		: (info.volume !== undefined ? info.volume : 100);
	roll._commitTrackVolume(drag.layer, finalValue);
}

// ============ 双指缩放 ============
/**
 * 双指移动: 分轴自由缩放, 两指中点跟随手指平移.
 *
 * 横向间距比例驱动时间轴缩放, 纵向间距比例驱动行高缩放, 两个方向各自变化超过 2px 才应用 (避免抖
 * 动); 片段模式下分别走 `zoomSegment` / `zoomSegmentLanes`, 中点的位移转成滚动量.
 */
export function applyPinchZoom(roll: TouchRoll, e: TouchEvent): void {
	const t1 = e.touches[0];
	const t2 = e.touches[1];
	const pinchDx = t1.clientX - t2.clientX;
	const pinchDy = t1.clientY - t2.clientY;
	const dist = Math.sqrt(pinchDx * pinchDx + pinchDy * pinchDy);
	const rect = roll.canvas.getBoundingClientRect();
	const cx = (t1.clientX + t2.clientX) / 2 - rect.left;
	const cy = (t1.clientY + t2.clientY) / 2 - rect.top;
	const dxAbs = Math.abs(pinchDx);
	const dyAbs = Math.abs(pinchDy);
	// 自由缩放: 横向间距比例 → 时间轴缩放, 纵向间距比例 → 行高缩放, 无主轴锁定
	// 两个方向相互独立, 各自变化超过 2px 才应用, 避免抖动
	const lastDX = roll._pinchLastDX || 1;
	const lastDY = roll._pinchLastDY || 1;
	if (Math.abs(dxAbs - lastDX) > 2) {
		const fx = dxAbs / Math.max(1, lastDX);
		roll._pinchLastDX = dxAbs;
		if (roll.segmentsEditMode) roll.zoomSegment(fx);
		else roll._pinchZoomHorizontal(fx, cx, cy, true);
	}
	if (Math.abs(dyAbs - lastDY) > 2) {
		const fy = dyAbs / Math.max(1, lastDY);
		roll._pinchLastDY = dyAbs;
		if (roll.segmentsEditMode) roll.zoomSegmentLanes(fy);
		else roll.setZoomAxis('y', fy, cx, cy);
	}
	roll._pinchDist = dist;
	const panX = roll._lastTouchX - cx;
	const panY = roll._lastTouchY - cy;
	if (Math.abs(panX) > 1 || Math.abs(panY) > 1) {
		roll._touchMoved = true;
		roll.scrollX = Math.max(0, roll.scrollX + panX);
		if (roll.segmentsEditMode) {
			setSegmentScrollY(roll, Math.max(0, (roll._segScrollY || 0) + panY));
		} else {
			roll.scrollY = roll.scrollY + panY;
			roll._clampScrollY();
		}
	}
	roll._lastTouchX = cx;
	roll._lastTouchY = cy;
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

// ============ 长按反馈 ============
/** 长按触发延迟 (ms), 与 legacy 的 LONG_PRESS_DELAY 一致. */
const LONG_PRESS_DELAY = 600;
/** 长按反馈/收起的时长 (ms). */
export const LONG_PRESS_ANIM_MS = 360;
const LONG_PRESS_FADE_MS = 160;

/**
 * 启动长按计时; 到期后播放反馈动画并切到 `longpress-anim`.
 *
 * 无论按在音符还是空白处都播放 (legacy 的稳定触控反馈): 音符放大 + 手指位置的扩散环, 完成后
 * 保持最后一帧, 松手弹菜单, 移动则转成拖拽/框选.
 */
export function _startLongPressTimer(roll: TouchRoll, note: RollNote | null): void {
	_cancelLongPress(roll);
	roll._longPressFired = false;
	roll._longPressIsOnNote = !!note;
	roll._longPressTimer = window.setTimeout(() => {
		roll._longPressFired = true;
		const selectedIds = Object.keys(roll.selectedNotes);
		_startLongPressAnimation(roll, selectedIds);
		roll._touchMode = 'longpress-anim';
	}, LONG_PRESS_DELAY);
}

/** 取消长按计时并复位触发标记. */
export function _cancelLongPress(roll: TouchRoll): void {
	if (roll._longPressTimer) {
		clearTimeout(roll._longPressTimer);
		roll._longPressTimer = null;
	}
	roll._longPressFired = false;
}

/** 长按反馈: 360ms 内放大到 1.22 并保持最后一帧. */
export function _startLongPressAnimation(roll: TouchRoll, noteIds: string[]): void {
	roll._isAnimating = true;
	roll._animHoldAtEnd = false;
	roll._animShrinking = false;
	// 长按反馈使用更快的独立时长, 避免沿用播放高亮的 1000ms 而显得迟钝
	roll._lpAnimDuration = LONG_PRESS_ANIM_MS;
	roll._animStartTime = performance.now();
	roll._animNoteIds = noteIds;
	roll._lpActive = true;
	roll._lpAnimStart = performance.now();
	const animate = (timestamp: number): void => {
		if (!roll._isAnimating || roll._animShrinking) return;
		const elapsed = timestamp - roll._animStartTime;
		if (elapsed >= roll._lpAnimDuration) {
			roll._animHoldAtEnd = true;
			roll.render();
			return;
		}
		roll.render();
		requestAnimationFrame(animate);
	};
	requestAnimationFrame(animate);
}

/** 淡出长按反馈: 从当前 scale 缓出到 1, 并收起扩散环. */
export function _fadeOutAnimation(roll: TouchRoll): void {
	roll._lpActive = false;
	if (roll._isAnimating || roll._animHoldAtEnd) {
		roll._animShrinking = true;
		roll._shrinkStartTime = performance.now();
		roll._shrinkFromScale = _getAnimationScale(roll);
		roll._isAnimating = false;
		roll._animHoldAtEnd = false;
		const shrinkStep = (): void => {
			if (!roll._animShrinking) return;
			const elapsed = performance.now() - roll._shrinkStartTime;
			if (elapsed >= LONG_PRESS_FADE_MS) {
				roll._animShrinking = false;
				roll._animNoteIds = null;
				roll._shrinkFromScale = 1;
				roll.render();
				return;
			}
			roll.render();
			requestAnimationFrame(shrinkStep);
		};
		requestAnimationFrame(shrinkStep);
	} else {
		roll._animNoteIds = null;
		roll._animShrinking = false;
		roll.render();
	}
}

/** 长按反馈当前的音符缩放倍数 (放大 ease-out, 缩小 ease-out cubic). */
function _getAnimationScale(roll: TouchRoll): number {
	if (roll._animShrinking) {
		const t = Math.min(1, (performance.now() - roll._shrinkStartTime) / LONG_PRESS_FADE_MS);
		const eased = 1 - Math.pow(1 - t, 3);
		const from = roll._shrinkFromScale || 1.22;
		return from + (1 - from) * eased;
	}
	if (!roll._isAnimating && !roll._animHoldAtEnd) return 1;
	if (roll._animHoldAtEnd) return 1.22;
	const elapsed = performance.now() - roll._animStartTime;
	const dur = roll._lpAnimDuration || roll._animDuration || LONG_PRESS_ANIM_MS;
	if (elapsed >= dur) return 1.22;
	const t = elapsed / dur;
	const easedT = 1 - Math.pow(1 - t, 2.5);
	return 1 + 0.22 * easedT;
}

/** 长按松手: 先缩小再弹菜单; 音符菜单走交互层, 空白菜单直接请求应用层. */
export function _showLongPressMenu(roll: TouchRoll, onNote: boolean, hasSelection: boolean): void {
	_fadeOutAnimation(roll);
	window.setTimeout(() => {
		if (onNote || hasSelection) roll._showContextMenu();
		else roll._intents?.onContextMenu?.(roll._touchStartX, roll._touchStartY, [], true);
	}, 80);
}

// ============ 边缘自动滚动 ============
/**
 * 指针进入编辑区边缘 80px 内时启动逐帧滚动; 越靠近边缘越快, 速度夹在 1..24px/帧.
 *
 * 左边界外 (relX <= 0) 全速向左: 快速拖动会跳过触发窗口, 按比例调速会"贴边不滚". 片段模式
 * 的纵向滚动走独立的 `_segScrollY`; 滚动后按固定的网格锚点重算选框.
 */
export function _startEdgeAutoScroll(roll: TouchRoll, screenX: number, screenY: number): void {
	const EDGE = 80;
	const MAX_SPEED = 24;
	const MIN_SPEED = 1;
	const pw = roll._currentPanelWidth;
	// 片段模式的编辑区从片段区顶部开始 (时间栏在顶部/底部两种布局都适用)
	const th = roll.segmentsEditMode ? roll.getSegmentAreaTop() : roll._cfg.timelineHeight;
	const editW = roll.displayWidth - pw;
	const editH = roll._editAreaBottom() - th;
	let dx = 0;
	let dy = 0;
	// 纵向只在编辑区域内检测
	if (screenY > th) {
		const relX = screenX - pw;
		const relY = screenY - th;
		if (relX <= 0) {
			dx = -MAX_SPEED;
		} else if (relX < EDGE) {
			const ratioX = 1 - relX / EDGE;
			dx = -(MIN_SPEED + (MAX_SPEED - MIN_SPEED) * ratioX);
		} else if (relX > editW - EDGE) {
			const ratioX2 = 1 - (editW - relX) / EDGE;
			dx = MIN_SPEED + (MAX_SPEED - MIN_SPEED) * ratioX2;
		}
		if (relY < EDGE) {
			const ratioY = 1 - relY / EDGE;
			dy = -(MIN_SPEED + (MAX_SPEED - MIN_SPEED) * ratioY);
		} else if (relY > editH - EDGE) {
			const ratioY2 = 1 - (editH - relY) / EDGE;
			dy = MIN_SPEED + (MAX_SPEED - MIN_SPEED) * ratioY2;
		}
	}
	if (dx !== 0 || dy !== 0) {
		if (!roll._edgeScrollRAF) {
			roll._edgeScrollDx = dx;
			roll._edgeScrollDy = dy;
			roll._edgeScrollRAF = requestAnimationFrame(function loop(): void {
				const maxSx = roll._getMaxScrollX();
				roll.scrollX = Math.max(0, Math.min(maxSx, roll.scrollX + (roll._edgeScrollDx || 0)));
				if (roll.segmentsEditMode) {
					// 片段模式纵向滚动使用独立 _segScrollY
					if (roll._edgeScrollDy) setSegmentScrollY(roll, (roll._segScrollY || 0) + roll._edgeScrollDy);
				} else {
					roll.scrollY = roll.scrollY + (roll._edgeScrollDy || 0);
					roll._clampScrollY();
				}
				// 滚动后重新计算选择框: 锚点固定为网格坐标, 当前角跟随指针
				if (roll._edgeCurrentX != null) {
					const curY = roll._edgeCurrentY ?? 0;
					if (roll._isSelecting && selectionRect(roll)) {
						const rect = selectionRectTo(roll, roll._edgeCurrentX, curY);
						setSelectionRect(roll, rect);
						roll._selectByRect(rect.tick1, rect.layer1, rect.tick2, rect.layer2, roll._edgeAdditive || false);
					}
				}
				roll._fullRedrawNeeded = true;
				roll.render();
				if (roll._edgeScrollRAF) roll._edgeScrollRAF = requestAnimationFrame(loop);
			});
		}
		roll._edgeScrollDx = dx;
		roll._edgeScrollDy = dy;
	} else {
		// 在非边缘区域, 更新方向但不停止 RAF (保持平滑)
		roll._edgeScrollDx = 0;
		roll._edgeScrollDy = 0;
	}
}

/** 记录指针位置并重算边缘滚动速度. */
export function _updateEdgeAutoScroll(roll: TouchRoll, screenX: number, screenY: number, additive: boolean): void {
	roll._edgeCurrentX = screenX;
	roll._edgeCurrentY = screenY;
	roll._edgeAdditive = !!additive;
	_startEdgeAutoScroll(roll, screenX, screenY);
}

/** 停止边缘滚动并清空指针位置. */
export function _stopEdgeAutoScroll(roll: TouchRoll): void {
	if (roll._edgeScrollRAF) {
		cancelAnimationFrame(roll._edgeScrollRAF);
		roll._edgeScrollRAF = null;
	}
	roll._edgeScrollDx = 0;
	roll._edgeScrollDy = 0;
	roll._edgeCurrentX = null;
	roll._edgeCurrentY = null;
}
