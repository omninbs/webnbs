/**
 * Mouse interaction for the roll: the public intent contract, the listener mount, the legacy method
 * face, and the press that starts a gesture.
 *
 * The legacy editor decided every pointer gesture in four methods on the roll and kept the outcome
 * in transient fields on the same object; this layer installs the listeners those methods were
 * bound to and runs the same state machine on the same fields. The press is decided here, the move
 * pass and the release continue it in `interaction-pointer.ts`, the note grid is
 * `interaction-notes.ts`, and the track panel is `interaction-panel.ts`.
 *
 * The roll owns the document, so an edit the canvas cannot make by itself — add, move, delete,
 * select, seek — is reported through `RollIntents` instead of being invented here. What this layer
 * still writes is the visual half the legacy also wrote: the note cells actually painted, the
 * selection overlay and the camera. Menus are drawn into the HTML overlays the shell owns —
 * `#context-menu` for every menu whose contents the application decides, `#track-more-menu` for the
 * touch-width track menu — and the legacy names stay attached to the roll (`_hitTestTrackPanel`,
 * `_commitTrackVolume`, `_eraseAt`, `_placeBrushNote`, `_snapDragPositions`, …) so the wheel, touch
 * and note lanes reach the same entry points instead of growing their own copies.
 */

import type { Roll, RollNote, TrackInfo } from './roll';
import type { MarqueeRect, NoteMove, NewNote, PanelHover, TrackDragKind, TrackPanelHit } from './interaction-notes';
import {
	clearSelection,
	closeRollOverlays,
	eraseAt,
	isReadOnlyMode,
	isTouchLike,
	laneAt,
	middleEraseAt,
	middleEraseStart,
	noteAt,
	placeBrushNote,
	placeNoteAt,
	pointOf,
	pointerIdOf,
	registerAssistRoll,
	selectNote,
	selectionCount,
	selectedKey,
	toggleSelection,
	toggleTrackSelect,
	updateSustainPreview,
} from './interaction-notes';
import {
	clearTrackPanelTooltip,
	commitTrackReorderIfPending,
	commitTrackVolume,
	dragRowOfHit,
	finishKnobDrag,
	handleTrackPanelHit,
	hitTestTrackPanel,
	lockKnobPointer,
	openNameEditor,
	previewTrackVolume,
	settleTrackDrag,
	showTrackMoreMenu,
	startTrackAnim,
	stopTrackAnim,
	toggleTrackSolo,
	tryVolumeKnobDoubleClick,
	unlockKnobPointer,
	updateTrackDrag,
} from './interaction-panel';
import {
	beginDragPreview,
	beginPlaybackViewHold,
	contextMenu,
	endPlaybackViewHold,
	finalizeDragMove,
	makeSelectionRect,
	mouseMove,
	mouseUp,
	moveSelectedNotes,
	removeOverlappedNotes,
	scrubTo,
	seekToTick,
	selectByRect,
	selectionRectTo,
	setMarquee,
	showRollContextMenu,
	snapDragPositions,
	stopEdgeAutoScroll,
	updateDragPreview,
	updateEdgeAutoScroll,
} from './interaction-pointer';

// ============ 意图 ============
export type { NoteMove, NewNote } from './interaction-notes';

/**
 * The edits a gesture may request, forwarded to the application unchanged.
 *
 * The five required members are the ones no canvas can carry out: they change the song. Everything
 * below them is optional because a shell that has no track panel, no menu or no read-only mode can
 * simply omit it — the gesture then keeps its visual behaviour and reports nothing.
 */
export interface RollIntents {
	onAddNote(tick: number, layer: number, key: number): void;
	onMoveNotes(moves: NoteMove[]): void;
	onDeleteNotes(ids: string[]): void;
	onSelect(ids: string[], additive?: boolean): void;
	onSeek(tick: number): void;

	// ---- 批量放置 / 编辑事务 ----
	/** 一组音符 (延音放置). 未提供时逐个调用 `onAddNote`. */
	onAddNotes?(notes: NewNote[]): void;
	/** 一次手势开始, 应用层据此记录撤销点 (legacy 的 onNoteDragStart). */
	onEditStart?(): void;
	/** 本层已把音符写进自身状态, 应用层据此同步. */
	onNotesChanged?(notes: RollNote[]): void;
	onSelectionChanged?(notes: RollNote[]): void;
	/** 试听一个音符 (点击已有音符/放置提示音). */
	onNotePreview?(instrument: number, key: number): void;
	/** 延音音色的音量包络; 未提供时延音组按恒定音量放置. */
	sustainVelocity?(instrument: number, startVel: number, elapsedMs: number): number;
	/** 当前曲速 (tick/秒), 供延音包络换算时间. */
	ticksPerSecond?(): number;

	// ---- 菜单 ----
	onContextMenu?(x: number, y: number, ids: string[], isLongPress: boolean): void;
	onTimelineContextMenu?(clientX: number, clientY: number, tick: number): void;
	onTrackContextMenu?(layer: number, clientX: number, clientY: number): void;
	onAddTrackMenu?(clientX: number, clientY: number): void;
	onLyricLaneContextMenu?(lane: number, tick: number, clientX: number, clientY: number): void;
	onAudioLaneContextMenu?(lane: number, tick: number, clientX: number, clientY: number): void;

	// ---- 音轨信息栏 ----
	onTrackChanged?(layer: number, info: TrackInfo): void;
	onSetTrackVolume?(layer: number, volume: number): void;
	onVolumeChangeStart?(layer: number): void;
	onTrackRename?(layer: number, name: string): void;
	onToggleSolo?(layer: number): void;
	onDeleteTrack?(layer: number): void;
	/** 逐格移动轨道 (无拖拽排序回调时的退化路径). */
	onMoveTrack?(layer: number, dir: number): void;
	/** 拖拽排序落点: 把 `from` 层移到 `to` 层. */
	onReorderTrack?(from: number, to: number): void;
	onReorderLyricLane?(lane: number, after: number): void;
	onReorderAudioLane?(lane: number, after: number): void;
	onDeleteLyricLane?(lane: number): void;
	onRenameLyricLane?(lane: number, name: string): void;
	onDeleteAudioLane?(lane: number): void;
	onRenameAudioLane?(lane: number, name: string): void;
	onSelectAllInLayer?(layer: number): void;
	onPerformanceLayersChanged?(layers: number[]): void;
	onTrackSelectChanged?(layers: number[]): void;

	// ---- 歌词/音频轨道的块交互 (由轨道子系统实现, 本层只转交按下位置) ----
	onLanePress?(kind: 'lyric' | 'audio', lane: number, x: number, y: number): void;
	onLaneDoubleClick?(x: number, y: number): void;

	/** 只读模式: 只保留平移/进度条/标尺/播放头拖动. */
	isReadOnly?(): boolean;
}

/** 注入意图表; 传 `null` 让本层退回直接改自身状态 (独立画布/演示用). */
export function setRollIntents(roll: Roll, intents: RollIntents | null): void {
	roll._intents = intents;
}

// ============ 模块增补 ============
/**
 * 事件层写入的瞬时字段.
 *
 * `roll.ts` 只声明了手势判定要读的那几个, 其余是 legacy 原型上的同名字段; 这些都在
 * `bindRollEvents` 里初始化, 所以挂事件之前它们还是 undefined. 选择框写进 `_selectionRect`
 * (该字段的类型是像素形状, 但绘制层按网格形状读取, 见 `marqueeOf`).
 */
declare module './roll' {
	interface Roll extends RollInteractionMethods {
		_intents: RollIntents | null;
		_eventsBound: boolean;
		_eventsDisposers: Array<() => void>;
		/** 刚刚关闭菜单: 这次按下只是"关掉残留", 不放置音符. */
		_suppressNextClick: boolean;
		_lastMouseX: number;
		_lastMouseY: number;
		_rightDragMoved: boolean;
		_isErasing: boolean;
		_erasedNoteIds: Record<string, boolean>;
		_lastPaintTick: number;
		_lastPaintLayer: number;
		_timelineDragStartX: number;
		_timelineDragMoved: boolean;
		_lyricLaneClick: boolean;
		_audioLaneClick: boolean;
		_trackPanelHover: PanelHover | null;
		_trackPanelPressed: PanelHover | null;
		_draggedTrackLayer: number;
		_dragTargetLayer: number;
		_trackDragGrabY: number;
		_trackDragKind: TrackDragKind;
		_addEntryReleaseAt: number;
		/** 「添加轨道」按钮的命中矩形, 由音轨栏绘制写入; 未绘制时为 null. */
		_addEntryBtnRect: { x: number; y: number; w: number; h: number } | null;
		_edgeScrollRAF: number | null;
		_edgeScrollDx: number;
		_edgeScrollDy: number;
		_edgeCurrentX: number | null;
		_edgeCurrentY: number | null;
		_edgeAdditive: boolean;
		_knobPointerLocked: boolean;
		_knobLockBindings: boolean;
		readOnly: boolean;
	}
}

// ============ 挂载 ============
/**
 * Installs the mouse listeners the legacy `_bindEvents` installed on the canvas and the window.
 *
 * The window pairs are not redundant: a drag that leaves the canvas (over the track panel, an HTML
 * overlay or outside the page) must still move and finish, otherwise a marquee freezes mid-drag and
 * the next press inherits a stale selection. Calling this twice is a no-op.
 */
export function bindRollEvents(roll: Roll): void {
	if (roll._eventsBound) return;
	roll._eventsBound = true;
	registerAssistRoll(roll);
	roll._intents ??= null;
	initInteractionState(roll);
	installInteractionMethods(roll);

	const canvas = roll.canvas;
	const disposers = roll._eventsDisposers;
	const listen = (target: EventTarget, type: string, handler: (event: never) => void, options?: AddEventListenerOptions): void => {
		const listener = handler as unknown as EventListener;
		target.addEventListener(type, listener, options);
		disposers.push(() => target.removeEventListener(type, listener, options));
	};

	listen(canvas, 'mousedown', (e: MouseEvent) => {
		// 拖动期间捕获指针: 移出画布 (进入音轨面板/覆盖层) 时仍能收到 move/up
		const pointerId = pointerIdOf(e);
		try {
			if (pointerId !== undefined) canvas.setPointerCapture(pointerId);
		} catch {
			// 浏览器不支持/指针已释放: 无捕获也能靠 window 兜底
		}
		mouseDown(roll, e);
	});
	listen(canvas, 'mousemove', (e: MouseEvent) => mouseMove(roll, e));
	// mousemove 不受指针捕获影响: 光标在画布外时 canvas 收不到事件, 必须由 window 继续驱动
	listen(window, 'mousemove', (e: MouseEvent) => {
		if (!roll._mouseDown || e.target === canvas) return;
		mouseMove(roll, e);
	});
	listen(canvas, 'mouseup', (e: MouseEvent) => mouseUp(roll, e));
	listen(window, 'mouseup', (e: MouseEvent) => mouseUp(roll, e));
	listen(canvas, 'mouseleave', () => leaveCanvas(roll));
	listen(canvas, 'contextmenu', (e: MouseEvent) => {
		// 片段编辑模式有独立右键菜单, 不能再触发 NBS 菜单
		if (roll.segmentsEditMode) return;
		contextMenu(roll, e);
	});
	listen(canvas, 'dblclick', (e: MouseEvent) => {
		if (isReadOnlyMode(roll)) return;
		if (tryVolumeKnobDoubleClick(roll, e)) return;
		roll._intents?.onLaneDoubleClick?.(e.clientX, e.clientY);
	});
	// Space+左键平移: 只有这里维护 `_spaceHeld`, 平移分支才有机会生效
	listen(window, 'keydown', (e: KeyboardEvent) => {
		if (e.code === 'Space' && !e.repeat) roll._spaceHeld = true;
	});
	listen(window, 'keyup', (e: KeyboardEvent) => {
		if (e.code !== 'Space') return;
		roll._spaceHeld = false;
		if (roll._panButton === 0) {
			roll._isPanning = false;
			roll._panButton = -1;
			canvas.style.cursor = 'crosshair';
		}
	});
}

/** Removes every listener `bindRollEvents` installed; the roll can be re-bound afterwards. */
export function unbindRollEvents(roll: Roll): void {
	for (const dispose of roll._eventsDisposers ?? []) dispose();
	roll._eventsDisposers = [];
	roll._eventsBound = false;
	stopEdgeAutoScroll(roll);
	closeRollOverlays();
	unlockKnobPointer(roll);
}

/** 事件层字段的初值; 与 legacy 构造函数的默认一致. */
function initInteractionState(roll: Roll): void {
	roll._eventsDisposers = [];
	roll._suppressNextClick = false;
	roll._lastMouseX = 0;
	roll._lastMouseY = 0;
	roll._rightDragMoved = false;
	roll._isErasing = false;
	roll._erasedNoteIds = {};
	roll._lastPaintTick = -1;
	roll._lastPaintLayer = -1;
	roll._timelineDragStartX = 0;
	roll._timelineDragMoved = false;
	roll._lyricLaneClick = false;
	roll._audioLaneClick = false;
	roll._trackPanelHover = null;
	roll._trackPanelPressed = null;
	roll._draggedTrackLayer = -1;
	roll._dragTargetLayer = -1;
	roll._trackDragGrabY = 0;
	roll._trackDragKind = 'track';
	roll._addEntryReleaseAt = 0;
	roll._addEntryBtnRect = null;
	roll._edgeScrollRAF = null;
	roll._edgeScrollDx = 0;
	roll._edgeScrollDy = 0;
	roll._edgeCurrentX = null;
	roll._edgeCurrentY = null;
	roll._edgeAdditive = false;
	roll._knobPointerLocked = false;
	roll._knobLockBindings = false;
	setMarquee(roll, null);
	roll.readOnly = false;
}

// ============ 实例方法 ============
/**
 * The mouse layer's legacy prototype methods, attached to one roll.
 *
 * Siblings reach them by their legacy names — the wheel nudges a knob through `_commitTrackVolume`,
 * the touch stroke paints through `_placeBrushNote`, the note lane snapshots a drag through
 * `_snapDragPositions` — so they are installed on the instance rather than mixed onto the
 * prototype: this file must not be evaluated before `roll.ts` defines the class.
 */
export function installInteractionMethods(roll: Roll): void {
	Object.assign(roll, rollInteractionMethods);
}

/** 本层对外的方法面; 签名与 legacy 原型方法一一对应. */
const rollInteractionMethods = {
	_onMouseDown(this: Roll, e: MouseEvent): void { mouseDown(this, e); },
	_onMouseMove(this: Roll, e: MouseEvent): void { mouseMove(this, e); },
	_onMouseUp(this: Roll, e: MouseEvent): void { mouseUp(this, e); },
	_onContextMenu(this: Roll, e: MouseEvent): void { contextMenu(this, e); },
	isReadOnlyMode(this: Roll): boolean { return isReadOnlyMode(this); },

	// ---- 音轨信息栏 ----
	_hitTestTrackPanel(this: Roll, x: number, y: number): TrackPanelHit | null { return hitTestTrackPanel(this, x, y); },
	_handleTrackPanelHit(this: Roll, hit: TrackPanelHit, event: { clientX: number; clientY: number }): void {
		handleTrackPanelHit(this, hit, event);
	},
	_toggleTrackSolo(this: Roll, layer: number): void { toggleTrackSolo(this, layer); },
	_showTrackMoreMenu(this: Roll, layer: number, clientX: number, clientY: number): void {
		showTrackMoreMenu(this, layer, clientX, clientY);
	},
	_previewTrackVolume(this: Roll, layer: number, value: number): number { return previewTrackVolume(this, layer, value); },
	_commitTrackVolume(this: Roll, layer: number, value: number): void { commitTrackVolume(this, layer, value); },
	_tryVolumeKnobDoubleClick(this: Roll, e: MouseEvent): boolean { return tryVolumeKnobDoubleClick(this, e); },
	_showTrackNameEditor(this: Roll, hit: TrackPanelHit): void { openNameEditor(this, hit); },
	_showContextMenu(this: Roll): void { showRollContextMenu(this); },

	// ---- 轨道拖拽排序 ----
	_dragRowOfHit(this: Roll, hit: TrackPanelHit): number { return dragRowOfHit(this, hit); },
	_updateTrackDrag(this: Roll, screenY: number): void { updateTrackDrag(this, screenY); },
	_settleTrackDrag(this: Roll): void { settleTrackDrag(this); },
	_startTrackAnim(this: Roll): void { startTrackAnim(this); },
	_stopTrackAnim(this: Roll): void { stopTrackAnim(this); },
	_commitTrackReorderIfPending(this: Roll): void { commitTrackReorderIfPending(this); },

	// ---- 选择与拖动 ----
	_makeSelectionRect(this: Roll, x1: number, y1: number, x2: number, y2: number): MarqueeRect {
		return makeSelectionRect(this, x1, y1, x2, y2);
	},
	_selectionRectTo(this: Roll, x2: number, y2: number): MarqueeRect { return selectionRectTo(this, x2, y2); },
	_selectByRect(this: Roll, tick1: number, layer1: number, tick2: number, layer2: number, additive: boolean): void {
		selectByRect(this, tick1, layer1, tick2, layer2, additive);
	},
	_snapDragPositions(this: Roll): void { snapDragPositions(this); },
	_beginDragPreview(this: Roll, x: number, y: number, anchorId: string | null): void { beginDragPreview(this, x, y, anchorId); },
	_updateDragPreview(this: Roll, x: number, y: number): void { updateDragPreview(this, x, y); },
	_moveSelectedNotes(this: Roll, tickDelta: number, layerDelta: number): void { moveSelectedNotes(this, tickDelta, layerDelta); },
	_finalizeDragMove(this: Roll): void { finalizeDragMove(this); },
	_removeOverlappedNotes(this: Roll): void { removeOverlappedNotes(this); },

	// ---- 放置与擦除 ----
	_placeNoteAt(this: Roll, x: number, y: number): void { placeNoteAt(this, x, y); },
	_placeBrushNote(this: Roll, tick: number, layer: number, key: number, isStart: boolean): void {
		placeBrushNote(this, tick, layer, key, isStart);
	},
	_updateSustainPreview(this: Roll, x: number, y: number): void { updateSustainPreview(this, x, y); },
	_eraseAt(this: Roll, x: number, y: number): void { eraseAt(this, x, y); },
	_middleEraseStart(this: Roll, x: number, y: number): boolean { return middleEraseStart(this, x, y); },
	_middleEraseAt(this: Roll, x: number, y: number): void { middleEraseAt(this, x, y); },

	// ---- 播放头与视图 ----
	seekToTick(this: Roll, tick: number, immediate?: boolean): void { seekToTick(this, tick, immediate); },
	_beginPlaybackViewHold(this: Roll): void { beginPlaybackViewHold(this); },
	_endPlaybackViewHold(this: Roll): void { endPlaybackViewHold(this); },
	_finishKnobDrag(this: Roll): void { finishKnobDrag(this); },
	_updateEdgeAutoScroll(this: Roll, x: number, y: number, additive: boolean): void {
		updateEdgeAutoScroll(this, x, y, additive);
	},
	_stopEdgeAutoScroll(this: Roll): void { stopEdgeAutoScroll(this); },
};

/** 混入 `Roll` 的鼠标交互方法签名. */
export type RollInteractionMethods = typeof rollInteractionMethods;

// ============ 鼠标按下 ============
/** 播放头红线的抓取半径 (px). */
const PLAYHEAD_GRAB_PX = 6;

/**
 * The press decision, in the legacy order: pan, progress bar, lanes, ruler, playhead, track panel,
 * then the tool. Each branch either consumes the press or falls through, so the first branch that
 * recognises the pointer wins and no two systems act on one press.
 */
function mouseDown(roll: Roll, e: MouseEvent): void {
	// 菜单刚被关掉: 这次按下只是"关掉残留", 不能顺手放一个音符
	if (roll._suppressNextClick) {
		roll._suppressNextClick = false;
		return;
	}
	const { x, y } = pointOf(roll, e);
	roll._lastMouseX = x;
	roll._lastMouseY = y;
	const pw = roll._currentPanelWidth;

	// 右键只走 contextmenu: 不设置 _mouseDown, 不 seek, 不启停 playback view hold
	if (e.button === 2) {
		e.preventDefault();
		return;
	}
	if (roll.segmentsEditMode && isReadOnlyMode(roll)) return;
	// 片段编辑模式: 片段绘画区的左键归片段时间线, 中键保留平移
	if (roll.segmentsEditMode) {
		if (e.button === 1) beginPan(roll, x, y, e.button);
		return;
	}

	// Space+左键平移 (不受浏览器右键手势影响的平移方式)
	if (e.button === 0 && roll._spaceHeld) {
		beginPan(roll, x, y, 0);
		e.preventDefault();
		return;
	}

	const zone = roll._timelineZoneAt(y);
	if (zone === 'progress') {
		roll._isDraggingProgressBar = true;
		roll._mouseDown = true;
		roll._dragStartX = x;
		roll._dragStartY = y;
		beginPlaybackViewHold(roll);
		// 点击导航条: 平滑滚动到目标位置 (而不是瞬间跳转)
		roll._scrollFromSliderX(x, true);
		return;
	}

	// 歌词/音频轨道行: 先清空音符选中, 再交给轨道子系统; 这里只吃下按下, 避免误放置
	const laneKind = laneAt(roll, y);
	if (e.button === 0 && laneKind && x >= pw) {
		if (isReadOnlyMode(roll)) return;
		if (laneKind.kind === 'lyric') roll._lyricLaneClick = true;
		else roll._audioLaneClick = true;
		clearSelection(roll);
		roll._mouseDown = true;
		roll._pendingPlace = false;
		roll._hasMoved = false;
		roll._isDraggingNote = false;
		roll._isPanning = false;
		roll._mouseButton = e.button;
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._intents?.onLanePress?.(laneKind.kind, laneKind.lane, x, y);
		e.preventDefault();
		return;
	}

	// 时间轴标尺: 按下即开始连续拖动播放头, 时间不被取整
	if (zone === 'ruler' && x >= pw) {
		scrubTo(roll, x, y);
		return;
	}

	// 播放头红线附近按下: 进入播放头拖拽
	if (e.button === 0 && y >= roll._cfg.timelineHeight && x >= pw && grabPlayhead(roll, x, y)) return;

	// 只读模式: 仅保留平移/进度条/标尺/播放头
	if (isReadOnlyMode(roll)) return;

	if (x < pw && y >= roll._cfg.timelineHeight && e.button === 0 && pressTrackPanel(roll, e, x, y)) return;

	roll._mouseButton = e.button;
	roll._mouseDown = true;
	roll._hasMoved = false;
	roll._dragStartX = x;
	roll._dragStartY = y;
	roll._isDraggingNote = false;
	roll._pendingPlace = false;
	roll._isErasing = false;
	roll._erasedNoteIds = {};
	roll._isPanning = false;
	roll._rightDragMoved = false;

	const clicked = noteAt(roll, x, y);
	const additive = e.shiftKey || e.ctrlKey || e.metaKey;

	if (roll.currentTool === 'select' && e.button === 0) {
		beginSelectTool(roll, x, y, clicked);
		return;
	}
	if (roll.currentTool === 'eraser' && e.button === 0) {
		roll._intents?.onEditStart?.();
		eraseAt(roll, x, y);
		return;
	}
	if (roll.currentTool === 'brush' && e.button === 0) {
		const brushTick = roll._screenToTickNearest(x);
		const brushLayer = roll._screenToLayer(y);
		let brushKey = selectedKey(roll);
		// 未通过钢琴键盘选音调时回退为当前层 (与默认工具点击放置一致)
		if (brushKey < 0) brushKey = brushLayer;
		if (x >= pw && y >= roll._cfg.timelineHeight
			&& brushTick >= 0 && brushLayer >= 0 && brushLayer < roll.trackCount) {
			roll._lastPaintTick = brushTick;
			roll._lastPaintLayer = brushLayer;
			placeBrushNote(roll, brushTick, brushLayer, brushKey, true);
		}
		return;
	}
	// 选轨模式 (演奏模式 / 歌曲压缩的通用选轨): 点击切换该行
	if ((roll.currentTool === 'performance' || roll._trackSelectMode) && e.button === 0) {
		toggleTrackSelect(roll, roll._screenToLayer(y));
		return;
	}

	if (e.button === 0) {
		if (clicked) pressNote(roll, clicked, x, y, additive);
		else pressEmpty(roll, x, y, additive);
		return;
	}
	if (e.button === 1) {
		// 中键: 命中音符 = 扫除手势, 空白处 = 平移
		if (middleEraseStart(roll, x, y)) {
			e.preventDefault();
			return;
		}
		beginPan(roll, x, y, e.button);
		e.preventDefault();
	}
}

/** 按下选中工具: 有音符则多选/反选并准备拖动, 空白处则开框选 (默认增量添加). */
function beginSelectTool(roll: Roll, x: number, y: number, clicked: RollNote | null): void {
	if (clicked) {
		toggleSelection(roll, clicked);
		// 刚被取消选中的音符不拖动
		if (clicked.id && roll.selectedNotes[clicked.id]) {
			snapDragPositions(roll);
			beginDragPreview(roll, x, y, clicked.id);
		}
		return;
	}
	roll._isSelecting = true;
	roll._selectStartTick = roll._screenToTick(x);
	roll._selectStartLayer = roll._screenToLayer(y);
	setMarquee(roll, makeSelectionRect(roll, x, y, x, y));
}

/** 按下已有音符 (默认工具): 选择规则与 legacy 一致, 然后一律进入拖动预览. */
function pressNote(roll: Roll, clicked: RollNote, x: number, y: number, additive: boolean): void {
	if (additive) {
		toggleSelection(roll, clicked);
	} else if (clicked.id && roll.selectedNotes[clicked.id] && selectionCount(roll) > 1) {
		// 点击已选中的多选音符: 保持选择不变
	} else if (!clicked.id || !roll.selectedNotes[clicked.id]) {
		selectNote(roll, clicked, false);
	}
	snapDragPositions(roll);
	beginDragPreview(roll, x, y, clicked.id ?? null);
	roll._intents?.onNotePreview?.(clicked.instrument, clicked.key);
	roll._fullRedrawNeeded = true;
	roll.render();
}

/**
 * 按下空白格: 开框选, 并决定松手时是否放置音符.
 *
 * 已有选中音符时这一下是"取消选择", 松手不能顺手放置 (legacy 的同一判定), 否则用户每清理
 * 一次选区都会多出一个音符.
 */
function pressEmpty(roll: Roll, x: number, y: number, additive: boolean): void {
	const hadSelection = selectionCount(roll) > 0;
	roll._isSelecting = true;
	roll._selectStartTick = roll._screenToTick(x);
	roll._selectStartLayer = roll._screenToLayer(y);
	setMarquee(roll, makeSelectionRect(roll, x, y, x, y));
	roll._pendingPlace = !additive && !hadSelection;
	if (!additive) clearSelection(roll);
	if (hadSelection) {
		roll._fullRedrawNeeded = true;
		roll.render();
	}
}

/** 进入平移: 记下锚点并挂起播放跟随, 让用户拖得动正在播放的视图. */
function beginPan(roll: Roll, x: number, y: number, button: number): void {
	roll._mouseDown = true;
	roll._hasMoved = false;
	roll._dragStartX = x;
	roll._dragStartY = y;
	roll._isPanning = true;
	roll._panButton = button;
	roll._rightDragMoved = false;
	beginPlaybackViewHold(roll);
	roll.canvas.style.cursor = 'grabbing';
}

/** 播放头红线抓取: 命中即接管, 返回是否命中. */
function grabPlayhead(roll: Roll, x: number, y: number): boolean {
	const tick = roll.playheadTick;
	if (tick == null) return false;
	if (Math.abs(x - roll._tickToScreen(tick)) > PLAYHEAD_GRAB_PX) return false;
	scrubTo(roll, x, y);
	return true;
}

/** 音轨信息栏按下: 返回是否已消费这次按下. */
function pressTrackPanel(roll: Roll, e: MouseEvent, x: number, y: number): boolean {
	const hit = hitTestTrackPanel(roll, x, y);
	if (!hit) return false;

	// 拖动手柄: 桌面端直接进入拖拽排序 (与歌词/音频轨道共用同一状态机)
	if (hit.type === 'drag' || hit.type === 'lyric-drag' || hit.type === 'audio-drag') {
		const row = dragRowOfHit(roll, hit);
		roll._isDraggingTrack = true;
		roll._draggedTrackLayer = row;
		roll._dragTargetLayer = row;
		roll._trackDragGrabY = y;
		// 上次排序动画未提交时先提交, 否则这一格位移会被直接清掉
		if (roll._trackAnimPendingReorder) commitTrackReorderIfPending(roll);
		else stopTrackAnim(roll);
		roll._mouseDown = true;
		roll._dragStartX = x;
		roll._dragStartY = y;
		roll._fullRedrawNeeded = true;
		roll.render();
		return true;
	}
	// 音量旋钮: 按下即进入垂直拖动
	if (hit.type === 'volume') {
		const info = roll.getTrackInfo(hit.layer);
		roll._volumeKnobDrag = {
			layer: hit.layer,
			startY: y,
			startVal: info.volume !== undefined ? info.volume : 100,
			lockAccum: 0,
		};
		roll._intents?.onVolumeChangeStart?.(hit.layer);
		roll._mouseDown = true;
		roll._dragStartX = x;
		roll._dragStartY = y;
		if (!isTouchLike()) lockKnobPointer(roll);
		roll.canvas.style.cursor = 'ns-resize';
		return true;
	}
	// 按下视觉反馈 (名称区域除外, 那里立刻弹输入框)
	if (hit.type !== 'name' && hit.type !== 'lyric-name' && hit.type !== 'audio-name') {
		roll._trackPanelPressed = { layer: hit.layer, type: hit.type };
		roll._fullRedrawNeeded = true;
		roll.render();
	}
	handleTrackPanelHit(roll, hit, e);
	return true;
}

/** 释放画布: 清掉悬停态与延音预览, 指针已经不在画布上了. */
function leaveCanvas(roll: Roll): void {
	clearTrackPanelTooltip(roll);
	let dirty = false;
	if (roll._hoverSustainCells) {
		roll._hoverSustainCells = null;
		dirty = true;
	}
	if (roll._trackPanelHover || roll._trackPanelPressed) {
		roll._trackPanelHover = null;
		roll._trackPanelPressed = null;
		dirty = true;
	}
	if (dirty) {
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
}

// ============ 公开导出 ============
export { ROLL_OVERLAY_IDS, setAssistEngineConfig } from './interaction-notes';
export { showRollContextMenu } from './interaction-pointer';
export type { MarqueeRect, TrackPanelHit } from './interaction-notes';
