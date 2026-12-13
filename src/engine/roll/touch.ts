/**
 * Touch input of the roll canvas: the press decision, the move routing and the release.
 *
 * A touch is decided once, when it starts, and every later move is routed by `_touchMode`; the
 * machine keeps the legacy transitions verbatim — 600ms long press, the 10px tap/long-press
 * threshold, the 2px per-axis pinch threshold, the 80px edge window and its 1..24px/frame speed.
 * This module decides what the finger means; `touch-support.ts` owns the state values, the
 * conversions, the pinch zoom, the feedback and the edge scroll, and everything this module
 * exported before the split is re-exported at the bottom, so a caller still needs one import.
 *
 * Edits and menus leave through `RollIntents` (the mouse layer's table); note selection, dragging,
 * painting and the track panel are the methods the interaction layer installs, so `bindTouchEvents`
 * must run after `bindRollEvents`. Two legacy branches have no owner in the current tree and are
 * routed instead of reimplemented: lyric/audio blocks report the press through `onLanePress`, and
 * the segment timeline scrolls or seeks (its block dragging/box selecting has no model yet).
 */

import type { Roll } from './roll';
import {
	applyPinchZoom,
	finishKnobDrag,
	initTouchState,
	makeSelectionRect,
	scrubTo,
	segmentAreaContains,
	selectionRect,
	selectionRectTo,
	segSeekToX,
	setSegmentScrollY,
	setSelectionRect,
	volumeKnobDrag,
	_cancelLongPress,
	_fadeOutAnimation,
	_showLongPressMenu,
	_startLongPressTimer,
	_stopEdgeAutoScroll,
	_updateEdgeAutoScroll,
	type TouchRoll,
} from './touch-support';
import { _paintStroke } from './wheel';

/** 音轨拖拽手柄的等待时长 (ms). */
const TRACK_DRAG_DELAY = 250;

// ============ 触摸开始 ============
export function _onTouchStart(roll: TouchRoll, e: TouchEvent): void {
	// 全局标记: 刚关闭弹窗, 这次 touchstart 不应触发任何交互; 进度条/时间轴拖动不受此限制
	let isProgressBarArea = false;
	if (e.touches.length === 1) {
		const rect0 = roll.canvas.getBoundingClientRect();
		const ty0 = e.touches[0].clientY - rect0.top;
		// 时间栏区域 (顶部/底部布局通用) 通过统一分区判定
		if (roll._timelineZoneAt(ty0) !== null) isProgressBarArea = true;
	}
	if (roll._suppressNextClick && !isProgressBarArea) {
		roll._suppressNextClick = false;
		return;
	}
	e.preventDefault();

	if (e.touches.length === 2) {
		_cancelLongPress(roll);
		_fadeOutAnimation(roll);
		roll._touchMode = 'zoom';
		roll._touchMoved = false;
		const t1 = e.touches[0];
		const t2 = e.touches[1];
		const pinchDx = t1.clientX - t2.clientX;
		const pinchDy = t1.clientY - t2.clientY;
		roll._pinchDist = Math.sqrt(pinchDx * pinchDx + pinchDy * pinchDy);
		// 自由缩放: 同时记录横/纵间距, 移动时两个方向各自按比例缩放 (无主轴锁定)
		roll._pinchDX0 = Math.max(1, Math.abs(pinchDx));
		roll._pinchDY0 = Math.max(1, Math.abs(pinchDy));
		roll._pinchLastDX = roll._pinchDX0;
		roll._pinchLastDY = roll._pinchDY0;
		const rect = roll.canvas.getBoundingClientRect();
		roll._pinchMidX = (t1.clientX + t2.clientX) / 2 - rect.left;
		roll._pinchMidY = (t1.clientY + t2.clientY) / 2 - rect.top;
		roll._lastTouchX = roll._pinchMidX;
		roll._lastTouchY = roll._pinchMidY;
		return;
	}

	// 只读模式: 单指仅平移/拖动时间栏, 不放置或修改音符
	if (e.touches.length === 1 && roll.isReadOnlyMode?.() === true) {
		const roTouch = e.touches[0];
		const roRect = roll.canvas.getBoundingClientRect();
		const roX = roTouch.clientX - roRect.left;
		const roY = roTouch.clientY - roRect.top;
		roll._touchStartX = roX;
		roll._touchStartY = roY;
		roll._lastTouchX = roX;
		roll._lastTouchY = roY;
		roll._touchMoved = false;
		const roZone = roll._timelineZoneAt(roY);
		if (roZone === 'progress') {
			roll._isDraggingProgressBar = true;
			roll._touchMode = 'progress-drag';
			roll._scrollFromSliderX(roX, true);
		} else if (roZone === 'ruler') {
			roll._isTimelineDrag = true;
			roll._touchMode = 'timeline-drag';
			roll._timelineDragStartX = roX;
			roll._timelineDragMoved = true;
			scrubTo(roll, roX);
		} else {
			roll._touchMode = 'pan';
		}
		return;
	}

	if (e.touches.length !== 1) return;
	const touch = e.touches[0];
	const rect = roll.canvas.getBoundingClientRect();
	const x = touch.clientX - rect.left;
	const y = touch.clientY - rect.top;

	// 片段编辑模式: 片段区只有空白滑动/拖动播放头, 块交互尚无模型
	if (roll.segmentsEditMode && segmentAreaContains(roll, y)) {
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._touchMoved = false;
		roll._segBlankAxis = null;
		roll._touchMode = 'seg-blank';
		return;
	}
	// 同步 _lastMouseX/Y, 使粘贴与长按菜单可以使用最后触摸位置
	roll._lastMouseX = x;
	roll._lastMouseY = y;
	const pw = roll._currentPanelWidth;

	// 时间栏分区判定: 'progress' 进度条 / 'ruler' 刻度标尺 / null 编辑区
	const tlZone = roll._timelineZoneAt(y);
	// 滑动条: 左右翻页 (拖动滚动视图, 不跳播放头), 顶部/底部布局通用
	if (tlZone === 'progress') {
		roll._isDraggingProgressBar = true;
		roll._touchMode = 'progress-drag';
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._scrollFromSliderX(x, true);
		return;
	}

	// 歌词轨道行: 块交互由轨道子系统接管, 本层只报文并保留滑动
	const lyricTouchLane = roll._lyricLaneAtY(y);
	if (lyricTouchLane >= 0 && x >= pw) {
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._touchMoved = false;
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._intents?.onLanePress?.('lyric', lyricTouchLane, x, y);
		roll._touchMode = 'lyric-blank';
		return;
	}

	// 音频轨道行: 同上, 按下报文, 滑动由本层负责
	const audioTouchLane = roll._audioLaneAtY(y);
	if (audioTouchLane >= 0 && x >= pw) {
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._touchMoved = false;
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._intents?.onLanePress?.('audio', audioTouchLane, x, y);
		roll._touchMode = 'audio-blank';
		return;
	}

	// 时间轴标尺: 拖动时时间直接跟随手指 (像素级, 不吸附网格)
	if (tlZone === 'ruler' && x >= pw) {
		roll._isTimelineDrag = true;
		roll._touchMode = 'timeline-drag';
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._timelineDragStartX = x;
		roll._timelineDragMoved = true;
		scrubTo(roll, x);
		return;
	}

	// 播放头拖拽: 触摸编辑区内播放头红线附近 (移动端增大触控宽度到16px)
	if (y >= roll._cfg.timelineHeight && x >= pw) {
		const tphTick = roll.playheadTick ?? 0;
		const tphX = roll._tickToScreen(tphTick);
		if (Math.abs(x - tphX) <= 16) {
			roll._isDraggingPlayhead = true;
			roll._touchMode = 'playhead-drag';
			roll._touchStartX = x;
			roll._touchStartY = y;
			roll._lastTouchX = x;
			roll._lastTouchY = y;
			scrubTo(roll, x);
			return;
		}
	}

	// 检查是否点击了左侧音轨信息区的按钮
	if (!roll.segmentsEditMode && x < pw && y >= roll._cfg.timelineHeight) {
		const hitResult = roll._hitTestTrackPanel?.(x, y) ?? null;
		if (hitResult) {
			// 音量旋钮: 按下即进入垂直拖动 (无需长按), 与桌面/片段模式手感一致
			if (hitResult.type === 'volume') {
				const tvInfo = roll.getTrackInfo(hitResult.layer);
				roll._volumeKnobDrag = {
					layer: hitResult.layer,
					startY: touch.clientY,
					startVal: tvInfo.volume !== undefined ? tvInfo.volume : 100,
					touch: true,
				};
				roll._intents?.onVolumeChangeStart?.(hitResult.layer);
				roll._touchMode = 'volume-knob';
				roll._touchStartX = x;
				roll._touchStartY = y;
				roll._lastTouchX = x;
				roll._lastTouchY = y;
				return;
			}
			// 拖动手柄: 长按后进入拖拽模式 (NBS/歌词/音频轨道同一套流程)
			if (hitResult.type === 'drag' || hitResult.type === 'lyric-drag' || hitResult.type === 'audio-drag') {
				const touchDragRow = roll._dragRowOfHit(hitResult);
				roll._touchMode = 'track-drag-pending';
				roll._touchStartX = x;
				roll._touchStartY = y;
				roll._lastTouchX = x;
				roll._lastTouchY = y;
				roll._draggedTrackLayer = touchDragRow;
				roll._dragTargetLayer = touchDragRow;
				roll._trackDragStartY = y;
				// 长按后进入拖拽模式
				roll._trackDragTimer = window.setTimeout(() => {
					roll._touchMode = 'track-drag';
					roll._isDraggingTrack = true;
					roll._trackDragGrabY = roll._lastTouchY;
					// 清空上一次残留的位移; 若上一次排序动画尚未提交, 先立即提交, 避免丢失
					if (roll._trackAnimPendingReorder) roll._commitTrackReorderIfPending();
					else roll._stopTrackAnim();
					roll.render();
				}, TRACK_DRAG_DELAY);
				return;
			}
			// 记录点击的按钮, 等待 touchend 时触发, 避免误触
			roll._pendingTrackButton = hitResult;
			roll._pendingTrackClientX = touch.clientX;
			roll._pendingTrackClientY = touch.clientY;
			roll._touchStartX = x;
			roll._touchStartY = y;
			roll._touchMode = 'track-btn';
			return;
		}
	}

	// 选轨模式: 点击选择音轨行 (演奏模式 / 歌曲压缩的通用选轨)
	if (roll.currentTool === 'performance' || roll._trackSelectMode) {
		const perfLayer = roll._screenToLayer(y);
		if (perfLayer >= 0 && perfLayer < roll.trackCount) {
			const selList = roll._trackSelectMode ? roll.compressionSelectedLayers : roll.performanceSelectedLayers;
			const idx = selList.indexOf(perfLayer);
			if (idx >= 0) {
				selList.splice(idx, 1);
			} else {
				selList.push(perfLayer);
			}
			roll._highlightLayer = selList.length > 0 ? selList[selList.length - 1] : -1;
			roll.render();
			if (roll._trackSelectMode) {
				roll._intents?.onTrackSelectChanged?.(selList.slice());
			} else {
				roll._intents?.onPerformanceLayersChanged?.(roll.performanceSelectedLayers);
			}
		}
		return;
	}

	// 触控画笔/橡皮: 手指按下滑过即放置/删除, 不进入长按/平移/画布 pan —— "滑动即绘制"
	if ((roll.currentTool === 'brush' || roll.currentTool === 'eraser')
		&& x >= pw && y >= roll._cfg.timelineHeight) {
		roll._touchStartX = x;
		roll._touchStartY = y;
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._touchMoved = false;
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._lastPaintTick = -1;
		roll._lastPaintLayer = -1;
		roll._touchMode = 'paint';
		// 按下即画/擦 (首次按下走标准流程, 记录一次 undo)
		_paintStroke(roll, x, y, true);
		return;
	}

	roll._touchStartTime = Date.now();
	roll._touchStartX = x;
	roll._touchStartY = y;
	roll._lastTouchX = x;
	roll._lastTouchY = y;
	roll._touchMoved = false;
	roll._dragStartX = x;
	roll._dragStartY = y;
	roll._longPressFired = false;
	roll._isDraggingNote = false;
	roll._pendingTrackButton = null;

	const clickedNote = roll._getNoteAt(x, y);
	roll._touchedNote = clickedNote || null;

	if (clickedNote) {
		if (roll.currentTool === 'select') {
			// 触控选择工具: 点击音符 = 多选/取消 (等效一直按住 Ctrl), 不清除已有选区
			roll._toggleSelection(clickedNote);
			// 仅当该音符仍处于选中状态时才允许拖动 (刚被取消选中的音符不拖动)
			if (clickedNote.id && roll.selectedNotes[clickedNote.id]) {
				roll._beginDragPreview(x, y, clickedNote.id);
			}
		} else {
			// 如果点击的已是选中音符且有多选，保持选择不变
			if (!(clickedNote.id && roll.selectedNotes[clickedNote.id]
				&& Object.keys(roll.selectedNotes).length > 1)) {
				roll._selectNote(clickedNote, false);
			}
			// 触摸按下音符时记录拖动预览锚点 (移动时音符跟随手指, 不跳格)
			if (clickedNote.id) roll._beginDragPreview(x, y, clickedNote.id);
		}
	} else if (roll.currentTool === 'select') {
		// 触控选择工具: 空白处按下立即开始框选 (additive, 不清除已有选区), 选框直接跟手
		roll._isSelecting = true;
		roll._selectStartTick = roll._screenToTick(x);
		roll._selectStartLayer = roll._screenToLayer(y);
		setSelectionRect(roll, makeSelectionRect(roll, x, y, x, y));
	}
	// 其余情况: 移动端点击空白处不清除选区, 只能通过取消选择按钮清除

	// 选择工具下按在空白处 → 直接进入框选模式 (drag-select); 其余仍是 tap
	roll._touchMode = (roll.currentTool === 'select' && !clickedNote) ? 'drag-select' : 'tap';
	// 框选模式不需要长按菜单, 不启动长按定时器, 避免 600ms 后误触发长按动画打断框选
	if (roll._touchMode !== 'drag-select') _startLongPressTimer(roll, clickedNote);
}

// ============ 触摸移动 ============
export function _onTouchMove(roll: TouchRoll, e: TouchEvent): void {
	e.preventDefault();

	if (e.touches.length === 2 && roll._touchMode === 'zoom') {
		applyPinchZoom(roll, e);
		return;
	}

	if (e.touches.length !== 1) return;
	const touch = e.touches[0];
	const rect = roll.canvas.getBoundingClientRect();
	const x = touch.clientX - rect.left;
	const y = touch.clientY - rect.top;
	// 音量旋钮拖动: 垂直位移换算音量
	if (roll._touchMode === 'volume-knob') {
		const vk = volumeKnobDrag(roll);
		if (vk) {
			vk.lastVal = roll._previewTrackVolume(vk.layer, vk.startVal + (vk.startY - touch.clientY) * 0.4);
			roll._lastTouchX = x;
			roll._lastTouchY = y;
			return;
		}
	}
	// 片段模式空白区: 按主轴决定滚动视图 / 拖动播放头
	if (roll._touchMode === 'seg-blank') {
		const sbDx = x - roll._touchStartX;
		const sbDy = y - roll._touchStartY;
		if (!roll._segBlankAxis) {
			if (Math.abs(sbDy) > 12 && Math.abs(sbDy) > Math.abs(sbDx) * 1.2) {
				roll._segBlankAxis = 'scroll';
				roll._touchMoved = true;
			} else if (Math.abs(sbDx) > 10) {
				roll._segBlankAxis = 'seek';
				roll._touchMoved = true;
			}
		}
		if (roll._segBlankAxis === 'scroll') {
			const sbPan = roll._lastTouchY - y;
			if (sbPan) {
				setSegmentScrollY(roll, (roll._segScrollY || 0) + sbPan);
				roll._fullRedrawNeeded = true;
				roll.requestRender();
			}
			roll._lastTouchX = x;
			roll._lastTouchY = y;
			return;
		}
		if (roll._segBlankAxis === 'seek') {
			segSeekToX(roll, x);
			roll._lastTouchX = x;
			roll._lastTouchY = y;
			roll._fullRedrawNeeded = true;
			roll.requestRender();
			return;
		}
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		return;
	}

	const dx = Math.abs(x - roll._touchStartX);
	const dy = Math.abs(y - roll._touchStartY);

	// 歌词/音频轨道行: 块交互由轨道子系统处理, 本层把移动转成画布平移
	if (roll._touchMode === 'lyric-blank' || roll._touchMode === 'audio-blank') {
		if (dx > 6 || dy > 6) roll._touchMoved = true;
		const pDx = roll._lastTouchX - x;
		const pDy = roll._lastTouchY - y;
		if (Math.abs(pDx) > 0 || Math.abs(pDy) > 0) {
			roll.scrollX = Math.max(0, roll.scrollX + pDx);
			roll.scrollY = roll.scrollY + pDy;
			roll._clampScrollY();
			roll._fullRedrawNeeded = true;
			roll.requestRender();
		}
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		return;
	}

	if (roll._touchMode === 'playhead-drag' && roll._isDraggingPlayhead) {
		scrubTo(roll, x);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		return;
	}

	// 时间轴标尺拖拽: 时间连续跟随手指
	if (roll._touchMode === 'timeline-drag' && roll._isTimelineDrag) {
		scrubTo(roll, x);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}

	// 顶部滑动条拖拽 (左右翻页滚动视图)
	if (roll._touchMode === 'progress-drag' && roll._isDraggingProgressBar) {
		roll._scrollFromSliderX(x, false);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}

	// 轨道拖拽排序 - 等待长按
	if (roll._touchMode === 'track-drag-pending') {
		// 移动超过阈值则取消长按, 转为平移
		if (dy > 10 || dx > 10) {
			if (roll._trackDragTimer) {
				clearTimeout(roll._trackDragTimer);
				roll._trackDragTimer = null;
			}
			roll._touchMode = 'pan';
			roll._draggedTrackLayer = -1;
			roll._stopTrackAnim();
		}
		return;
	}

	if (roll._touchMode === 'track-drag' && roll._isDraggingTrack) {
		roll._updateTrackDrag(y);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		return;
	}

	// 音轨按钮点击中途移动判定
	if (roll._touchMode === 'track-btn') {
		if (dx > 8 || dy > 8) {
			roll._pendingTrackButton = null;
			roll._touchMode = 'pan';
		} else {
			return;
		}
	}

	// 触控画笔/橡皮: 滑过即连续放置/删除 (不做移动阈值判定, 保持"滑动即绘制")
	if (roll._touchMode === 'paint') {
		_paintStroke(roll, x, y, false);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}

	if (!roll._touchMoved && (dx > 10 || dy > 10)) roll._touchMoved = true;

	// 已在长按动画态, 且用户开始移动 → 隐藏动画, 进入选择框/拖拽模式
	if (roll._touchMode === 'longpress-anim' && roll._touchMoved) {
		_fadeOutAnimation(roll);
		_cancelLongPress(roll);
		if (roll._touchedNote) {
			// 长按音符后移动 → 拖拽音符
			roll._snapDragPositions();
			roll._touchMode = 'select';
			roll._isDraggingNote = true;
		} else {
			// 长按空白后移动 → 选区模式 (additive=true, 不清除已选)
			roll._touchMode = 'drag-select';
			roll._isSelecting = true;
			roll._selectStartTick = roll._screenToTick(roll._dragStartX);
			roll._selectStartLayer = roll._screenToLayer(roll._dragStartY);
			setSelectionRect(roll, makeSelectionRect(roll, roll._dragStartX, roll._dragStartY, x, y));
		}
	}

	// 未达到长按触发, 已移动: 取消长按, 进入拖拽/平移
	if (roll._touchMoved && !roll._longPressFired && roll._touchMode === 'tap') {
		_cancelLongPress(roll);
		if (roll._touchedNote) {
			roll._snapDragPositions();
			roll._touchMode = 'select';
			roll._isDraggingNote = true;
		} else {
			roll._touchMode = 'pan';
		}
	}

	if (roll._touchMode === 'select' && roll._isDraggingNote) {
		// 音符跟随手指实时预览, 并吸附到最近格 (显示目标格描边)
		roll._updateDragPreview(x, y);
		roll._lastTouchX = x;
		roll._lastTouchY = y;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	} else if (roll._touchMode === 'pan') {
		const pDx = roll._lastTouchX - x;
		const pDy = roll._lastTouchY - y;
		if (Math.abs(pDx) > 0 || Math.abs(pDy) > 0) {
			roll.scrollX = Math.max(0, roll.scrollX + pDx);
			// 片段模式的纵向视图用独立变量 _segScrollY, 必须分流
			if (roll.segmentsEditMode) {
				setSegmentScrollY(roll, (roll._segScrollY || 0) + pDy);
			} else {
				roll.scrollY = roll.scrollY + pDy;
				roll._clampScrollY();
			}
			roll._lastTouchX = x;
			roll._lastTouchY = y;
			roll._fullRedrawNeeded = true;
			roll.requestRender();
		}
	} else if (roll._touchMode === 'drag-select') {
		const rectNow = selectionRectTo(roll, x, y);
		setSelectionRect(roll, rectNow);
		roll._selectByRect(rectNow.tick1, rectNow.layer1, rectNow.tick2, rectNow.layer2, true);
		_updateEdgeAutoScroll(roll, x, y, true);
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
}

// ============ 触摸结束 ============
export function _onTouchEnd(roll: TouchRoll, _e: TouchEvent): void {
	// 音量旋钮拖动收口: 松手时提交最终音量
	if (roll._volumeKnobDrag) {
		roll._touchMode = 'none';
		finishKnobDrag(roll);
		return;
	}
	// 片段模式空白区: 未滑动就抬手 → seek 到按下位置
	if (roll._touchMode === 'seg-blank') {
		if (!roll._touchMoved && !roll._segBlankAxis) segSeekToX(roll, roll._touchStartX);
		roll._touchMode = 'none';
		roll._segBlankAxis = null;
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}
	// 若本次不是音符拖动, 清理拖动预览状态
	if (roll._touchMode !== 'select' || !roll._isDraggingNote) roll._dragPreview = null;

	if (roll._touchMode === 'playhead-drag') {
		roll._isDraggingPlayhead = false;
		roll._touchMode = 'none';
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	// 歌词/音频轨道行: 块交互由轨道子系统在按下时报文, 抬手只复位
	if (roll._touchMode === 'lyric-blank' || roll._touchMode === 'audio-blank') {
		roll._touchMode = 'none';
		return;
	}

	// 时间轴标尺拖拽结束: 时间已在拖动中落到指针处, 抬手不再修正
	if (roll._touchMode === 'timeline-drag') {
		roll._isTimelineDrag = false;
		roll._touchMode = 'none';
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	// 顶部进度条拖拽结束
	if (roll._touchMode === 'progress-drag') {
		roll._isDraggingProgressBar = false;
		roll._touchMode = 'none';
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	if (roll._touchMode === 'track-drag-pending') {
		if (roll._trackDragTimer) {
			clearTimeout(roll._trackDragTimer);
			roll._trackDragTimer = null;
		}
		roll._touchMode = 'none';
		roll._draggedTrackLayer = -1;
		roll._dragTargetLayer = -1;
		roll._stopTrackAnim();
		return;
	}

	if (roll._touchMode === 'track-drag' && roll._isDraggingTrack) {
		roll._touchMode = 'none';
		roll._settleTrackDrag();  // 归位动画收敛后再提交重排
		return;
	}

	if (roll._touchMode === 'track-btn') {
		const btn = roll._pendingTrackButton;
		roll._pendingTrackButton = null;
		roll._touchMode = 'none';
		if (btn) {
			// 面板处理器只读 clientX/clientY, 合成事件足够
			const synthE = {
				clientX: roll._pendingTrackClientX || 0,
				clientY: roll._pendingTrackClientY || 0,
			} as unknown as MouseEvent;
			roll._handleTrackPanelHit(btn, synthE);
		}
		return;
	}

	if (roll._touchMode === 'zoom') {
		roll._touchMode = 'none';
		roll._pinchDist = 0;
		roll._pinchAxis = null;
		roll._pinchDX0 = 0;
		roll._pinchDY0 = 0;
		roll._pinchLastDX = 0;
		roll._pinchLastDY = 0;
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	// 触控画笔/橡皮: 手指抬起结束绘制
	if (roll._touchMode === 'paint') {
		roll._touchMode = 'none';
		roll._lastPaintTick = -1;
		roll._lastPaintLayer = -1;
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	if (roll._touchMode === 'select' && roll._isDraggingNote) {
		if (Object.keys(roll.selectedNotes).length > 0) roll._finalizeDragMove();
		roll._touchMode = 'none';
		roll._isDraggingNote = false;
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	if (roll._touchMode === 'pan') {
		roll._touchMode = 'none';
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	if (roll._touchMode === 'drag-select') {
		_stopEdgeAutoScroll(roll);
		const rect = selectionRect(roll);
		if (rect) roll._selectByRect(rect.tick1, rect.layer1, rect.tick2, rect.layer2, true);
		roll._touchMode = 'none';
		roll._isSelecting = false;
		roll._selectionRect = null;
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}

	// 长按动画模式: 按住期间没有移动就松开 → 弹出菜单
	if (roll._touchMode === 'longpress-anim') {
		_cancelLongPress(roll);
		_showLongPressMenu(roll, roll._longPressIsOnNote, Object.keys(roll.selectedNotes).length > 0);
		roll._touchMode = 'none';
		return;
	}

	_cancelLongPress(roll);
	roll._touchMode = 'none';

	if (!roll._touchMoved && !roll._longPressFired) {
		if (roll.currentTool === 'performance') {
			// 演奏模式不在 touchend 放置音符, 已在 touchstart 处理选择
		} else if (roll._touchedNote) {
			if (roll.currentTool === 'select') {
				// 选择工具: 选择状态已在 touchstart 通过 _toggleSelection 处理
			} else {
				roll._selectNote(roll._touchedNote, false);
			}
			roll._touchedNote = null;
			roll._fullRedrawNeeded = true;
			roll.render();
		} else {
			const tick2 = roll._screenToTick(roll._touchStartX);
			const layer2 = roll._screenToLayer(roll._touchStartY);
			if (tick2 >= 0 && layer2 >= 0 && layer2 < roll.trackCount) {
				const selectedKey = roll._selectedKey;
				const useKey = selectedKey !== undefined && selectedKey !== null && selectedKey >= 0
					? selectedKey
					: layer2;
				roll._intents?.onAddNote(tick2, layer2, useKey);
				// 放置已由应用层触发重绘, 无需重复 render
			}
		}
	}

	roll._touchedNote = null;
}

/**
 * 把触摸监听装到画布上, 并写入触摸状态机的初值 (与 legacy 构造函数一致).
 *
 * touchstart/touchmove 必须 `passive: false` 才能阻止浏览器缩放/滚动; touchend/touchcancel 走
 * 默认模式, 与 legacy 相同. 先调用 `bindRollEvents` 装好交互方法, 再调用本函数.
 */
export function bindTouchEvents(roll: Roll): void {
	const host = roll as TouchRoll;
	initTouchState(host);

	host.canvas.addEventListener('touchstart', (event) => {
		_onTouchStart(host, event);
	}, { passive: false });
	host.canvas.addEventListener('touchmove', (event) => {
		_onTouchMove(host, event);
	}, { passive: false });
	host.canvas.addEventListener('touchend', (event) => {
		_onTouchEnd(host, event);
	});
	host.canvas.addEventListener('touchcancel', (event) => {
		_onTouchEnd(host, event);
	});
}

// ============ 对外导出 ============
// 拆分前这些符号直接从本模块导出; 调用方只认 `./touch`, 因此这里原样转发.
export { _cancelLongPress, _fadeOutAnimation, _startLongPressAnimation, _startLongPressTimer } from './touch-support';
export { _startEdgeAutoScroll, _stopEdgeAutoScroll, _updateEdgeAutoScroll } from './touch-support';
export type { SelectionRect, TouchMode } from './touch-support';
