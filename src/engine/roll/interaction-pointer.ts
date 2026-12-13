/**
 * The pointer's continuation: the move pass, the release that commits, the right-click that only
 * routes a menu, and the view the gesture drives.
 *
 * The marquee and the note drag live here because a move advances them and a release commits them;
 * the order matches the press order, so a branch that recognised the press owns the pointer until it
 * is released. A release with no press to match is ignored, which keeps a stray window `mouseup`
 * from cancelling a live drag.
 *
 * Seeking and edge auto-scroll are the pointer's too: the playhead is one fractional tick that a
 * drag keeps writing, and a marquee held at the edge pans the camera one step per frame.
 */

import {
	eraseAt,
	indexOfNote,
	isReadOnlyMode,
	laneAt,
	middleEraseAt,
	notifySelection,
	noteAt,
	placeBrushNote,
	placeNoteAt,
	pointOf,
	pointerIdOf,
	removeNotesByIds,
	ROLL_OVERLAY_IDS,
	selectNote,
	selectedIds,
	selectedKey,
	selectedNotesOf,
	selectionCount,
	updateSustainPreview,
	type MarqueeRect,
	type NoteMove,
	type TrackPanelHit,
} from './interaction-notes';
import {
	finishKnobDrag,
	hitTestTrackPanel,
	knobDragOf,
	previewTrackVolume,
	settleTrackDrag,
	toggleTrackSolo,
	updateTrackDrag,
	updateTrackPanelTooltip,
	VOLUME_PER_PX,
} from './interaction-panel';
import type { Roll } from './roll';

// ============ 常量 ============
/** 边缘自动滚动的触发范围与速度 (px/帧). */
const EDGE_SCROLL_PX = 80;
const EDGE_SCROLL_MAX = 24;
const EDGE_SCROLL_MIN = 1;

// ============ 拖拽形状 ============
type DragAnchor = { tick: number; layer: number; key: number };

/** 拖动预览: 浮点位置贴住鼠标, 目标格是松手落点. */
type DragPreview = {
	anchorId: string;
	anchorOffTick: number;
	anchorOffLayer: number;
	baseTick: number;
	baseLayer: number;
	previewTick: number;
	previewLayer: number;
	targetTick: number;
	targetLayer: number;
	moved: boolean;
};

// ============ 框选几何 ============
/** 框选: 由固定的网格锚点与当前光标位置生成矩形, 滚动后选区不会漂移. */
export function selectionRectTo(roll: Roll, x2: number, y2: number): MarqueeRect {
	return {
		tick1: roll._selectStartTick,
		layer1: roll._selectStartLayer,
		tick2: clampSelTick(roll._screenToTick(x2)),
		layer2: clampSelLayer(roll, roll._screenToLayer(y2), y2),
	};
}

export function makeSelectionRect(roll: Roll, x1: number, y1: number, x2: number, y2: number): MarqueeRect {
	return {
		tick1: clampSelTick(roll._screenToTick(x1)),
		layer1: clampSelLayer(roll, roll._screenToLayer(y1), y1),
		tick2: clampSelTick(roll._screenToTick(x2)),
		layer2: clampSelLayer(roll, roll._screenToLayer(y2), y2),
	};
}

/**
 * The marquee rectangle, as the grid shape the painter reads.
 *
 * `roll.ts` declares `_selectionRect` with pixel-shaped field names while the legacy field and
 * `paint-grid.paintSelectionRect` both use grid coordinates; the conversion stays in these two
 * helpers so no other code has to know about the mismatch.
 */
export function marqueeOf(roll: Roll): MarqueeRect | null {
	const rect = roll._selectionRect as unknown as Partial<MarqueeRect> | null;
	if (!rect) return null;
	if (!Number.isFinite(rect.tick1) || !Number.isFinite(rect.layer1)
		|| !Number.isFinite(rect.tick2) || !Number.isFinite(rect.layer2)) return null;
	return rect as MarqueeRect;
}

export function setMarquee(roll: Roll, rect: MarqueeRect | null): void {
	roll._selectionRect = rect as unknown as Roll['_selectionRect'];
}

/** 框选坐标收敛到有效网格: 指针移到音轨栏/时间栏/画布外时贴到边缘. */
function clampSelTick(tick: number): number {
	return Number.isFinite(tick) ? Math.max(0, tick) : 0;
}

function clampSelLayer(roll: Roll, layer: number, y: number): number {
	const maxLayer = Math.max(0, (roll.trackCount | 0) - 1);
	if (!Number.isFinite(layer) || layer < 0) {
		// 映射不到轨道行: 按上下位置贴到边缘
		if (roll.trackCount > 0) {
			const lastRow = roll._rowIndexOfTrack(roll.trackCount - 1);
			if (lastRow >= 0
				&& y >= roll._rowScreenY(lastRow) + roll._cfg.cellH * roll._zoomY()) {
				return maxLayer;
			}
		}
		return 0;
	}
	return Math.min(maxLayer, layer);
}

/** 矩形框选: additive 为假时先清空, 覆盖到的音符全部选中 (选区未变则不上报). */
export function selectByRect(
	roll: Roll,
	tick1: number,
	layer1: number,
	tick2: number,
	layer2: number,
	additive: boolean,
): void {
	const tickStart = Math.min(tick1, tick2);
	const tickEnd = Math.max(tick1, tick2);
	const layerStart = Math.min(layer1, layer2);
	const layerEnd = Math.max(layer1, layer2);
	const next: Record<string, boolean> = additive ? { ...roll.selectedNotes } : {};
	for (const note of roll.notes) {
		if (!note.id) continue;
		if (note.tick >= tickStart && note.tick <= tickEnd && note.layer >= layerStart && note.layer <= layerEnd) {
			next[note.id] = true;
		}
	}
	const changed = !sameSelection(roll.selectedNotes, next);
	roll.selectedNotes = next;
	// 边缘自动滚动每帧都重算一次框选, 选区没变时不应该每帧都通知应用层
	if (changed) notifySelection(roll, additive);
}

function sameSelection(left: Record<string, boolean>, right: Record<string, boolean>): boolean {
	const leftKeys = Object.keys(left);
	if (leftKeys.length !== Object.keys(right).length) return false;
	for (const key of leftKeys) {
		if (!right[key]) return false;
	}
	return true;
}

// ============ 音符拖拽 ============
/** 记下每个选中音符的起始格, 拖动全程都以它为基准, 因此来回拖不会累积误差. */
export function snapDragPositions(roll: Roll): void {
	roll._dragNoteStart = {};
	for (const id of Object.keys(roll.selectedNotes)) {
		const index = indexOfNote(roll, id);
		if (index < 0) continue;
		const note = roll.notes[index];
		const start: DragAnchor = { tick: note.tick, layer: note.layer, key: note.key };
		roll._dragNoteStart[id] = start;
	}
	roll._intents?.onEditStart?.();
}

/**
 * 开始拖动预览: 记下鼠标相对锚点音符的浮点偏移.
 *
 * 抓取点因此始终贴着鼠标 (平滑 1:1 跟随), 而吸附目标是鼠标所在格, 松手就落在光标下那一格,
 * 不会出现"永远差一格".
 */
export function beginDragPreview(roll: Roll, x: number, y: number, anchorId: string | null): void {
	if (selectionCount(roll) === 0) {
		roll._dragPreview = null;
		return;
	}
	const cellW = roll._cfg.cellW * roll._zoomX();
	const cellH = roll._cfg.cellH * roll._zoomY();
	if (cellW <= 0 || cellH <= 0) {
		roll._dragPreview = null;
		return;
	}
	const id = anchorId && roll.selectedNotes[anchorId] ? anchorId : Object.keys(roll.selectedNotes)[0];
	const index = indexOfNote(roll, id);
	if (index < 0) {
		roll._dragPreview = null;
		return;
	}
	const base = roll.notes[index];
	const floatTick = (x - roll._currentPanelWidth + roll.scrollX) / cellW;
	const floatLayer = (y - roll._cfg.timelineHeight + roll.scrollY) / cellH;
	const preview: DragPreview = {
		anchorId: id,
		anchorOffTick: floatTick - base.tick,
		anchorOffLayer: floatLayer - base.layer,
		baseTick: base.tick,
		baseLayer: base.layer,
		previewTick: base.tick,
		previewLayer: base.layer,
		targetTick: base.tick,
		targetLayer: base.layer,
		moved: false,
	};
	roll._dragPreview = preview;
}

/** 更新拖动预览: 浮点位置贴住鼠标, 目标格 = 鼠标所在格. */
export function updateDragPreview(roll: Roll, x: number, y: number): void {
	const preview = previewOf(roll);
	if (!preview) return;
	const cellW = roll._cfg.cellW * roll._zoomX();
	const cellH = roll._cfg.cellH * roll._zoomY();
	if (cellW <= 0 || cellH <= 0) return;
	const floatTick = (x - roll._currentPanelWidth + roll.scrollX) / cellW;
	const floatLayer = (y - roll._cfg.timelineHeight + roll.scrollY) / cellH;
	preview.previewTick = floatTick - preview.anchorOffTick;
	preview.previewLayer = floatLayer - preview.anchorOffLayer;
	preview.targetTick = Math.max(0, Math.floor(floatTick));
	preview.targetLayer = Math.max(0, Math.min(roll.trackCount - 1, Math.floor(floatLayer)));
	if (preview.targetTick !== preview.baseTick || preview.targetLayer !== preview.baseLayer) {
		preview.moved = true;
	}
}

/**
 * 把选中音符移动到目标格, 并把移动意图上报.
 *
 * 视觉上一律先落到自身状态 (legacy 如此, 应用层异步回写时画面也不会跳), 权威编辑仍走
 * `onMoveNotes`, 由应用层决定是否/如何落库.
 */
export function moveSelectedNotes(roll: Roll, tickDelta: number, layerDelta: number): void {
	if (tickDelta === 0 && layerDelta === 0) return;
	const moves: NoteMove[] = [];
	for (const id of Object.keys(roll.selectedNotes)) {
		const index = indexOfNote(roll, id);
		if (index < 0) continue;
		const note = roll.notes[index];
		const start = roll._dragNoteStart[id] as DragAnchor | undefined;
		if (!start) continue;
		const tick = Math.max(0, start.tick + tickDelta);
		const layer = Math.max(0, Math.min(roll.trackCount - 1, start.layer + layerDelta));
		if (note.tick === tick && note.layer === layer) continue;
		note.tick = tick;
		note.layer = layer;
		moves.push({ id: id, tick: tick, layer: layer });
	}
	// tick 变化需要重建索引
	if (tickDelta !== 0) roll._markNoteIndexDirty();
	if (moves.length > 0) roll._intents?.onMoveNotes?.(moves);
}

/** 松手: 把预览目标格提交到音符, 并清掉同一格上的其他音符. */
export function finalizeDragMove(roll: Roll): void {
	const preview = previewOf(roll);
	if (preview?.moved) {
		moveSelectedNotes(roll, preview.targetTick - preview.baseTick, preview.targetLayer - preview.baseLayer);
	}
	removeOverlappedNotes(roll);
	roll._dragNoteStart = {};
	roll._dragPreview = null;
	roll._intents?.onNotesChanged?.(selectedNotesOf(roll));
}

/** 一个格子只能有一个音符: 移动后删掉被覆盖的非选中音符, 以及重叠的选中音符. */
export function removeOverlappedNotes(roll: Roll): void {
	const positions: Record<string, boolean> = {};
	const duplicates: string[] = [];
	for (const id of Object.keys(roll.selectedNotes)) {
		const index = indexOfNote(roll, id);
		if (index < 0) continue;
		const note = roll.notes[index];
		const key = note.tick + '_' + note.layer;
		if (positions[key]) duplicates.push(id);
		else positions[key] = true;
	}
	const covered: string[] = [];
	for (const note of roll.notes) {
		if (!note.id || roll.selectedNotes[note.id]) continue;
		if (positions[note.tick + '_' + note.layer]) covered.push(note.id);
	}
	const remove = duplicates.concat(covered);
	if (remove.length === 0) return;
	removeNotesByIds(roll, remove);
}

/** 拖动预览状态 (字段是 `Record<string, unknown>`, 这里给出形状). */
function previewOf(roll: Roll): DragPreview | null {
	return roll._dragPreview as DragPreview | null;
}

// ============ 鼠标移动 ============
/**
 * The move pass: cursor and hover feedback first, then at most one active gesture.
 *
 * The gesture order matches the press order, because a pressed branch owns the pointer until it is
 * released — that is what stops a marquee from also dragging a note or a knob from also painting.
 */
export function mouseMove(roll: Roll, e: MouseEvent): void {
	updateCursor(roll);
	const { x, y } = pointOf(roll, e);

	// 音量旋钮拖动: 垂直位移换算音量 (向上增大)
	const knob = knobDragOf(roll);
	if (knob) {
		if (document.pointerLockElement === roll.canvas) {
			// 指针锁定后 clientY 冻结, 改用相对位移累计
			knob.lockAccum -= e.movementY || 0;
			knob.lastVal = previewTrackVolume(roll, knob.layer, knob.startVal + knob.lockAccum * VOLUME_PER_PX);
		} else {
			knob.lastVal = previewTrackVolume(roll, knob.layer, knob.startVal + (knob.startY - y) * VOLUME_PER_PX);
		}
		return;
	}
	if (roll.segmentsEditMode) return;

	roll._lastMouseX = x;
	roll._lastMouseY = y;
	updateTrackPanelTooltip(roll, x, y);
	updatePanelHover(roll, x, y);
	updateSustainPreview(roll, x, y);

	if (!roll._mouseDown) return;

	// 中键扫除: 一格一格删掉划过的音符
	if (roll._mouseButton === 1 && roll._isErasing) {
		middleEraseAt(roll, x, y);
		return;
	}
	// 歌词/音频轨道空白按下: 不做其他拖拽, 避免误触画笔/橡皮/框选
	if (roll._lyricLaneClick || roll._audioLaneClick) return;

	if (roll._isDraggingProgressBar) {
		// 拖动导航条: 直接跟手 (不做缓动)
		roll._scrollFromSliderX(x, false);
		return;
	}
	if (roll._isDraggingPlayhead) {
		scrubTo(roll, x);
		return;
	}
	if (roll._isDraggingTrack) {
		updateTrackDrag(roll, y);
		return;
	}

	if (Math.abs(x - roll._dragStartX) > roll._dragThreshold
		|| Math.abs(y - roll._dragStartY) > roll._dragThreshold) {
		roll._hasMoved = true;
		if (roll._pendingPlace) roll._pendingPlace = false;
	}

	if (roll._isPanning) {
		const dx = x - roll._dragStartX;
		const dy = y - roll._dragStartY;
		roll.scrollX = Math.max(0, roll.scrollX - dx);
		roll.scrollY = roll.scrollY - dy;
		roll._clampScrollY();
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}

	if (roll._mouseButton !== 0) return;
	if (roll.currentTool === 'eraser') {
		eraseAt(roll, x, y);
		return;
	}
	if (roll.currentTool === 'brush') {
		brushDragTo(roll, x, y);
		return;
	}
	if (roll.currentTool === 'select' && roll._isSelecting) {
		setMarquee(roll, selectionRectTo(roll, x, y));
		updateEdgeAutoScroll(roll, x, y, true);
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}
	if (roll._isSelecting) {
		const rect = selectionRectTo(roll, x, y);
		setMarquee(roll, rect);
		if (roll._hasMoved) {
			const additive = e.shiftKey || e.ctrlKey || e.metaKey;
			selectByRect(roll, rect.tick1, rect.layer1, rect.tick2, rect.layer2, additive);
		}
		updateEdgeAutoScroll(roll, x, y, e.shiftKey || e.ctrlKey || e.metaKey);
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}
	if (roll._hasMoved && selectionCount(roll) > 0) {
		roll._isDraggingNote = true;
		updateDragPreview(roll, x, y);
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
}

/** 画笔拖动: 同一格去重, 否则鼠标停在一格里会不断重放同一笔. */
function brushDragTo(roll: Roll, x: number, y: number): void {
	const brushTick = roll._screenToTickNearest(x);
	const brushLayer = roll._screenToLayer(y);
	let brushKey = selectedKey(roll);
	if (brushKey < 0) brushKey = brushLayer;
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return;
	if (brushTick < 0 || brushLayer < 0 || brushLayer >= roll.trackCount) return;
	if (roll._lastPaintTick === brushTick && roll._lastPaintLayer === brushLayer) return;
	roll._lastPaintTick = brushTick;
	roll._lastPaintLayer = brushLayer;
	// 拖动绘制: 撤销点已在按下时记过, 这里只放置
	placeBrushNote(roll, brushTick, brushLayer, brushKey, false);
}

/** 光标: Space 可平移 / 各工具自身的提示. */
function updateCursor(roll: Roll): void {
	const cursor = roll._spaceHeld && !roll._isPanning
		? 'grab'
		: roll.currentTool === 'select' ? 'default' : 'crosshair';
	if (roll.canvas.style.cursor !== cursor) roll.canvas.style.cursor = cursor;
}

/** 音轨信息栏的悬停高亮: 名称区/拖动手柄改用文本/抓取光标, 其余按钮进入按下态高亮. */
function updatePanelHover(roll: Roll, x: number, y: number): void {
	const pw = roll._currentPanelWidth;
	let hit: TrackPanelHit | null = null;
	if (pw > 0 && x < pw && y >= roll._cfg.timelineHeight) {
		hit = hitTestTrackPanel(roll, x, y);
		if (hit && hit.type === 'name') roll.canvas.style.cursor = 'text';
		else if (hit && hit.type === 'drag') roll.canvas.style.cursor = 'grab';
	}
	const next = hit && hit.type !== 'name' && hit.type !== 'drag'
		? { layer: hit.layer, type: hit.type }
		: null;
	const previous = roll._trackPanelHover;
	const changed = next
		? !previous || previous.layer !== next.layer || previous.type !== next.type
		: !!previous;
	if (!changed) return;
	roll._trackPanelHover = next;
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

// ============ 鼠标松手 ============
/**
 * The release pass: commit exactly one gesture, in the same order the press could have started it.
 *
 * Leaving the canvas is normal, so the release is also listened for on the window; a release with no
 * press to match is ignored, which keeps a stray window `mouseup` from cancelling a live drag.
 */
export function mouseUp(roll: Roll, e: MouseEvent): void {
	// 音量旋钮收口: 提交最终音量并清理状态 (含解除指针锁定)
	if (roll._volumeKnobDrag) {
		finishKnobDrag(roll);
		return;
	}
	// 右键释放不参与收口 (右键只走 contextmenu)
	if (e.button === 2) {
		roll._rightDragMoved = false;
		return;
	}
	if (!roll._mouseDown) return;
	roll._mouseDown = false;

	if (roll._isErasing) {
		roll._isErasing = false;
		roll._erasedNoteIds = {};
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
	const pointerId = pointerIdOf(e);
	try {
		if (pointerId !== undefined && roll.canvas.hasPointerCapture(pointerId)) {
			roll.canvas.releasePointerCapture(pointerId);
		}
	} catch {
		// 未捕获时释放会抛错, 忽略
	}
	if (roll._trackPanelPressed) {
		if (roll._trackPanelPressed.type === 'addentry') roll._addEntryReleaseAt = performance.now();
		roll._trackPanelPressed = null;
		roll._fullRedrawNeeded = true;
		roll.render();
	}
	// 轨道拖拽排序: 先播归位动画, 收敛后再提交重排
	if (roll._isDraggingTrack) {
		settleTrackDrag(roll);
		return;
	}
	if (!roll._isDraggingNote) roll._dragPreview = null;

	const { x, y } = pointOf(roll, e);

	if (roll._lyricLaneClick || roll._audioLaneClick) {
		roll._lyricLaneClick = false;
		roll._audioLaneClick = false;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
		return;
	}
	// 播放头拖拽结束: 停在松手的浮点位置, 不回弹也不吸附
	if (roll._isDraggingPlayhead) {
		roll._isDraggingPlayhead = false;
		return;
	}
	if (roll._isDraggingProgressBar) {
		roll._isDraggingProgressBar = false;
		endPlaybackViewHold(roll);
		return;
	}
	// 选择工具框选结束: 一律增量添加 (等效一直按住 Ctrl)
	const marquee = marqueeOf(roll);
	if (roll.currentTool === 'select' && roll._isSelecting && marquee) {
		stopEdgeAutoScroll(roll);
		selectByRect(roll, marquee.tick1, marquee.layer1, marquee.tick2, marquee.layer2, true);
		roll._isSelecting = false;
		setMarquee(roll, null);
		roll._selectStartTick = 0;
		roll._selectStartLayer = 0;
		roll.render();
		return;
	}
	if (roll._isSelecting) {
		stopEdgeAutoScroll(roll);
		roll._isSelecting = false;
		const hadRect = !!marquee && (marquee.tick1 !== marquee.tick2 || marquee.layer1 !== marquee.layer2);
		setMarquee(roll, null);
		if (hadRect) {
			roll._fullRedrawNeeded = true;
			roll.render();
		}
	} else if (roll._isDraggingNote && selectionCount(roll) > 0) {
		stopEdgeAutoScroll(roll);
		finalizeDragMove(roll);
		roll._isDraggingNote = false;
		roll._fullRedrawNeeded = true;
		roll.render();
	}

	// 左键单击空白格: 放置音符
	if (roll._mouseButton === 0 && roll._pendingPlace && !roll._hasMoved) {
		roll._pendingPlace = false;
		placeNoteAt(roll, x, y);
	}
	if (roll._isPanning) {
		roll._isPanning = false;
		roll._panButton = -1;
		endPlaybackViewHold(roll);
		roll.canvas.style.cursor = 'crosshair';
	}
}

// ============ 右键菜单 ============
/**
 * The context-menu decision: timeline, track panel, lane rows, then a note menu.
 *
 * Right-click never moves the playhead and never starts a drag — the same rule the press handler
 * enforces — so a menu can be opened mid-playback without the view jumping. Menu contents belong to
 * the shell: this reports the hit through an intent and the shell fills its own overlay.
 */
export function contextMenu(roll: Roll, e: MouseEvent): void {
	if (isReadOnlyMode(roll)) {
		e.preventDefault();
		return;
	}
	e.preventDefault();
	e.stopPropagation();
	if (roll._rightDragMoved) {
		roll._rightDragMoved = false;
		return;
	}
	const { x, y } = pointOf(roll, e);
	const pw = roll._currentPanelWidth;
	// 菜单内容由外壳的覆盖层承载: 覆盖层不存在时不绘制, 但下面"右键静音=独奏"仍生效
	const menuReady = !!document.getElementById(ROLL_OVERLAY_IDS.contextMenu);

	// 时间栏 (进度条/刻度): 区间与播放跟随菜单
	const timeline = roll._timelineRect();
	if (y >= timeline.top && y <= timeline.bottom) {
		const tick = Math.max(0, Math.round(roll._screenToTick(x)));
		if (menuReady) roll._intents?.onTimelineContextMenu?.(e.clientX, e.clientY, tick);
		return;
	}

	if (x < pw && y >= roll._cfg.timelineHeight) {
		// 右键静音开关 = 独奏 (静音其他轨道), 与 FL Studio 一致
		const hit = hitTestTrackPanel(roll, x, y);
		if (hit && hit.type === 'mute') {
			toggleTrackSolo(roll, hit.layer);
			return;
		}
		const layer = roll._screenToLayer(y);
		if (layer >= 0 && layer < roll.trackCount) {
			if (menuReady) roll._intents?.onTrackContextMenu?.(layer, e.clientX, e.clientY);
			return;
		}
	}

	// 歌词/音频轨道行: 没有可换算的 tick 时传 -1, 表示"按播放头位置"
	const laneKind = laneAt(roll, y);
	if (laneKind) {
		const tick = x >= pw ? roll._screenToTick(x) : -1;
		if (!menuReady) return;
		if (laneKind.kind === 'lyric') roll._intents?.onLyricLaneContextMenu?.(laneKind.lane, tick, e.clientX, e.clientY);
		else roll._intents?.onAudioLaneContextMenu?.(laneKind.lane, tick, e.clientX, e.clientY);
		return;
	}

	const clicked = noteAt(roll, x, y);
	if (clicked && (!clicked.id || !roll.selectedNotes[clicked.id])) selectNote(roll, clicked, false);
	roll._lastMouseX = x;
	roll._lastMouseY = y;
	if (menuReady) roll._intents?.onContextMenu?.(x, y, selectedIds(roll), false);
}

/** 长按/触屏收口: 先做缩小动画再弹菜单 (legacy `_showContextMenu`). */
export function showRollContextMenu(roll: Roll): void {
	if (!document.getElementById(ROLL_OVERLAY_IDS.contextMenu)) return;
	roll._intents?.onContextMenu?.(roll._lastMouseX, roll._lastMouseY, selectedIds(roll), true);
}

// ============ 播放头 / 视图 ============
/** 播放头位置: 画布、覆盖层与状态栏读同一个浮点 tick. */
export function setPlayhead(roll: Roll, tick: number): void {
	roll.playheadTick = tick;
	roll._fullRedrawNeeded = true;
	roll.redrawPlaybackOverlay();
	roll.requestRender();
}

/** 带意图的跳转: 写入播放头并上报给 transport, 由 store 回写到所有窗口. */
export function seekToTick(roll: Roll, tick: number, _immediate?: boolean): void {
	const target = Math.max(0, Math.min(roll.totalTicks, tick));
	setPlayhead(roll, target);
	roll.render();
	roll._intents?.onSeek?.(target);
}

/** 标尺或播放头按下: 一个时间值跟随指针, 拖动与松手都不取整. */
export function scrubTo(roll: Roll, x: number, y?: number): void {
	roll._isDraggingPlayhead = true;
	roll._mouseDown = true;
	if (y !== undefined) {
		roll._dragStartX = x;
		roll._dragStartY = y;
	}
	const tick = Math.max(0, roll._screenToTickFloat(x));
	setPlayhead(roll, tick);
	roll._intents?.onSeek?.(tick);
}

/** 播放中拖动查看: 挂起自动翻页, 直到松手. */
export function beginPlaybackViewHold(roll: Roll): void {
	if (!roll.isPlaying) return;
	if (roll._playbackReturnRAF) {
		cancelAnimationFrame(roll._playbackReturnRAF);
		roll._playbackReturnRAF = null;
	}
	roll._playbackViewHold = true;
}

/** 松手: 播放中且开启跟随时平滑回到播放头位置. */
export function endPlaybackViewHold(roll: Roll): void {
	if (roll._playbackReturnRAF) {
		cancelAnimationFrame(roll._playbackReturnRAF);
		roll._playbackReturnRAF = null;
	}
	roll._playbackViewHold = false;
	if (!roll.isPlaying) return;
	// 关闭跟随时用户手动翻页的位置就是要看的位置
	if (!roll._followState().enabled) return;
	const from = roll.scrollX;
	const start = performance.now();
	const duration = 240;
	const step = (): void => {
		roll._playbackReturnRAF = null;
		// 播放已停止或用户再次按住: 交回控制权
		if (!roll.isPlaying || roll._playbackViewHold) return;
		const t = Math.min(1, (performance.now() - start) / duration);
		const eased = 1 - Math.pow(1 - t, 3);
		roll.scrollX = from + (playbackScrollTarget(roll) - from) * eased;
		roll._fullRedrawNeeded = true;
		roll.render();
		if (t < 1) roll._playbackReturnRAF = requestAnimationFrame(step);
	};
	roll._playbackReturnRAF = requestAnimationFrame(step);
}

/** 跟随目标 scrollX: 居中跟随时钉住播放头, 否则按页对齐. */
function playbackScrollTarget(roll: Roll): number {
	const width = roll.displayWidth;
	const originX = roll._editOriginX();
	const cellW = roll._cfg.cellW * roll._zoomX();
	if (!(width > 0) || !(cellW > 0)) return roll.scrollX;
	const follow = roll._followState();
	if (!follow.enabled) return roll.scrollX;
	const tick = roll._getDisplayTick();
	if (!Number.isFinite(tick)) return roll.scrollX;
	return follow.centered
		? roll._followScrollTarget(tick, width, originX, cellW, follow.mode)
		: roll._pageScrollTarget(tick, width, originX, cellW);
}

// ============ 边缘自动滚动 ============
/**
 * 框选到画布边缘时持续翻页, 越靠边越快.
 *
 * 选择框的锚点是网格坐标, 翻页后仍指向同一格, 所以这里每帧只重算当前角; 指针越过左边界
 * (已经进入音轨面板) 时按全速向左, 否则快速拖动会直接跳过触发窗口.
 */
export function updateEdgeAutoScroll(roll: Roll, x: number, y: number, additive: boolean): void {
	roll._edgeCurrentX = x;
	roll._edgeCurrentY = y;
	roll._edgeAdditive = additive;
	const pw = roll._currentPanelWidth;
	const top = roll._cfg.timelineHeight;
	const editW = roll.displayWidth - pw;
	const editH = roll._editAreaBottom() - top;
	let dx = 0;
	let dy = 0;
	if (y > top) {
		const relX = x - pw;
		const relY = y - top;
		if (relX <= 0) dx = -EDGE_SCROLL_MAX;
		else if (relX < EDGE_SCROLL_PX) dx = -(EDGE_SCROLL_MIN + (EDGE_SCROLL_MAX - EDGE_SCROLL_MIN) * (1 - relX / EDGE_SCROLL_PX));
		else if (relX > editW - EDGE_SCROLL_PX) dx = EDGE_SCROLL_MIN + (EDGE_SCROLL_MAX - EDGE_SCROLL_MIN) * (1 - (editW - relX) / EDGE_SCROLL_PX);
		if (relY < EDGE_SCROLL_PX) dy = -(EDGE_SCROLL_MIN + (EDGE_SCROLL_MAX - EDGE_SCROLL_MIN) * (1 - relY / EDGE_SCROLL_PX));
		else if (relY > editH - EDGE_SCROLL_PX) dy = EDGE_SCROLL_MIN + (EDGE_SCROLL_MAX - EDGE_SCROLL_MIN) * (1 - (editH - relY) / EDGE_SCROLL_PX);
	}
	roll._edgeScrollDx = dx;
	roll._edgeScrollDy = dy;
	if (dx === 0 && dy === 0) return;
	startEdgeScroll(roll);
}

/** 边缘滚动帧循环: 每帧按当前速度平移视口, 再把选择框的当前角重算到新视口下. */
function startEdgeScroll(roll: Roll): void {
	if (roll._edgeScrollRAF) return;
	const step = (): void => {
		roll._edgeScrollRAF = null;
		roll.scrollX = Math.max(0, Math.min(roll._getMaxScrollX(), roll.scrollX + roll._edgeScrollDx));
		roll.scrollY = roll.scrollY + roll._edgeScrollDy;
		roll._clampScrollY();
		const currentX = roll._edgeCurrentX;
		if (currentX != null && roll._isSelecting) {
			const rect = selectionRectTo(roll, currentX, roll._edgeCurrentY ?? 0);
			setMarquee(roll, rect);
			selectByRect(roll, rect.tick1, rect.layer1, rect.tick2, rect.layer2, roll._edgeAdditive);
		}
		roll._fullRedrawNeeded = true;
		roll.render();
		// 指针离开边缘后速度归零, 下一帧自然停住
		if (roll._edgeScrollDx !== 0 || roll._edgeScrollDy !== 0) {
			roll._edgeScrollRAF = requestAnimationFrame(step);
		}
	};
	roll._edgeScrollRAF = requestAnimationFrame(step);
}

export function stopEdgeAutoScroll(roll: Roll): void {
	if (roll._edgeScrollRAF) {
		cancelAnimationFrame(roll._edgeScrollRAF);
		roll._edgeScrollRAF = null;
	}
	roll._edgeScrollDx = 0;
	roll._edgeScrollDy = 0;
	roll._edgeCurrentX = null;
	roll._edgeCurrentY = null;
}
