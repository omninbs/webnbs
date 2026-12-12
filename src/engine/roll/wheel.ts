/**
 * Wheel input of the roll canvas: pitch nudging, scrolling, zoom, and the touch paint stroke.
 *
 * `bindWheelEvents` installs the canvas listener; the handlers are exported as plain functions so
 * the touch machine can reuse the stroke without a prototype mixin. The numbers are the legacy
 * editor's: the same delta normalisation, the 0.2..5 wheel factor, the same anchor fallback, the
 * same volume-knob and mode zone tests, and the same 0..87 pitch clamp.
 *
 * Edits leave through `RollIntents`, the same table the mouse layer reports to, so the app sees one
 * contract whatever device produced the gesture.
 */

import type { Roll, RollNote } from './roll';

/** 同一次滚轮调音手势的合并窗口 (ms); 超过后视为新手势, 重新记录撤销点. */
const WHEEL_PITCH_UNDO_WINDOW = 700;

/** 滚轮调音的撤销合并时间戳; 挂在 WeakMap 上, 不让纯输入状态进入 Roll 的字段面. */
const wheelPitchUndoAt = new WeakMap<Roll, number>();

/**
 * 悬停在已选音符上时用滚轮微调音高; 返回是否消费了这次滚动.
 *
 * 默认步长 1 个半音, 按住 Alt 为 12; 同一次手势 (700ms 内) 只记录一次撤销点. 音高夹在 0..87,
 * 与 NBS 的键域一致. 悬浮音符改动后试听新音高, 选区改动通过 `onNotesChanged` 交给应用层.
 */
export function _tryWheelPitchAdjust(
	roll: Roll,
	ax: number,
	ay: number,
	dy: number,
	altKey: boolean,
): boolean {
	if (!dy) return false;
	const hover: RollNote | null = roll._getNoteAt(ax, ay);
	if (!hover || !hover.id || !roll.selectedNotes[hover.id]) return false;
	const step = altKey ? 12 : 1;
	const dir = dy < 0 ? 1 : -1;
	const ids = Object.keys(roll.selectedNotes);
	const intents = roll._intents;
	let changed = false;
	const now = performance.now();
	const lastAdjust = wheelPitchUndoAt.get(roll);
	if (lastAdjust === undefined || now - lastAdjust > WHEEL_PITCH_UNDO_WINDOW) {
		intents?.onEditStart?.();
		wheelPitchUndoAt.set(roll, now);
	}
	for (const id of ids) {
		const idx = roll._findNoteById(id);
		if (idx < 0) continue;
		const note = roll.notes[idx];
		const cur = typeof note.key === 'number' && note.key >= 0 ? note.key : note.layer;
		const next = Math.max(0, Math.min(87, cur + dir * step));
		if (next !== cur) {
			note.key = next;
			changed = true;
		}
	}
	if (changed) {
		intents?.onNotesChanged?.(roll.getSelectedNotes());
		// 试听悬浮音符的新音高
		const hi = roll._findNoteById(hover.id);
		if (hi >= 0) intents?.onNotePreview?.(roll.notes[hi].instrument, roll.notes[hi].key);
	}
	roll._fullRedrawNeeded = true;
	roll.requestRender();
	return true;
}

/**
 * 滚轮事件: 归一化 delta, 音量旋钮微调, 悬停选区调音, 再按模式分派滚动/缩放.
 *
 * deltaMode 1 (行) 按 16px、2 (页) 按 100px 换算; delta 全为 0 的事件直接忽略. 片段模式的
 * Ctrl/Alt 分支与 NBS 模式完全独立, 与 legacy 一致.
 */
export function _onWheel(roll: Roll, e: WheelEvent): void {
	e.preventDefault();
	// 归一化滚动量: 触控板与鼠标的单位差异曾导致缩放"看起来没反应"
	let dy = e.deltaY || 0;
	let dx = e.deltaX || 0;
	if (e.deltaMode === 1) {
		dy *= 16;
		dx *= 16;
	} else if (e.deltaMode === 2) {
		dy *= 100;
		dx *= 100;
	}
	// 空滚动事件 (部分设备会发出 delta 全为 0 的事件): 直接忽略
	if (!dy && !dx) return;
	const readOnly = roll.isReadOnlyMode?.() === true;
	// 音轨信息栏音量旋钮: 滚轮微调 (±2)
	if (!roll.segmentsEditMode && !readOnly) {
		const hit = roll._hitTestTrackPanel?.(e.offsetX, e.offsetY);
		if (hit && hit.type === 'volume') {
			const info = roll.getTrackInfo(hit.layer);
			const val = (info.volume !== undefined ? info.volume : 100) + (dy > 0 ? -2 : 2);
			roll._intents?.onVolumeChangeStart?.(hit.layer);
			roll._commitTrackVolume?.(hit.layer, val);
			return;
		}
	}
	const factor = Math.max(0.2, Math.min(5, 1 - dy * 0.0025));
	// 缩放锚点固定为编辑区顶部中心: 横向居中伸缩, 纵向从第一层边界向下展开
	const ax = roll._currentPanelWidth + (roll.displayWidth - roll._currentPanelWidth) / 2;
	const ay = roll._editOriginY();

	// 选中音符 + Alt + 悬浮其上: 滚轮调整音调 (八度); 纯滚轮一律缩放
	if (!readOnly && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
		&& _tryWheelPitchAdjust(roll, ax, ay, dy, true)) {
		return;
	}

	// 片段编辑模式: Ctrl 横向缩放 (锚点=播放指示器) / Alt 纵向缩放 (轨道高度) / 普通滚轮纵向滚动
	if (roll.segmentsEditMode) {
		if (e.altKey) {
			roll.zoomSegmentLanes(factor);
			return;
		}
		if (e.ctrlKey || e.metaKey) {
			roll.zoomSegment(factor);
			return;
		}
		if (e.shiftKey) {
			roll.scrollX = Math.max(0, roll.scrollX + dy);
			roll._clampScrollX();
		} else {
			roll._segScrollY = (roll._segScrollY || 0) + dy;
			roll._segClampScroll();
		}
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}
	// NBS 模式: 滚轮整体缩放, 锚点为编辑区中心; shift 改为横向滚动
	if (e.shiftKey) {
		roll.scrollX = Math.max(0, roll.scrollX + dy);
		roll._clampScrollX();
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}
	if (dy) {
		roll.setZoom((roll.zoom || 1) * factor, ax, ay);
		return;
	}
	// 触控板横向滑动 (deltaX 有值、deltaY 为 0) 仍按平移处理
	roll.scrollX = Math.max(0, roll.scrollX + dx);
	roll._clampScrollX();
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/**
 * 触控画笔/橡皮: 手指滑过即连续放置/删除, 与桌面端按住绘画一致.
 *
 * 只在编辑区内生效 (排除左侧音轨面板和时间栏); 停留在同一格时 touchmove 不重复放置, 首次按下
 * 走带撤销记录的标准放置流程. 画笔音高优先取钢琴键盘的选定键, 回退到所在轨道.
 */
export function _paintStroke(roll: Roll, x: number, y: number, isStart: boolean): void {
	// 触控画笔/橡皮只应在编辑区内生效 (排除左侧音轨面板/时间轴区域)
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return;
	if (roll.currentTool === 'eraser') {
		// 橡皮: 统一清除入口 (区域清除/连续清除)
		if (isStart) roll._intents?.onEditStart?.();
		roll._eraseAt(x, y);
		return;
	}
	const brushTick = roll._screenToTickNearest(x);
	const brushLayer = roll._screenToLayer(y);
	let brushKey = roll._selectedKey;
	// 未通过钢琴键盘选音调时回退为当前层 (与默认工具触控放置一致, 避免画笔按下无反应)
	if (brushKey === undefined || brushKey === null || brushKey < 0) brushKey = brushLayer;
	if (brushTick < 0 || brushLayer < 0 || brushLayer >= roll.trackCount) return;
	// 停留在同一格时不重复放置 (touchmove 同一格会停留多帧)
	if (!isStart && roll._lastPaintTick === brushTick && roll._lastPaintLayer === brushLayer) return;
	roll._lastPaintTick = brushTick;
	roll._lastPaintLayer = brushLayer;
	// 统一放置入口: 普通放置 / 延音放置 (isStart 走 onNoteAdded / onNoteGroupAdded 记录一次 undo)
	roll._placeBrushNote(brushTick, brushLayer, brushKey, isStart);
}

/**
 * 把滚轮监听装到画布上.
 *
 * 监听挂在 `canvas` 上且 `passive: false`: 滚轮必须能阻止浏览器整页滚动, 与 legacy 一致.
 * 需要先 `bindRollEvents` 装好音轨面板与画笔方法, 滚轮只调用它们.
 */
export function bindWheelEvents(roll: Roll): void {
	roll.canvas.addEventListener('wheel', (event) => {
		_onWheel(roll, event);
	}, { passive: false });
}
