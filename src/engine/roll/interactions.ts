/**
 * Mouse interaction for the roll: press, drag, marquee, erase and the left chrome.
 *
 * The legacy editor decided every pointer gesture in four methods on the roll and kept the outcome
 * in transient fields on the same object; this module installs the listeners those methods were
 * bound to and runs the same state machine on the same fields. A press is decided once, a drag only
 * moves preview state, and a release commits.
 *
 * The roll owns the document, so an edit the canvas cannot make by itself — add, move, delete,
 * select, seek — is reported through `RollIntents` instead of being invented here. What this layer
 * still writes is the visual half the legacy also wrote: the note cells actually painted, the
 * selection overlay and the camera.
 *
 * Menus are drawn into the HTML overlays the shell owns — `#context-menu` for every menu whose
 * contents the application decides, `#track-more-menu` for the touch-width track menu — and the
 * legacy names stay attached to the roll (`_hitTestTrackPanel`, `_commitTrackVolume`, `_eraseAt`,
 * `_placeBrushNote`, `_snapDragPositions`, …) so the wheel, touch and note lanes reach the same
 * entry points instead of growing their own copies.
 */

import type { Roll, RollNote, TrackInfo } from './roll';

// ============ 意图 ============
/** 一次音符移动: 目标格而不是增量, 因为多个音符的增量相同时各自的目标仍可能被边界钳制. */
export type NoteMove = { id: string; tick: number; layer: number };

/** 一个待新建的音符 (延音组/画笔一次落多个格时使用). */
export type NewNote = {
	tick: number;
	layer: number;
	instrument: number;
	key: number;
	velocity: number;
	pan: number;
	pitch: number;
};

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

/** 本层使用的 HTML 覆盖层: 外壳没有提供时对应菜单不绘制. */
export const ROLL_OVERLAY_IDS = {
	contextMenu: 'context-menu',
	trackMoreMenu: 'track-more-menu',
} as const;

// ============ 瞬时状态形状 ============
/** 选择框: 网格坐标 (tick/layer), 滚动时锚定在格子上而不随视口漂移. */
export type MarqueeRect = { tick1: number; layer1: number; tick2: number; layer2: number };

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

type VolumeKnobDrag = {
	layer: number;
	startY: number;
	startVal: number;
	lockAccum: number;
	lastVal?: number;
};

/** 音轨拖拽排序的轨道类型: NBS 轨道在轨道行内排序, 歌词/音频按 after 插入. */
type TrackDragKind = 'track' | 'lyric' | 'audio';

type TrackPanelHitType =
	| 'delete'
	| 'selectall'
	| 'mute'
	| 'volume'
	| 'drag'
	| 'more'
	| 'name'
	| 'lyric-delete'
	| 'lyric-drag'
	| 'lyric-name'
	| 'audio-delete'
	| 'audio-drag'
	| 'audio-name'
	| 'addentry';

/** 音轨信息栏命中: `layer` 对歌词/音频行用 legacy 的负偏移编码. */
export type TrackPanelHit = { layer: number; type: TrackPanelHitType; lane?: number };

type PanelHover = { layer: number; type: TrackPanelHitType };

type TrackButtonLayout = {
	btnSize: number;
	isDesktop: boolean;
	nameStart: number;
	nameEnd: number;
	volStart: number;
	volEnd: number;
	muteX: number;
	muteW: number;
	selX: number;
	selW: number;
	deleteX: number;
	deleteW: number;
	dragX: number;
	dragW: number;
	moreX: number;
	moreW: number;
	crowded: boolean;
};

type LaneButtonLayout = {
	btnSize: number;
	dragX: number;
	dragW: number;
	deleteX: number;
	deleteW: number;
	nameStart: number;
	nameEnd: number;
};

/** 创作辅助配置里本层读取的字段 (与 legacy 的 assistConfig 同名同义). */
type AssistConfig = {
	brush?: {
		mode?: string;
		normal?: { velocity?: number };
		sustain?: {
			length?: number;
			gap?: number;
			overlap?: string;
			fade?: boolean;
			minVel?: number;
			ease?: string;
			volumeMode?: string;
			preview?: boolean;
		};
	};
	eraser?: {
		mode?: string;
		area?: { radius?: number; shape?: string };
		chain?: { limit?: number; sim?: { instrument?: boolean; key?: boolean; velocity?: boolean } };
	};
};

/** 应用层注入的创作辅助配置: 实例未单独设置时, 本层读取这份共享配置. */
let sharedAssistConfig: AssistConfig | null = null;
/** 已挂事件的卷帘: 配置变化时清掉旧的延音悬停预览并重绘. */
const assistRolls = new Set<Roll>();

/**
 * 注入创作辅助配置 (由 app/store/assist.ts 调用).
 *
 * 引擎不读 localStorage, 也不认识信号; 应用层把配置交进来, 放置/清除手势在每次执行时读取.
 */
export function setAssistEngineConfig(config: unknown): void {
	sharedAssistConfig = config && typeof config === 'object' ? config as AssistConfig : null;
	// 长度/预览开关变化后旧预览可能已经失真; 下一次移动前先清掉.
	for (const roll of assistRolls) {
		roll._hoverSustainCells = null;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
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
		_timelineDragFloatTick: number | null;
		_playheadDragFloatTick: number | null;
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

// ============ 常量 ============
/** 边缘自动滚动的触发范围与速度 (px/帧). */
const EDGE_SCROLL_PX = 80;
const EDGE_SCROLL_MAX = 24;
const EDGE_SCROLL_MIN = 1;
/** 播放头红线的抓取半径 (px). */
const PLAYHEAD_GRAB_PX = 6;
/** 音量旋钮的拖动灵敏度: 0.4%/px, 与片段模式侧栏一致. */
const VOLUME_PER_PX = 0.4;
/** 指针锁定期间隐藏光标的 body class. */
const KNOB_LOCK_CLASS = 'knob-pointer-locked';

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
	assistRolls.add(roll);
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
	roll._timelineDragFloatTick = null;
	roll._playheadDragFloatTick = null;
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

	// 时间轴标尺: 拖动时播放头像素级跟随鼠标
	if (zone === 'ruler' && x >= pw) {
		roll._isTimelineDrag = true;
		roll._mouseDown = true;
		roll._timelineDragStartX = x;
		roll._timelineDragMoved = false;
		roll._timelineDragFloatTick = null;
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
	const tick = roll._smoothedPlayheadTick != null ? roll._smoothedPlayheadTick : roll.playheadTick;
	if (tick == null) return false;
	if (Math.abs(x - roll._tickToScreen(tick)) > PLAYHEAD_GRAB_PX) return false;
	roll._isDraggingPlayhead = true;
	roll._mouseDown = true;
	roll._dragStartX = x;
	roll._dragStartY = y;
	// 按下即用浮点位置: 播放头像素级跟随鼠标
	const floatTick = Math.max(0, roll._screenToTickFloat(x));
	roll._playheadDragFloatTick = floatTick;
	setPlayheadFloat(roll, floatTick);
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

// ============ 鼠标移动 ============
/**
 * The move pass: cursor and hover feedback first, then at most one active gesture.
 *
 * The gesture order matches the press order, because a pressed branch owns the pointer until it is
 * released — that is what stops a marquee from also dragging a note or a knob from also painting.
 */
function mouseMove(roll: Roll, e: MouseEvent): void {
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
	if (roll._isTimelineDrag) {
		if (!roll._timelineDragMoved) {
			// 未超过阈值不改播放头, 交给松手时的"点击跳转"
			if (Math.abs(x - roll._timelineDragStartX) <= roll._dragThreshold) return;
			roll._timelineDragMoved = true;
		}
		const tick = Math.max(0, roll._screenToTickFloat(x));
		roll._timelineDragFloatTick = tick;
		setPlayheadFloat(roll, tick);
		return;
	}
	if (roll._isDraggingPlayhead) {
		const tick = Math.max(0, roll._screenToTickFloat(x));
		roll._playheadDragFloatTick = tick;
		setPlayheadFloat(roll, tick);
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
function mouseUp(roll: Roll, e: MouseEvent): void {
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
	// 播放头拖拽结束: 吸附到最近整数 tick
	if (roll._isDraggingPlayhead) {
		roll._isDraggingPlayhead = false;
		const floatTick = roll._playheadDragFloatTick != null ? roll._playheadDragFloatTick : roll.currentTick;
		roll._playheadDragFloatTick = null;
		seekToTick(roll, Math.max(0, Math.round(floatTick)));
		return;
	}
	// 时间轴标尺: 轻点 = 跳转, 拖动 = 吸附到最近 tick
	if (roll._isTimelineDrag) {
		roll._isTimelineDrag = false;
		if (!roll._timelineDragMoved) {
			const tick = roll._screenToTickNearest(roll._timelineDragStartX);
			if (tick >= 0) seekToTick(roll, tick);
		} else {
			const floatTick = roll._timelineDragFloatTick != null
				? roll._timelineDragFloatTick
				: roll._screenToTickFloat(roll._timelineDragStartX);
			seekToTick(roll, Math.max(0, Math.round(floatTick)));
		}
		roll._timelineDragFloatTick = null;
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
function contextMenu(roll: Roll, e: MouseEvent): void {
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

// ============ 音轨信息栏 ============
/** 桌面端按钮布局: 从右到左 拖动柄/删除/全选/静音, 音量区紧贴静音左侧, 名称区吃掉剩余宽度. */
function trackButtonLayout(roll: Roll, cellH: number): TrackButtonLayout {
	const pw = roll._currentPanelWidth;
	// 触控端按钮放大到 >=16px, 手指才点得中 (桌面保持紧凑)
	const btnSize = roll._isDesktop
		? Math.min(14, cellH * 0.55)
		: Math.max(16, Math.min(22, cellH * 0.66));

	if (roll._isDesktop && pw >= 220) {
		const rightMargin = 4;
		const btnGap = 1;
		const btnW = 16;
		const btnH = Math.min(20, cellH * 0.7);
		const dragW = 14;
		const volAreaW = 48;

		let x = pw - rightMargin;
		const dragX = x - dragW;
		x -= dragW + btnGap;
		const deleteX = x - btnW;
		x -= btnW + btnGap;
		const selectX = x - btnW;
		x -= btnW + btnGap;
		const muteX = x - btnW;
		const volEnd = muteX - 2;
		// 名称区至少留 44px, 窄面板下也不让音量区把名称挤没
		const volStart = Math.max(8 + 44, volEnd - volAreaW);
		return {
			btnSize: btnH,
			isDesktop: true,
			nameStart: 8,
			nameEnd: volStart - 4,
			volStart: volStart,
			volEnd: volEnd,
			muteX: muteX,
			muteW: btnW,
			selX: selectX,
			selW: btnW,
			deleteX: deleteX,
			deleteW: btnW,
			dragX: dragX,
			dragW: dragW,
			moreX: -1,
			moreW: 0,
			crowded: false,
		};
	}

	const gap = 3;
	let x = pw - 2;
	const moreX = x - btnSize;
	x -= btnSize + gap;
	let dragX = x - btnSize;
	x -= btnSize + gap;
	let selX = x - btnSize;
	x -= btnSize + gap;
	let nameEnd = x;
	const nameStart = 6;
	let crowded = nameEnd - nameStart < 30;
	let selW = btnSize;
	// 仍然拥挤时隐藏全选按钮, 保留更多与拖动手柄
	if (crowded) {
		x = pw - 2;
		x -= btnSize + gap;
		dragX = x - btnSize;
		x -= btnSize + gap;
		selX = -1;
		selW = 0;
		nameEnd = x;
		crowded = true;
	}
	return {
		btnSize: btnSize,
		isDesktop: false,
		nameStart: nameStart,
		nameEnd: nameEnd,
		volStart: 0,
		volEnd: 0,
		muteX: -1,
		muteW: 0,
		selX: selX,
		selW: selW,
		deleteX: -1,
		deleteW: 0,
		dragX: dragX,
		dragW: btnSize,
		moreX: moreX,
		moreW: btnSize,
		crowded: crowded,
	};
}

/** 歌词/音频行的按钮布局: 只有删除 + 拖动柄, 尺寸与 NBS 行一致. */
function laneButtonLayout(roll: Roll, cellH: number): LaneButtonLayout {
	const pw = roll._currentPanelWidth;
	const btnH = roll._isDesktop ? Math.min(20, cellH * 0.7) : Math.min(14, cellH * 0.55);
	const btnW = 16;
	const dragW = roll._isDesktop ? 14 : Math.min(14, cellH * 0.55);
	const rightMargin = roll._isDesktop ? 4 : 2;
	const gap = roll._isDesktop ? 1 : 3;
	let x = pw - rightMargin;
	const dragX = x - dragW;
	x -= dragW + gap;
	const deleteX = x - btnW;
	x -= btnW + gap;
	return {
		btnSize: btnH,
		dragX: dragX,
		dragW: dragW,
		deleteX: deleteX,
		deleteW: btnW,
		nameStart: 6,
		nameEnd: Math.max(42, x - 2),
	};
}

/**
 * Which panel control is under the pointer, or null.
 *
 * Only rows the panel actually paints can be hit: each row's own screen band is tested first, so a
 * click in the empty space below the last track never lands on the last track's buttons.
 */
function hitTestTrackPanel(roll: Roll, x: number, y: number): TrackPanelHit | null {
	if (roll.segmentsEditMode) return null;
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	if (pw <= 0) return null;
	const cellH = cfg.cellH * roll._zoomY();
	const layerStart = Math.floor(roll.scrollY / cellH);
	const layerEnd = Math.ceil((roll.scrollY + roll.displayHeight - cfg.timelineHeight) / cellH);
	const layout = trackButtonLayout(roll, cellH);
	const btnSize = layout.btnSize;

	for (let layer = Math.max(0, layerStart); layer <= Math.min(roll.trackCount - 1, layerEnd); layer++) {
		const noteY = roll._rowY(roll._trackRowOrEdge(layer));
		if (!(y >= noteY && y < noteY + cellH)) continue;
		const btnCenterY = noteY + cellH / 2;
		const inButtons = y >= btnCenterY - btnSize / 2 && y <= btnCenterY + btnSize / 2;
		if (inButtons && layout.isDesktop) {
			if (x >= layout.deleteX && x <= layout.deleteX + layout.deleteW) return { layer, type: 'delete' };
			if (x >= layout.selX && x <= layout.selX + layout.selW) return { layer, type: 'selectall' };
			if (x >= layout.muteX && x <= layout.muteX + layout.muteW) return { layer, type: 'mute' };
			if (x >= layout.volStart && x <= layout.volEnd) return { layer, type: 'volume' };
			if (x >= layout.dragX && x <= layout.dragX + layout.dragW) return { layer, type: 'drag' };
		} else if (inButtons) {
			if (x >= layout.moreX && x <= layout.moreX + layout.moreW) return { layer, type: 'more' };
			if (x >= layout.dragX && x <= layout.dragX + layout.dragW) return { layer, type: 'drag' };
			if (layout.selX >= 0 && x >= layout.selX && x <= layout.selX + layout.selW) {
				return { layer, type: 'selectall' };
			}
		}
		if (x >= layout.nameStart && x <= layout.nameEnd) return { layer, type: 'name' };
		return null;
	}

	const lyricRows = hitTestLaneRows(roll, x, y, 'lyric');
	if (lyricRows !== undefined) return lyricRows;
	const audioRows = hitTestLaneRows(roll, x, y, 'audio');
	if (audioRows !== undefined) return audioRows;

	// 「添加」按钮 (由音轨栏绘制发布命中区; 未绘制时等于不存在)
	const rect = roll._addEntryBtnRect;
	if (rect && x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
		return { layer: -3, type: 'addentry' };
	}
	return null;
}

/** 歌词/音频行的命中; 返回 undefined 表示指针不在这一类的行上. */
function hitTestLaneRows(
	roll: Roll,
	x: number,
	y: number,
	kind: 'lyric' | 'audio',
): TrackPanelHit | null | undefined {
	const count = kind === 'lyric' ? roll._lyricLaneCount() : roll._audioLaneCount();
	if (count <= 0) return undefined;
	const cellH = roll._cfg.cellH * roll._zoomY();
	const layout = laneButtonLayout(roll, cellH);
	for (let lane = 0; lane < count; lane++) {
		const row = kind === 'lyric' ? roll._lyricRow(lane) : roll._rowIndexOfAudio(lane);
		const rowY = roll._rowScreenY(row);
		if (y < rowY || y >= rowY + cellH) continue;
		const mid = rowY + cellH / 2;
		const inButtons = y >= mid - layout.btnSize / 2 && y <= mid + layout.btnSize / 2;
		const layer = -(kind === 'lyric' ? 100 + lane : 200 + lane);
		if (inButtons) {
			if (x >= layout.deleteX && x <= layout.deleteX + layout.deleteW) {
				return { layer, lane, type: kind === 'lyric' ? 'lyric-delete' : 'audio-delete' };
			}
			if (x >= layout.dragX && x <= layout.dragX + layout.dragW) {
				return { layer, lane, type: kind === 'lyric' ? 'lyric-drag' : 'audio-drag' };
			}
		}
		if (x >= layout.nameStart && x <= layout.nameEnd) {
			return { layer, lane, type: kind === 'lyric' ? 'lyric-name' : 'audio-name' };
		}
		return null;
	}
	return undefined;
}

/** 音轨信息栏上的点击落到具体按钮: 菜单、重命名、静音、全选、删除、添加轨道. */
function handleTrackPanelHit(
	roll: Roll,
	hit: TrackPanelHit,
	e: { clientX: number; clientY: number },
): void {
	const intents = roll._intents;
	if (hit.type === 'addentry') {
		// 「添加」下拉: 菜单在按下瞬间打开, 菜单上的 mouseup 无法复位按下态, 这里主动清掉
		roll._addEntryReleaseAt = performance.now();
		intents?.onAddTrackMenu?.(e.clientX, e.clientY);
		window.setTimeout(() => {
			if (roll._trackPanelPressed?.type !== 'addentry') return;
			roll._trackPanelPressed = null;
			roll._addEntryReleaseAt = performance.now();
			roll._fullRedrawNeeded = true;
			roll.requestRender();
		}, 0);
		return;
	}
	if (hit.type === 'lyric-delete' && hit.lane !== undefined) {
		intents?.onDeleteLyricLane?.(hit.lane);
		return;
	}
	if (hit.type === 'audio-delete' && hit.lane !== undefined) {
		intents?.onDeleteAudioLane?.(hit.lane);
		return;
	}
	if (hit.type === 'name' || hit.type === 'lyric-name' || hit.type === 'audio-name') {
		openNameEditor(roll, hit);
		return;
	}
	if (hit.type === 'drag' || hit.type === 'lyric-drag' || hit.type === 'audio-drag') return;
	if (hit.type === 'selectall') {
		// 全选按钮: 追加到当前选择, 而不是替换
		selectNotesInLayer(roll, hit.layer, true);
		intents?.onSelectAllInLayer?.(hit.layer);
		return;
	}
	if (hit.type === 'more') {
		showTrackMoreMenu(roll, hit.layer, e.clientX, e.clientY);
		return;
	}
	if (hit.type === 'delete') {
		intents?.onDeleteTrack?.(hit.layer);
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}
	// 静音开关 (左键静音, 右键独奏在 contextmenu 里)
	const info = roll.getTrackInfo(hit.layer);
	const updated: TrackInfo = {
		name: info.name,
		muted: hit.type === 'mute' ? !info.muted : info.muted,
		solo: info.solo,
		volume: info.volume,
	};
	roll.setTrackInfo(hit.layer, updated);
	intents?.onTrackChanged?.(hit.layer, updated);
	roll._fullRedrawNeeded = true;
	roll.render();
}

/** 右键静音开关 = 独奏: 应用层有回调就交给它, 否则按独奏规则切换其他轨道. */
function toggleTrackSolo(roll: Roll, layer: number): void {
	if (roll._intents?.onToggleSolo) {
		roll._intents.onToggleSolo(layer);
		return;
	}
	let targetOn = false;
	let onCount = 0;
	for (let n = 0; n < roll.trackCount; n++) {
		const info = roll.getTrackInfo(n);
		if (!info.muted) onCount++;
		if (n === layer) targetOn = !info.muted;
	}
	// 目标轨道还在响 = 本次要隔离它; 否则恢复全部
	const isolate = !targetOn || onCount >= 2;
	for (let i = 0; i < roll.trackCount; i++) {
		const info = roll.getTrackInfo(i);
		const muted = isolate ? i !== layer : false;
		roll.setTrackInfo(i, { name: info.name, muted: muted, solo: false, volume: info.volume });
		roll._intents?.onTrackChanged?.(i, roll.getTrackInfo(i));
	}
	roll._fullRedrawNeeded = true;
	roll.render();
}

/**
 * The "more" menu (M / S / volume knob / delete) on a touch-width panel.
 *
 * The overlay belongs to the shell: without `#track-more-menu` in the document nothing is drawn,
 * which is the same contract the note context menu has with `#context-menu`.
 */
function showTrackMoreMenu(roll: Roll, layer: number, clientX: number, clientY: number): void {
	const menu = document.getElementById(ROLL_OVERLAY_IDS.trackMoreMenu);
	if (!menu) return;
	menu.textContent = '';
	const info = roll.getTrackInfo(layer);

	const addItem = (label: string, onClick: () => void, danger?: boolean): void => {
		const item = document.createElement('div');
		item.style.cssText = 'padding:8px 12px;border-radius:4px;cursor:pointer;white-space:nowrap;'
			+ (danger ? 'color:#ff6b6b;' : '');
		item.textContent = label;
		item.addEventListener('mouseenter', () => { item.style.background = 'rgba(255,255,255,0.08)'; });
		item.addEventListener('mouseleave', () => { item.style.background = 'transparent'; });
		item.addEventListener('click', (event) => {
			event.stopPropagation();
			onClick();
			closeOverlay(menu);
		});
		menu.appendChild(item);
	};

	addItem(translate(info.muted ? '取消静音' : '静音') + ' (M)', () => {
		const next = roll.getTrackInfo(layer);
		const updated: TrackInfo = { name: next.name, muted: !next.muted, solo: next.solo, volume: next.volume };
		roll.setTrackInfo(layer, updated);
		roll._intents?.onTrackChanged?.(layer, updated);
		roll._fullRedrawNeeded = true;
		roll.render();
	});
	addItem(translate(info.solo ? '取消独奏' : '独奏') + ' (S)', () => {
		const next = roll.getTrackInfo(layer);
		const updated: TrackInfo = { name: next.name, muted: next.muted, solo: !next.solo, volume: next.volume };
		roll.setTrackInfo(layer, updated);
		roll._intents?.onTrackChanged?.(layer, updated);
		roll._fullRedrawNeeded = true;
		roll.render();
	});
	menu.appendChild(buildVolumeKnobRow(roll, layer));
	addItem(translate('删除音轨'), () => {
		roll._intents?.onDeleteTrack?.(layer);
		roll._fullRedrawNeeded = true;
		roll.render();
	}, true);

	menu.style.display = 'block';
	positionFlyout(menu, clientX, clientY);
	closeOverlayOnOutsidePress(menu);
}

/** 菜单里的音量旋钮行: 拖动只改本地显示, 松手提交; 双击复位 100%. */
function buildVolumeKnobRow(roll: Roll, layer: number): HTMLElement {
	const info = roll.getTrackInfo(layer);
	const initial = info.volume !== undefined ? info.volume : 100;
	const row = document.createElement('div');
	row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 12px;';
	row.innerHTML = '<span style="flex:1;">' + escapeHTML(translate('音量')) + '</span>'
		+ '<div class="seg-lane-knob" style="width:24px;height:24px;--seg-v:' + initial + ';">'
		+ '<div class="seg-lane-knob-dial" style="transform:rotate(' + (initial * 2.7 - 135) + 'deg)"></div></div>'
		+ '<span class="seg-lane-knob-val" style="min-width:26px;text-align:right;">' + initial + '</span>';

	const knob = row.querySelector<HTMLElement>('.seg-lane-knob');
	const dial = row.querySelector<HTMLElement>('.seg-lane-knob-dial');
	const value = row.querySelector<HTMLElement>('.seg-lane-knob-val');
	if (!knob || !dial || !value) return row;

	let current = initial;
	let drag: { y: number; value: number } | null = null;
	const apply = (next: number): void => {
		current = Math.max(0, Math.min(100, Math.round(next)));
		knob.style.setProperty('--seg-v', String(current));
		knob.classList.toggle('zero', current <= 0);
		dial.style.transform = 'rotate(' + (current * 2.7 - 135) + 'deg)';
		value.textContent = String(current);
	};
	knob.addEventListener('pointerdown', (event) => {
		event.preventDefault();
		event.stopPropagation();
		drag = { y: event.clientY, value: current };
		roll._intents?.onVolumeChangeStart?.(layer);
		try {
			knob.setPointerCapture(event.pointerId);
		} catch {
			// 不支持捕获时仍靠 pointermove 继续
		}
	});
	knob.addEventListener('pointermove', (event) => {
		if (!drag) return;
		event.preventDefault();
		apply(drag.value + (drag.y - event.clientY) * VOLUME_PER_PX);
		previewTrackVolume(roll, layer, current);
	});
	const endDrag = (): void => {
		if (!drag) return;
		drag = null;
		commitTrackVolume(roll, layer, current);
	};
	knob.addEventListener('pointerup', endDrag);
	knob.addEventListener('pointercancel', endDrag);
	knob.addEventListener('dblclick', () => {
		apply(100);
		commitTrackVolume(roll, layer, 100);
	});
	return row;
}

/** 音量旋钮拖动只更新本地显示 (每帧写回存储会重建轨道), 松手才提交. */
function previewTrackVolume(roll: Roll, layer: number, value: number): number {
	const clamped = Math.max(0, Math.min(100, Math.round(value)));
	const info = roll.getTrackInfo(layer);
	if (info.volume === clamped) return clamped;
	roll.setTrackInfo(layer, { name: info.name, muted: info.muted, solo: info.solo, volume: clamped });
	roll._fullRedrawNeeded = true;
	roll.render();
	return clamped;
}

/** 提交最终音量 (持久化交给应用层). */
function commitTrackVolume(roll: Roll, layer: number, value: number): void {
	const clamped = Math.max(0, Math.min(100, Math.round(value)));
	previewTrackVolume(roll, layer, clamped);
	roll._intents?.onSetTrackVolume?.(layer, clamped);
}

/** 双击音量旋钮复位 100%; 返回是否命中旋钮. */
function tryVolumeKnobDoubleClick(roll: Roll, e: MouseEvent): boolean {
	if (roll.segmentsEditMode) return false;
	const { x, y } = pointOf(roll, e);
	if (x >= roll._currentPanelWidth || y < roll._cfg.timelineHeight) return false;
	const hit = hitTestTrackPanel(roll, x, y);
	if (!hit || hit.type !== 'volume') return false;
	roll._intents?.onVolumeChangeStart?.(hit.layer);
	commitTrackVolume(roll, hit.layer, 100);
	return true;
}

/**
 * The inline name editor: an input positioned over the row it renames.
 *
 * The input is created here rather than in the overlay set because it is not a menu — it is a
 * transient field anchored to a canvas row, and it removes itself on commit either way.
 */
function openNameEditor(roll: Roll, hit: TrackPanelHit): void {
	roll._trackNameInput?.remove();
	roll._trackNameInput = null;

	const cellH = roll._cfg.cellH * roll._zoomY();
	let label: string;
	let left: number;
	let top: number;
	let rename: ((name: string) => void) | undefined;
	if (hit.type === 'name') {
		const layout = trackButtonLayout(roll, cellH);
		left = layout.nameStart;
		top = roll._layerBaseY(hit.layer);
		label = roll.getTrackInfo(hit.layer).name || 'Layer ' + (hit.layer + 1);
		rename = (name) => roll._intents?.onTrackRename?.(hit.layer, name);
	} else if (hit.lane !== undefined) {
		const layout = laneButtonLayout(roll, cellH);
		left = layout.nameStart;
		const lane = hit.lane;
		const isLyric = hit.type === 'lyric-name';
		top = isLyric ? roll._rowScreenY(roll._lyricRow(lane)) : roll._rowScreenY(roll._rowIndexOfAudio(lane));
		label = (isLyric ? roll.lyricLanes[lane]?.name : roll.audioLanes[lane]?.name) ?? '';
		rename = isLyric
			? (name) => roll._intents?.onRenameLyricLane?.(lane, name)
			: (name) => roll._intents?.onRenameAudioLane?.(lane, name);
	} else {
		return;
	}

	const input = document.createElement('input');
	input.type = 'text';
	input.value = label;
	// 触屏 16px: 避免 iOS 聚焦输入框时自动放大页面
	const fontSize = !roll._isDesktop || isTouchLike() ? 16 : 11;
	input.style.cssText = 'position:fixed;z-index:10000;background:#1a1a2e;color:#d0d0d0;border:1px solid #4ecdc4;'
		+ 'border-radius:3px;padding:2px 4px;font-family:inherit;box-sizing:border-box;outline:none;'
		+ '-webkit-user-select:text;user-select:text;font-size:' + fontSize + 'px;';
	const rect = roll.canvas.getBoundingClientRect();
	input.style.left = rect.left + left + 'px';
	input.style.top = rect.top + top + 'px';
	input.style.width = outputWidth(roll, hit, cellH) + 'px';
	document.body.appendChild(input);
	roll._trackNameInput = input;
	// 输入框内的按下不能冒泡回画布: 否则会再走一次面板命中并把刚聚焦的输入框 blur 掉
	const stop = (event: Event): void => { event.stopPropagation(); };
	input.addEventListener('mousedown', stop);
	input.addEventListener('touchstart', stop, { passive: true });
	requestAnimationFrame(() => {
		if (roll._trackNameInput !== input) return;
		input.focus();
		input.select();
	});

	const initial = label;
	let committed = false;
	const commit = (): void => {
		if (committed) return;
		committed = true;
		const next = input.value.trim();
		if (next && next !== initial) rename?.(next);
		input.remove();
		if (roll._trackNameInput === input) roll._trackNameInput = null;
	};
	input.addEventListener('blur', commit);
	input.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			input.blur();
		}
		if (event.key === 'Escape') {
			input.value = initial;
			input.blur();
		}
	});
}

/** 名称输入框宽度: 与面板里名称区同宽, 至少 60px. */
function outputWidth(roll: Roll, hit: TrackPanelHit, cellH: number): number {
	const layout = hit.type === 'name' ? trackButtonLayout(roll, cellH) : laneButtonLayout(roll, cellH);
	return Math.max(60, layout.nameEnd - layout.nameStart);
}

// ============ 轨道拖拽排序 ============
/** 拖动手柄命中 → 行号 + 轨道类型 (NBS/歌词/音频共用同一状态机). */
function dragRowOfHit(roll: Roll, hit: TrackPanelHit): number {
	let row = -1;
	if (hit.type === 'lyric-drag' && hit.lane !== undefined) {
		roll._trackDragKind = 'lyric';
		row = roll._rowIndexOfLyric(hit.lane);
	} else if (hit.type === 'audio-drag' && hit.lane !== undefined) {
		roll._trackDragKind = 'audio';
		row = roll._rowIndexOfAudio(hit.lane);
	} else {
		roll._trackDragKind = 'track';
		row = roll._rowIndexOfTrack(hit.layer);
	}
	return row >= 0 ? row : 0;
}

/**
 * 拖动中: 更新落点行并让其余行让位.
 *
 * 被拖轨道跟手不缓动, 其余行按"让出一个格位"的位移缓动; 歌词/音频是插入式移动, 经过的每一行
 * 都要让位, NBS 轨道只在轨道行之间排序.
 */
function updateTrackDrag(roll: Roll, screenY: number): void {
	if (!roll._isDraggingTrack || roll._draggedTrackLayer < 0) return;
	const cellH = roll._cfg.cellH * roll._zoomY();
	const dragged = roll._draggedTrackLayer;
	const shiftAllTypes = roll._trackDragKind === 'lyric' || roll._trackDragKind === 'audio';
	const layout = roll._rowLayout();
	const lastRow = roll._rowCount() - 1;
	let rangeTo = lastRow;
	if (!shiftAllTypes) {
		rangeTo = roll.trackCount > 0 ? roll._rowIndexOfTrack(roll.trackCount - 1) : -1;
	}
	if (rangeTo < 0) return;

	let target = Math.floor((screenY - roll._cfg.timelineHeight + roll.scrollY) / cellH);
	if (!Number.isFinite(target)) target = 0;
	target = Math.max(0, Math.min(rangeTo, target));
	// NBS 轨道排序时, 落在歌词/音频行的落点吸附到最近的轨道行
	if (!shiftAllTypes) {
		let up = target;
		let down = target;
		let found = -1;
		for (;;) {
			const ru = up >= 0 ? layout.rows[up] : null;
			if (ru && ru.type === 'track') {
				found = up;
				break;
			}
			const rd = down <= rangeTo ? layout.rows[down] : null;
			if (rd && rd.type === 'track') {
				found = down;
				break;
			}
			up--;
			down++;
			if (up < 0 && down > rangeTo) break;
		}
		if (found >= 0) target = found;
	}
	roll._dragTargetLayer = target;

	const off = roll._trackAnim.off;
	const anim = roll._trackAnim.target;
	off[dragged] = screenY - roll._trackDragGrabY;
	anim[dragged] = (target - dragged) * cellH;
	for (let row = 0; row <= rangeTo; row++) {
		if (row === dragged) continue;
		const item = layout.rows[row];
		if (!item) continue;
		if (!shiftAllTypes && item.type !== 'track') continue;
		if (off[row] === undefined) off[row] = 0;
		if (target > dragged && row > dragged && row <= target) anim[row] = -cellH;
		else if (target < dragged && row >= target && row < dragged) anim[row] = cellH;
		else anim[row] = 0;
	}
	startTrackAnim(roll);
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/** 松手: 让位行停在原处, 只把被拖轨道吸附到落点, 动画收敛后再提交重排. */
function settleTrackDrag(roll: Roll): void {
	const from = roll._draggedTrackLayer;
	const to = roll._dragTargetLayer;
	const cellH = roll._cfg.cellH * roll._zoomY();
	roll._isDraggingTrack = false;
	if (from >= 0 && to >= 0 && from !== to) {
		roll._trackAnimPendingReorder = { from: from, to: to, kind: roll._trackDragKind };
		roll._trackAnim.target[from] = (to - from) * cellH;
	} else {
		roll._trackAnimPendingReorder = null;
		if (from >= 0) roll._trackAnim.target[from] = 0;
	}
	roll._draggedTrackLayer = -1;
	roll._dragTargetLayer = -1;
	roll._fullRedrawNeeded = true;
	startTrackAnim(roll);
}

/** 轨道排序动画: 位移向目标缓动, 收敛后 (非拖动中) 提交一次重排. */
function startTrackAnim(roll: Roll): void {
	if (roll._trackAnim.raf) return;
	const step = (): void => {
		const off = roll._trackAnim.off;
		const target = roll._trackAnim.target;
		const dragging = roll._isDraggingTrack && roll._draggedTrackLayer >= 0;
		let done = true;
		for (const key of Object.keys(target)) {
			const row = Number(key);
			if (off[row] === undefined) off[row] = 0;
			// 被拖轨道由跟手逻辑直接控制, 不参与缓动
			if (dragging && row === roll._draggedTrackLayer) continue;
			off[row] += (target[row] - off[row]) * 0.28;
			if (Math.abs(target[row] - off[row]) < 0.5) off[row] = target[row];
			else done = false;
		}
		roll.requestRender();
		if (!done) {
			roll._trackAnim.raf = requestAnimationFrame(step);
			return;
		}
		roll._trackAnim.raf = null;
		// 拖动中收敛只说明让位到位, 松手后的收敛才提交
		if (!dragging) commitTrackReorderIfPending(roll);
	};
	roll._trackAnim.active = true;
	roll._trackAnim.raf = requestAnimationFrame(step);
}

/** 停止循环并清空位移 (取消拖拽时调用). */
function stopTrackAnim(roll: Roll): void {
	if (roll._trackAnim.raf) {
		cancelAnimationFrame(roll._trackAnim.raf);
		roll._trackAnim.raf = null;
	}
	roll._trackAnim.off = {};
	roll._trackAnim.target = {};
	roll._trackAnim.active = false;
	roll._trackAnimPendingReorder = null;
}

/** 动画收敛: 清空位移并按需提交一次重排. */
function commitTrackReorderIfPending(roll: Roll): void {
	if (roll._trackAnim.raf) {
		cancelAnimationFrame(roll._trackAnim.raf);
		roll._trackAnim.raf = null;
	}
	const pending = roll._trackAnimPendingReorder;
	roll._trackAnimPendingReorder = null;
	roll._trackAnim.off = {};
	roll._trackAnim.target = {};
	roll._trackAnim.active = false;
	if (pending) commitTrackReorder(roll, pending.from, pending.to, pending.kind);
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/** 行号落点 → 目标: NBS 轨道交 layer, 歌词/音频交插入位置 after. */
function commitTrackReorder(roll: Roll, from: number, to: number, kind: string): void {
	const layout = roll._rowLayout();
	const fromRow = layout.rows[from];
	const toRow = layout.rows[to];
	if (!fromRow || !toRow) return;
	if (kind === 'lyric') {
		if (fromRow.type === 'lyric') roll._intents?.onReorderLyricLane?.(fromRow.lane, countTracksBefore(layout.rows, to));
		return;
	}
	if (kind === 'audio') {
		if (fromRow.type === 'audio') roll._intents?.onReorderAudioLane?.(fromRow.lane, countTracksBefore(layout.rows, to));
		return;
	}
	if (fromRow.type !== 'track' || toRow.type !== 'track') return;
	if (roll._intents?.onReorderTrack) {
		roll._intents.onReorderTrack(fromRow.layer, toRow.layer);
		return;
	}
	// 没有拖拽排序回调时退化为逐格移动
	const dir = toRow.layer > fromRow.layer ? 1 : -1;
	const steps = Math.abs(toRow.layer - fromRow.layer);
	for (let step = 0; step < steps; step++) {
		roll._intents?.onMoveTrack?.(fromRow.layer + step * dir, dir);
	}
}

/** 目标行 (含) 之前有多少条 NBS 轨道 → 插入位置 after (-1 = 最上方). */
function countTracksBefore(rows: ReadonlyArray<{ type: string }>, limit: number): number {
	let count = -1;
	for (let row = 0; row <= Math.min(limit, rows.length - 1); row++) {
		if (rows[row]?.type === 'track') count++;
	}
	return count;
}

// ============ 音符查询与选择 ============
/**
 * 音符数组与选区归 `notes.ts` 所有.
 *
 * 该文件挂上来时本层通过它读写 (一处拥有, 一处修改); 未挂载时退回同语义的本地实现, 所以单独
 * 编译/单独挂载本层仍然可用.
 */
interface NoteHost {
	_getNoteAt?(x: number, y: number): RollNote | null;
	_findNoteById?(id: string): number;
	addNote?(draft: NewNote): RollNote;
	removeNotesByIds?(ids: readonly string[]): void;
	_selectNote?(note: RollNote | null | undefined, additive: boolean): void;
	_toggleSelection?(note: RollNote): void;
	_clearSelection?(): void;
	selectNotesInLayer?(layer: number, additive: boolean): void;
	getSelectedKey?(): number | undefined;
}

function noteHost(roll: Roll): NoteHost {
	return roll as unknown as NoteHost;
}

/** 指针下的音符 (后画的在上, 因此从后往前找); 命中区是音符实际绘制的格子. */
function noteAt(roll: Roll, x: number, y: number): RollNote | null {
	const host = noteHost(roll);
	if (host._getNoteAt) return host._getNoteAt(x, y);
	const cellW = roll._cfg.cellW * roll._zoomX();
	const cellH = roll._cfg.cellH * roll._zoomY();
	for (let i = roll.notes.length - 1; i >= 0; i--) {
		const note = roll.notes[i];
		const nx = roll._tickToScreen(note.tick);
		const ny = roll._layerBaseY(note.layer);
		if (x >= nx && x < nx + cellW && y >= ny && y < ny + cellH) return note;
	}
	return null;
}

/** 音符在数组中的下标 (-1 表示已不存在). */
function indexOfNote(roll: Roll, id: string): number {
	const host = noteHost(roll);
	if (host._findNoteById) return host._findNoteById(id);
	for (let i = 0; i < roll.notes.length; i++) {
		if (roll.notes[i].id === id) return i;
	}
	return -1;
}

function selectionCount(roll: Roll): number {
	return Object.keys(roll.selectedNotes).length;
}

function selectedIds(roll: Roll): string[] {
	return Object.keys(roll.selectedNotes);
}

function selectedNotesOf(roll: Roll): RollNote[] {
	const result: RollNote[] = [];
	for (const note of roll.notes) {
		if (note.id && roll.selectedNotes[note.id]) result.push(note);
	}
	return result;
}

/** 替换选择 (additive=false) 或加选一个音符. */
function selectNote(roll: Roll, note: RollNote, additive: boolean): void {
	const host = noteHost(roll);
	if (host._selectNote) {
		host._selectNote(note, additive);
	} else {
		if (!additive) roll.selectedNotes = {};
		if (note.id) roll.selectedNotes[note.id] = true;
	}
	notifySelection(roll, additive);
}

/** 反选一个音符. */
function toggleSelection(roll: Roll, note: RollNote): void {
	const host = noteHost(roll);
	if (host._toggleSelection) {
		host._toggleSelection(note);
	} else {
		if (!note.id) return;
		if (roll.selectedNotes[note.id]) delete roll.selectedNotes[note.id];
		else roll.selectedNotes[note.id] = true;
	}
	notifySelection(roll, true);
}

function clearSelection(roll: Roll): void {
	const host = noteHost(roll);
	if (host._clearSelection) host._clearSelection();
	else roll.selectedNotes = {};
	notifySelection(roll, false);
}

/** 选中某一层的全部音符 (面板全选按钮). */
function selectNotesInLayer(roll: Roll, layer: number, additive: boolean): void {
	const host = noteHost(roll);
	if (host.selectNotesInLayer) {
		host.selectNotesInLayer(layer, additive);
	} else {
		if (!additive) roll.selectedNotes = {};
		for (const note of roll.notes) {
			if (note.layer === layer && note.id) roll.selectedNotes[note.id] = true;
		}
		roll._fullRedrawNeeded = true;
		roll.render();
	}
	notifySelection(roll, additive);
}

/** 选区变化: 通知应用层, 并把选中 id 作为意图上报. */
function notifySelection(roll: Roll, additive: boolean): void {
	const notes = selectedNotesOf(roll);
	roll._intents?.onSelectionChanged?.(notes);
	roll._intents?.onSelect?.(selectedIds(roll), additive);
}

/** 框选: 由固定的网格锚点与当前光标位置生成矩形, 滚动后选区不会漂移. */
function selectionRectTo(roll: Roll, x2: number, y2: number): MarqueeRect {
	return {
		tick1: roll._selectStartTick,
		layer1: roll._selectStartLayer,
		tick2: clampSelTick(roll._screenToTick(x2)),
		layer2: clampSelLayer(roll, roll._screenToLayer(y2), y2),
	};
}

function makeSelectionRect(roll: Roll, x1: number, y1: number, x2: number, y2: number): MarqueeRect {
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
function marqueeOf(roll: Roll): MarqueeRect | null {
	const rect = roll._selectionRect as unknown as Partial<MarqueeRect> | null;
	if (!rect) return null;
	if (!Number.isFinite(rect.tick1) || !Number.isFinite(rect.layer1)
		|| !Number.isFinite(rect.tick2) || !Number.isFinite(rect.layer2)) return null;
	return rect as MarqueeRect;
}

function setMarquee(roll: Roll, rect: MarqueeRect | null): void {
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
function selectByRect(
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
function snapDragPositions(roll: Roll): void {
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
function beginDragPreview(roll: Roll, x: number, y: number, anchorId: string | null): void {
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
function updateDragPreview(roll: Roll, x: number, y: number): void {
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
function moveSelectedNotes(roll: Roll, tickDelta: number, layerDelta: number): void {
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
function finalizeDragMove(roll: Roll): void {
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
function removeOverlappedNotes(roll: Roll): void {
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

/** 音量旋钮拖动状态 (同上). */
function knobDragOf(roll: Roll): VolumeKnobDrag | null {
	return roll._volumeKnobDrag as VolumeKnobDrag | null;
}

// ============ 音符增删 ============
/** 按 id 删除音符, 并同步选中集与索引. */
function removeNotesByIds(roll: Roll, ids: string[]): void {
	if (ids.length === 0) {
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}
	// 删除是权威编辑: 先上报意图, 再落到自身状态, 应用层与画面不会看到两种顺序
	roll._intents?.onDeleteNotes(ids);
	const host = noteHost(roll);
	if (host.removeNotesByIds) {
		host.removeNotesByIds(ids);
		return;
	}
	const removing: Record<string, boolean> = {};
	for (const id of ids) removing[id] = true;
	roll.notes = roll.notes.filter((note) => !note.id || !removing[note.id]);
	for (const id of ids) delete roll.selectedNotes[id];
	roll._markNoteIndexDirty();
	roll._fullRedrawNeeded = true;
	roll.render();
}

/** 删掉某一格上的音符 (放置前清位, 保证一格只有一个音符). */
function removeNoteAtPos(roll: Roll, tick: number, layer: number): void {
	for (let i = roll.notes.length - 1; i >= 0; i--) {
		if (roll.notes[i].tick === tick && roll.notes[i].layer === layer) {
			roll.notes.splice(i, 1);
			roll._markNoteIndexDirty();
			return;
		}
	}
}

/** 把音符写进自身状态 (无意图/应用层不回写时的落地路径). */
function addNoteLocal(roll: Roll, note: NewNote): RollNote {
	const host = noteHost(roll);
	if (host.addNote) return host.addNote(note);
	removeNoteAtPos(roll, note.tick, note.layer);
	const stored: RollNote = {
		id: roll._nextId(),
		tick: note.tick,
		layer: note.layer,
		instrument: note.instrument,
		key: note.key,
		velocity: note.velocity,
		pan: note.pan,
		pitch: note.pitch,
	};
	roll.notes.push(stored);
	roll._markNoteIndexDirty();
	roll._fullRedrawNeeded = true;
	roll.render();
	return stored;
}

// ============ 放置 ============
/**
 * 在指定屏幕坐标放置一个音符 (默认工具单击空白格).
 *
 * 只选中一个音符时以它为模板: 乐器与音高跟着它走, 这样连续画同一乐器的音符不必每次重选.
 */
function placeNoteAt(roll: Roll, x: number, y: number): void {
	const tick = roll._screenToTick(x);
	const layer = roll._screenToLayer(y);
	if (tick < 0 || layer < 0 || layer >= roll.trackCount) return;
	const brush = brushConfig(roll);
	if (brush && brush.mode === 'sustain') {
		// 延音放置: 默认工具单击同样触发 (内部按配置处理覆盖/缩小/跳过)
		placeBrushNote(roll, tick, layer, templateKey(roll), true);
		return;
	}
	if (noteAt(roll, x, y)) return;
	const template = selectionTemplate(roll);
	const pianoKey = template ? template.key : selectedKey(roll);
	const useKey = pianoKey >= 0 ? pianoKey : layer;
	const note: NewNote = {
		tick: tick,
		layer: layer,
		instrument: template ? template.instrument : roll.currentInstrument,
		key: useKey,
		velocity: placeVelocity(roll),
		pan: 50,
		pitch: 0,
	};
	if (roll._intents) {
		// 普通放置也走整组入口: 音高/乐器/音量由本层算好, 应用层一次提交并记一个撤销点.
		if (roll._intents.onAddNotes) roll._intents.onAddNotes([note]);
		else roll._intents.onAddNote(tick, layer, useKey);
		return;
	}
	addNoteLocal(roll, note);
}

/** 统一放置入口: 按配置走普通放置或延音放置. */
function placeBrushNote(roll: Roll, tick: number, layer: number, key: number, isStart: boolean): void {
	const brush = brushConfig(roll);
	if (brush && brush.mode === 'sustain') {
		placeSustainAt(roll, tick, layer, isStart);
		return;
	}
	const template = selectionTemplate(roll);
	const note: NewNote = {
		tick: tick,
		layer: layer,
		instrument: template ? template.instrument : roll.currentInstrument,
		key: template ? template.key : key,
		velocity: placeVelocity(roll),
		pan: 50,
		pitch: 0,
	};
	if (isStart && roll._intents) {
		if (roll._intents.onAddNotes) roll._intents.onAddNotes([note]);
		else roll._intents.onAddNote(note.tick, note.layer, note.key);
		return;
	}
	addNoteLocal(roll, note);
	roll._intents?.onNotesChanged?.([]);
}

/** 只选中一个音符时返回它, 用作后续放置的乐器与音高模板. */
function selectionTemplate(roll: Roll): RollNote | null {
	if (roll.segmentsEditMode) return null;
	const ids = Object.keys(roll.selectedNotes);
	if (ids.length !== 1) return null;
	const index = indexOfNote(roll, ids[0]);
	return index >= 0 ? roll.notes[index] : null;
}

/** 延音播放时的音高 (选中音符的 key, 否则层号). */
function templateKey(roll: Roll): number {
	const template = selectionTemplate(roll);
	if (template) return template.key;
	const key = selectedKey(roll);
	return key >= 0 ? key : 0;
}

// ============ 延音放置 ============
/** 延音组布局: 按长度/间距/重叠策略算出实际要放的格数; 整组放弃时返回 null. */
function sustainPlan(roll: Roll, tick: number, layer: number): { startTick: number; layer: number; count: number; mode: string } | null {
	const sustain = brushConfig(roll)?.sustain ?? {};
	const length = clampInt(sustain.length, 0, 64, 5);
	const mode = sustain.overlap === 'shrink' || sustain.overlap === 'skip' ? sustain.overlap : 'overwrite';
	const gap = clampInt(sustain.gap, 0, 64, 0);
	// 禁止覆盖: 首格被占用则整组不放置
	if (mode === 'skip' && roll._noteAtCell(tick, layer)) return null;
	let count = length;
	// 缩小长度: 遇到障碍提前收尾
	if (mode === 'shrink') {
		let effective: number | null = null;
		for (let i = 0; i <= length; i++) {
			if (!roll._noteAtCell(tick + i, layer)) continue;
			effective = i - 1 - gap;
			break;
		}
		if (effective === null) effective = length;
		if (effective < 0) return null;
		count = Math.min(length, effective);
	}
	// 曲长上限截断
	if (roll.totalTicks > 0) count = Math.max(0, Math.min(count, Math.floor(roll.totalTicks - tick - 1)));
	return { startTick: tick, layer: layer, count: count, mode: mode };
}

/** 生成延音组音符 (首音符 + count 个延音音符), 音量按配置的淡出曲线. */
function sustainGroup(roll: Roll, tick: number, layer: number, key: number): NewNote[] | null {
	const plan = sustainPlan(roll, tick, layer);
	if (!plan) return null;
	const sustain = brushConfig(roll)?.sustain ?? {};
	const startVel = placeVelocity(roll);
	const velocities = sustainVelocities(roll, plan.count, startVel, !!sustain.fade,
		clampInt(sustain.minVel, 1, 100, 10), sustain.ease || 'linear', sustain.volumeMode);
	const group: NewNote[] = [];
	for (let i = 0; i <= plan.count; i++) {
		const cellTick = plan.startTick + i;
		// skip 模式: 已有音符的格子跳过 (不放置, 不替换)
		if (plan.mode === 'skip' && roll._noteAtCell(cellTick, plan.layer)) continue;
		group.push({
			tick: cellTick,
			layer: plan.layer,
			instrument: roll.currentInstrument,
			key: key,
			velocity: velocities[i],
			pan: 50,
			pitch: 0,
		});
	}
	return group;
}

/** 延音组的逐格音量: off 恒定 / custom 按缓动曲线淡出 / timbre 交给应用层的音色包络. */
function sustainVelocities(
	roll: Roll,
	count: number,
	startVel: number,
	fade: boolean,
	minVel: number,
	ease: string,
	volumeMode: string | undefined,
): number[] {
	const velocities = [startVel];
	const mode = volumeMode === 'off' || volumeMode === 'custom' || volumeMode === 'timbre'
		? volumeMode
		: fade ? 'custom' : 'off';
	// 1 tick 的毫秒数 (NBS tempo 单位: tick/秒)
	const tempo = Math.max(1, roll._intents?.ticksPerSecond?.() ?? 20);
	const msPerTick = 1000 / tempo;
	for (let i = 1; i <= count; i++) {
		if (mode === 'timbre') {
			velocities.push(clampInt(Math.round(roll._intents?.sustainVelocity?.(
				roll.currentInstrument, startVel, i * msPerTick,
			) ?? startVel), 1, 100, startVel));
			continue;
		}
		if (mode !== 'custom') {
			velocities.push(startVel);
			continue;
		}
		const p = i / count;
		const value = Math.round(startVel - (startVel - minVel) * easeAt(ease, p));
		velocities.push(clampInt(value, 1, 100, 100));
	}
	return velocities;
}

function easeAt(ease: string, p: number): number {
	if (ease === 'easeIn') return p * p;
	if (ease === 'easeOut') return 1 - (1 - p) * (1 - p);
	if (ease === 'quadIn') return p * p * p;
	if (ease === 'quadOut') return 1 - Math.pow(1 - p, 3);
	return p;
}

/** 在指定格放置一组延音. */
function placeSustainAt(roll: Roll, tick: number, layer: number, isStart: boolean): void {
	const keyValue = selectedKey(roll);
	const key = keyValue >= 0 ? keyValue : layer;
	const group = sustainGroup(roll, tick, layer, key);
	if (!group || group.length === 0) return;
	if (isStart && roll._intents?.onAddNotes) {
		roll._intents.onAddNotes(group);
	} else if (isStart && roll._intents) {
		for (const note of group) roll._intents.onAddNote(note.tick, note.layer, note.key);
	} else {
		for (const note of group) addNoteLocal(roll, note);
		roll._intents?.onNotesChanged?.([]);
	}
	// 试听提示音: 仅一笔手势的首音符触发
	if (isStart && !roll._intents?.onAddNotes) {
		roll._intents?.onNotePreview?.(group[0].instrument, group[0].key);
	}
}

/** 悬停预览: 与放置完全一致的位置集合 (不落库). */
function computeSustainPreview(roll: Roll, tick: number, layer: number): { tick: number; layer: number; velocity: number }[] | null {
	const plan = sustainPlan(roll, tick, layer);
	if (!plan) return null;
	const sustain = brushConfig(roll)?.sustain ?? {};
	const velocities = sustainVelocities(roll, plan.count, placeVelocity(roll), !!sustain.fade,
		clampInt(sustain.minVel, 1, 100, 10), sustain.ease || 'linear', sustain.volumeMode);
	const cells: { tick: number; layer: number; velocity: number }[] = [];
	for (let i = 0; i <= plan.count; i++) {
		const cellTick = plan.startTick + i;
		if (plan.mode === 'skip' && roll._noteAtCell(cellTick, plan.layer)) continue;
		cells.push({ tick: cellTick, layer: plan.layer, velocity: velocities[i] });
	}
	return cells;
}

/** 悬停时更新延音预览 (只在变化时重绘). */
function updateSustainPreview(roll: Roll, x: number, y: number): void {
	const brush = brushConfig(roll);
	const wanted = !!brush && brush.mode === 'sustain' && brush.sustain?.preview !== false
		&& (roll.currentTool === 'brush' || roll.currentTool === 'default');
	let next: { tick: number; layer: number; velocity: number }[] | null = null;
	if (wanted && x >= roll._currentPanelWidth && y >= roll._cfg.timelineHeight) {
		const tick = roll._screenToTick(x);
		const layer = roll._screenToLayer(y);
		if (tick >= 0 && layer >= 0 && layer < roll.trackCount) next = computeSustainPreview(roll, tick, layer);
	}
	const previous = roll._hoverSustainCells;
	if (!changedSustainPreview(previous, next)) return;
	roll._hoverSustainCells = next;
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

function changedSustainPreview(
	previous: { tick: number; layer: number }[] | null,
	next: { tick: number; layer: number }[] | null,
): boolean {
	if (!previous !== !next) return true;
	if (!previous || !next) return false;
	if (previous.length !== next.length) return true;
	for (let i = 0; i < previous.length; i++) {
		if (previous[i].tick !== next[i].tick || previous[i].layer !== next[i].layer) return true;
	}
	return false;
}

// ============ 橡皮 ============
/**
 * 中键扫除的握手: 命中音符时接管中键并记一次撤销点, 返回是否接管.
 *
 * 只在编辑区生效; 片段模式、只读模式与时间栏/轨道栏上中键仍是平移.
 */
function middleEraseStart(roll: Roll, x: number, y: number): boolean {
	if (roll.segmentsEditMode || isReadOnlyMode(roll)) return false;
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return false;
	if (!noteAt(roll, x, y)) return false;
	roll._intents?.onEditStart?.();
	roll._isErasing = true;
	roll._erasedNoteIds = {};
	middleEraseAt(roll, x, y);
	return true;
}

/** 中键扫过的单格: 有音符就删, 同一手势内不重复删同一个. */
function middleEraseAt(roll: Roll, x: number, y: number): void {
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return;
	const hit = noteAt(roll, x, y);
	if (!hit?.id || roll._erasedNoteIds[hit.id]) return;
	roll._erasedNoteIds[hit.id] = true;
	removeNotesByIds(roll, [hit.id]);
	roll._intents?.onNotesChanged?.([]);
}

/** 橡皮: 单格 / 连续 / 区域三种模式 (配置来自创作辅助). */
function eraseAt(roll: Roll, x: number, y: number): void {
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return;
	const config = eraserConfig(roll);
	const mode = config ? config.mode : 'single';
	if (mode === 'single') {
		const hit = noteAt(roll, x, y);
		if (!hit?.id) return;
		removeNotesByIds(roll, [hit.id]);
		roll._intents?.onNotesChanged?.([]);
		return;
	}
	if (mode === 'chain') {
		const hit = noteAt(roll, x, y);
		if (!hit?.id) return;
		const chain = collectChainNotes(roll, hit);
		removeNotesByIds(roll, chain);
		roll._intents?.onNotesChanged?.([]);
		return;
	}
	// 区域清除
	const cx = roll._screenToTick(x);
	const cy = roll._screenToLayer(y);
	if (cy < 0 || cy >= roll.trackCount) return;
	const radius = clampInt(config?.area?.radius, 0, 32, 3);
	const square = config?.area?.shape === 'square';
	const ids: string[] = [];
	for (const note of roll.notes) {
		if (!note.id) continue;
		const dx = note.tick - cx;
		const dy = note.layer - cy;
		const inRange = square
			? Math.abs(dx) <= radius && Math.abs(dy) <= radius
			: dx * dx + dy * dy <= radius * radius;
		if (inRange) ids.push(note.id);
	}
	if (ids.length === 0) return;
	removeNotesByIds(roll, ids);
	roll._intents?.onNotesChanged?.([]);
}

/** 连续清除: 从命中音符 8 方向扩散, 只收下满足同类判定的邻居. */
function collectChainNotes(roll: Roll, start: RollNote): string[] {
	const chain = eraserConfig(roll)?.chain ?? {};
	const sim = chain.sim ?? {};
	const limit = clampInt(chain.limit, 1, 1024, 64);
	const wantInstrument = !!sim.instrument;
	const wantKey = !!sim.key;
	const wantVelocity = !!sim.velocity;
	// (tick_layer) → note 索引, 邻居查找才是 O(1)
	const cells: Record<string, RollNote> = {};
	for (const note of roll.notes) cells[note.tick + '_' + note.layer] = note;
	const ids: string[] = start.id ? [start.id] : [];
	const visited: Record<string, boolean> = {};
	if (start.id) visited[start.id] = true;
	const queue: RollNote[] = [start];
	const dirs = [
		[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1],
	];
	while (queue.length > 0 && ids.length < limit) {
		const current = queue.shift() as RollNote;
		for (const [dx, dy] of dirs) {
			const tick = current.tick + dx;
			const layer = current.layer + dy;
			if (tick < 0 || layer < 0 || layer >= roll.trackCount) continue;
			const neighbour = cells[tick + '_' + layer];
			if (!neighbour?.id || visited[neighbour.id]) continue;
			if (wantInstrument && neighbour.instrument !== start.instrument) continue;
			if (wantKey && neighbour.key !== start.key) continue;
			if (wantVelocity && neighbour.velocity !== start.velocity) continue;
			visited[neighbour.id] = true;
			ids.push(neighbour.id);
			queue.push(neighbour);
			if (ids.length >= limit) return ids;
		}
	}
	return ids;
}

// ============ 选轨 (演奏 / 歌曲压缩) ============
/** 通用选轨: 点一行切换一行, 高亮最后选中的那一行. */
function toggleTrackSelect(roll: Roll, layer: number): void {
	if (layer < 0 || layer >= roll.trackCount) return;
	const list = roll._trackSelectMode ? roll.compressionSelectedLayers : roll.performanceSelectedLayers;
	const index = list.indexOf(layer);
	if (index >= 0) list.splice(index, 1);
	else list.push(layer);
	roll._highlightLayer = list.length > 0 ? list[list.length - 1] : -1;
	roll.render();
	if (roll._trackSelectMode) roll._intents?.onTrackSelectChanged?.(list.slice());
	else roll._intents?.onPerformanceLayersChanged?.(roll.performanceSelectedLayers);
}

// ============ 播放头 / 视图 ============
/** 播放头浮点位置: 主画布、覆盖层与状态栏读同一份值. */
function setPlayheadFloat(roll: Roll, tick: number): void {
	roll.playheadTick = tick;
	roll._smoothedPlayheadTick = tick;
	roll.redrawPlaybackOverlay();
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/** 跳转到某个 tick: 同步播放头并上报; `_immediate` 为拖动中直接跟手 (补间动画在本层未移植). */
function seekToTick(roll: Roll, tick: number, _immediate?: boolean): void {
	const target = Math.max(0, Math.min(roll.totalTicks, tick));
	roll.currentTick = target;
	roll.playheadTick = target;
	// 清除插值基准, 否则非播放状态下 _getDisplayTick 会加上 frac 偏移
	roll._lastTickTime = 0;
	roll._smoothedPlayheadTick = target;
	roll._fullRedrawNeeded = true;
	roll.render();
	roll.redrawPlaybackOverlay();
	roll._intents?.onSeek?.(target);
}

/** 播放中拖动查看: 挂起自动翻页, 直到松手. */
function beginPlaybackViewHold(roll: Roll): void {
	if (!roll.isPlaying) return;
	if (roll._playbackReturnRAF) {
		cancelAnimationFrame(roll._playbackReturnRAF);
		roll._playbackReturnRAF = null;
	}
	roll._playbackViewHold = true;
}

/** 松手: 播放中且开启跟随时平滑回到播放头位置. */
function endPlaybackViewHold(roll: Roll): void {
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
function updateEdgeAutoScroll(roll: Roll, x: number, y: number, additive: boolean): void {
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

function stopEdgeAutoScroll(roll: Roll): void {
	if (roll._edgeScrollRAF) {
		cancelAnimationFrame(roll._edgeScrollRAF);
		roll._edgeScrollRAF = null;
	}
	roll._edgeScrollDx = 0;
	roll._edgeScrollDy = 0;
	roll._edgeCurrentX = null;
	roll._edgeCurrentY = null;
}

// ============ 指针锁定 (音量旋钮) ============
/** 锁定指针并隐藏光标: 旋钮拖动不再受光标位置限制, 与片段模式侧栏一致. */
function lockKnobPointer(roll: Roll): void {
	if (typeof roll.canvas.requestPointerLock !== 'function') return;
	roll._knobPointerLocked = true;
	document.body.classList.add(KNOB_LOCK_CLASS);
	document.body.style.cursor = 'none';
	try {
		const pending = roll.canvas.requestPointerLock() as unknown as Promise<void> | void;
		if (pending && typeof pending.catch === 'function') pending.catch(() => undefined);
	} catch {
		// 权限/环境不支持: 退回普通拖动
	}
	if (roll._knobLockBindings) return;
	roll._knobLockBindings = true;
	const onChange = (): void => {
		// Esc 或浏览器解除锁定时收口, 避免光标恢复后继续用旧基准拖动
		if (document.pointerLockElement !== roll.canvas && roll._volumeKnobDrag) finishKnobDrag(roll);
		if (document.pointerLockElement !== roll.canvas) {
			document.body.classList.remove(KNOB_LOCK_CLASS);
			document.body.style.cursor = '';
			roll._knobPointerLocked = false;
		}
	};
	const onError = (): void => {
		document.body.classList.remove(KNOB_LOCK_CLASS);
		document.body.style.cursor = '';
		roll._knobPointerLocked = false;
	};
	document.addEventListener('pointerlockchange', onChange);
	document.addEventListener('pointerlockerror', onError);
	roll._eventsDisposers.push(() => {
		document.removeEventListener('pointerlockchange', onChange);
		document.removeEventListener('pointerlockerror', onError);
	});
}

function unlockKnobPointer(roll: Roll): void {
	document.body.classList.remove(KNOB_LOCK_CLASS);
	document.body.style.cursor = '';
	roll._knobPointerLocked = false;
	if (document.pointerLockElement === roll.canvas && document.exitPointerLock) {
		try {
			document.exitPointerLock();
		} catch {
			// 已解除
		}
	}
}

/** 结束旋钮拖动并提交最终音量 (松手与指针解锁共用). */
function finishKnobDrag(roll: Roll): void {
	const drag = knobDragOf(roll);
	if (!drag) return;
	roll._volumeKnobDrag = null;
	roll._mouseDown = false;
	unlockKnobPointer(roll);
	roll.canvas.style.cursor = '';
	const info = roll.getTrackInfo(drag.layer);
	const finalValue = drag.lastVal !== undefined ? drag.lastVal : info.volume !== undefined ? info.volume : 100;
	commitTrackVolume(roll, drag.layer, finalValue);
}

// ============ 小工具 ============
function pointOf(roll: Roll, event: { clientX: number; clientY: number }): { x: number; y: number } {
	const rect = roll.canvas.getBoundingClientRect();
	return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

/** 指针 id: MouseEvent 上没有这个字段, 但 pointer 事件驱动的 mousedown/up 会带上. */
function pointerIdOf(event: MouseEvent): number | undefined {
	const pointerId = (event as Partial<PointerEvent>).pointerId;
	return typeof pointerId === 'number' ? pointerId : undefined;
}

/** 只读模式: 宿主声明或本层标记任一为真. */
function isReadOnlyMode(roll: Roll): boolean {
	if (roll.readOnly) return true;
	return !!roll._intents?.isReadOnly?.();
}

/** 指针所在的行是歌词/音频轨道时返回它, 否则 null. */
function laneAt(roll: Roll, y: number): { kind: 'lyric' | 'audio'; lane: number } | null {
	const lyric = roll._lyricLaneAtY(y);
	if (lyric >= 0) return { kind: 'lyric', lane: lyric };
	const audio = roll._audioLaneAtY(y);
	if (audio >= 0) return { kind: 'audio', lane: audio };
	return null;
}

function isTouchLike(): boolean {
	return !!(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	const parsed = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.max(min, Math.min(max, Math.round(parsed)));
}

/** 当前选中的音高 (-1 表示未选, 放置时回退为层号). */
function selectedKey(roll: Roll): number {
	const host = noteHost(roll);
	const fromHost = host.getSelectedKey?.();
	if (typeof fromHost === 'number') return fromHost;
	const value = (roll as unknown as { _selectedKey?: number | null })._selectedKey;
	return typeof value === 'number' ? value : -1;
}

function brushConfig(roll: Roll): AssistConfig['brush'] | null {
	return assistOf(roll).brush ?? null;
}

function eraserConfig(roll: Roll): AssistConfig['eraser'] | null {
	return assistOf(roll).eraser ?? null;
}

function assistOf(roll: Roll): AssistConfig {
	const config = roll.assistConfig ?? sharedAssistConfig;
	return config && typeof config === 'object' ? config as AssistConfig : {};
}

/** 普通放置的音量 (默认 100). */
function placeVelocity(roll: Roll): number {
	const normal = brushConfig(roll)?.normal;
	if (!normal) return 100;
	return clampInt(normal.velocity, 1, 100, 100);
}

/** 音轨信息栏的悬浮提示 (canvas title). */
function updateTrackPanelTooltip(roll: Roll, x: number, y: number): void {
	let title = '';
	if (x < roll._currentPanelWidth && y >= roll._cfg.timelineHeight) {
		title = trackPanelTooltipText(roll, hitTestTrackPanel(roll, x, y));
	}
	if (roll.canvas.title !== title) roll.canvas.title = title;
}

function clearTrackPanelTooltip(roll: Roll): void {
	if (roll.canvas.title) roll.canvas.title = '';
}

function trackPanelTooltipText(roll: Roll, hit: TrackPanelHit | null): string {
	if (!hit) return '';
	const info = hit.layer >= 0 ? roll.getTrackInfo(hit.layer) : null;
	switch (hit.type) {
		case 'name':
			return translate('点击重命名音轨');
		case 'selectall':
			return translate('选择这一轨的全部音符');
		case 'drag':
			return translate('拖动调整音轨顺序');
		case 'delete':
			return translate('删除这一条音轨');
		case 'volume':
			return translate('拖动调节音量，双击复位')
				+ ' (' + (info?.volume !== undefined ? info.volume : 100) + '%)';
		case 'mute':
			return translate('左键静音，右键独奏');
		case 'addentry':
			return translate('添加新音轨');
		case 'more':
			return translate('更多音轨操作');
		default:
			return '';
	}
}

// ============ 宿主全局 (可选) ============
/** 宿主可能提供的两个全局: 文案翻译与弹出层定位. 缺失时按原样工作. */
interface HostGlobals {
	WebNBSI18n?: { translate?: (text: string) => string };
	WebNBSPositionFlyout?: (element: HTMLElement, anchor: { left: number; right: number; top: number; bottom: number }) => void;
}

function translate(text: string): string {
	const translator = (globalThis as HostGlobals).WebNBSI18n?.translate;
	return translator ? translator(text) : text;
}

function positionFlyout(element: HTMLElement, clientX: number, clientY: number): void {
	const anchor = { left: clientX, right: clientX, top: clientY, bottom: clientY };
	(globalThis as HostGlobals).WebNBSPositionFlyout?.(element, anchor);
}

function escapeHTML(text: string): string {
	const holder = document.createElement('div');
	holder.textContent = text;
	return holder.innerHTML;
}

/** 关掉一个菜单覆盖层; 同时收起它的外部点击监听. */
let overlayOutsideHandler: ((event: Event) => void) | null = null;

function closeOverlay(menu: HTMLElement): void {
	menu.style.display = 'none';
	menu.textContent = '';
	removeOverlayOutsideHandler();
}

/** 收起所有由本层打开的菜单 (卸载事件时调用, 避免监听残留). */
function closeRollOverlays(): void {
	removeOverlayOutsideHandler();
	for (const id of Object.values(ROLL_OVERLAY_IDS)) {
		const overlay = document.getElementById(id);
		if (!overlay) continue;
		overlay.style.display = 'none';
		overlay.textContent = '';
	}
}

function removeOverlayOutsideHandler(): void {
	if (!overlayOutsideHandler) return;
	document.removeEventListener('mousedown', overlayOutsideHandler, true);
	document.removeEventListener('touchstart', overlayOutsideHandler, true);
	overlayOutsideHandler = null;
}

/** 点击覆盖层外部时关闭它 (延迟挂载, 避免打开它的那一次按下立刻把它关掉). */
function closeOverlayOnOutsidePress(menu: HTMLElement): void {
	removeOverlayOutsideHandler();
	const handler = (event: Event): void => {
		if (event.target instanceof Node && menu.contains(event.target)) return;
		closeOverlay(menu);
	};
	overlayOutsideHandler = handler;
	window.setTimeout(() => {
		if (overlayOutsideHandler !== handler) return;
		document.addEventListener('mousedown', handler, true);
		document.addEventListener('touchstart', handler, true);
	}, 50);
}
