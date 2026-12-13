/**
 * The 片段 (segment) editor's model: shapes, chrome numbers, per-roll state, layout and clip ops.
 *
 * One canvas owns the state below — scene reference, intents, selection, drag previews, hover and
 * thumbnails — and asks the layout queries where a lane, a clip or a row lands. Every edit leaves
 * through `SegmentIntents`, so the document stays the caller's and a gesture can be replayed.
 */

import {
	DEFAULT_LANE_HEIGHT,
	clipEnd,
	laneColorAt,
	type SegmentClip,
	type SegmentClipboard,
	type SegmentEdge,
	type SegmentLane,
	type SegmentScene,
} from '@/core/segments';
import type { LyricClip } from './view';
import type { Roll } from './roll';

// ============ 常量 ============
/** 片段块与轨道行上下边之间的内边距 (px), 与 legacy 的 `+5 / -10` 相同. */
export const ROW_PAD = 5;
/** 片段块左右边缘的裁剪热区 (px). */
export const EDGE_PX = 7;
/** 拖动判定的起点阈值 (px), 低于它仍算一次点击. */
export const DRAG_START_PX = 3;
/** 吸附阈值 (tick): 片段端点或播放头落在这个范围内就吸附过去. */
export const SNAP_TICKS = 3.5;
/** 块圆角半径 (px). */
export const BLOCK_RADIUS = 4;
/** 选中端点手柄宽与最小画出手柄的块宽 (px). */
export const HANDLE_W = 3;
export const HANDLE_MIN_W = 18;
/** 轨道头内边距 (px), 与 legacy 侧边板的 4px 6px 对应. */
export const HEADER_PAD = 6;
/** 轨道名 / 色块的横向起点与标题行中心 (相对行顶, px). */
export const LANE_NAME_X = 22;
export const LANE_TITLE_Y = 12;
/** 音量旋钮中心 (相对行顶) 与半径; 电平条与数值的位置. */
export const LANE_VOL_Y = 35;
export const KNOB_R = 12;
export const METER_X = 36;
export const METER_H = 5;
/** 静音/独奏圆点半径 (legacy 15px 圆). */
export const MUTE_R = 7.5;
/** legacy 片段模式的强调色 (旋钮弧 / 高亮). */
export const SEG_ACCENT = '#6fa9e6';
/** 轨道列表底部固定的「+ 添加音轨」行高 (px). */
export const ADD_ROW_H = 26;
/** 轨道头拖拽排序的起始阈值 (px). */
export const LANE_DRAG_PX = 4;

// ============ 形状 ============
/** 片段块上指针的落点: 实体 / 左右边缘 (裁剪). */
export type SegmentZone = 'move' | 'start' | 'end';

/** 一次片段移动的落点: 目标 tick 与目标轨道, 由应用层用 `moveClip` 落地. */
export interface SegmentMove {
	id: number;
	start: number;
	lane: number;
}

/** 片段视图要求应用层做的改动; 每个成员都对应 `@/core/segments` 的一个纯操作. */
export interface SegmentIntents {
	/** 选中集合变化 (应用层据此刷新工具栏与侧边板的按钮状态). */
	onSegmentSelect?(ids: readonly number[], additive: boolean): void;
	/** 拖动片段实体: `moveClip(scene, id, { start, lane })`. */
	onSegmentMove?(move: SegmentMove): void;
	/** 拖动片段边缘: `trimClip(scene, id, edge, at)`. */
	onSegmentTrim?(id: number, edge: SegmentEdge, at: number): void;
	/** 在 `at` 处分割: `splitClip(scene, id, at)`. */
	onSegmentSplit?(id: number, at: number): void;
	/** 删除选中片段: `removeClips(scene, ids)`. */
	onSegmentDelete?(ids: readonly number[]): void;
	/** 复制: 剪贴板已由本层备好, 应用层只记撤销点/刷新菜单. */
	onSegmentCopy?(id: number, clipboard: SegmentClipboard): void;
	/** 粘贴: `pasteClip(scene, clipboard)`. */
	onSegmentPaste?(clipboard: SegmentClipboard): void;
	/** 双击/长按片段: 应用层打开该窗口的钢琴窗 (引擎不弹窗). */
	onSegmentOpen?(id: number, range: { startTick: number; endTick: number }): void;
	/** 右键片段: 应用层弹自己的菜单 (重命名/合并/导出/复制/粘贴/删除). */
	onSegmentContextMenu?(id: number, clientX: number, clientY: number): void;
	/** 一次改动开始: 应用层记录撤销点 (legacy 的 `pushUndo`). */
	onSegmentEditStart?(): void;

	// ---- 轨道 ----
	/** 底部「+」: `addLane(scene)`. */
	onSegmentLaneAdd?(): void;
	onSegmentLaneDelete?(lane: number): void;
	/** 轨道头重命名提交: `renameLane(scene, lane, name)`. */
	onSegmentLaneRename?(lane: number, name: string): void;
	/** 轨道头拖拽排序落点: 把 `from` 行移到 `to` 行. */
	onSegmentLaneReorder?(from: number, to: number): void;
	onSegmentLaneToggleMute?(lane: number): void;
	onSegmentLaneToggleSolo?(lane: number): void;

	// ---- 歌词镜像行 (音频镜像行保持只读) ----
	/** 双击歌词块: 应用层打开歌词编辑弹窗. */
	onLyricClipOpen?(clipId: string, clientX: number, clientY: number): void;
	/** 拖动歌词块: 应用层写回歌词数据. */
	onLyricClipChange?(clipId: string, tick: number, length: number, lane: number): void;

	/** 只读模式: 只保留滚动、跳转与选中. */
	isReadOnly?(): boolean;
}

/** 一条轨道行在画布上的形状 (场景字段 + 视图行高). */
export interface LaneModel {
	id: number;
	name: string;
	muted: boolean;
	solo: boolean;
	volume: number;
	height: number;
	color: string;
	special?: { kind: 'lyric' | 'audio'; laneId: string };
}

/** 一帧用到的片段几何: 轨道行、各轨道顶边、面板宽度与绘画区上下边界. */
export interface SegmentLayout {
	lanes: LaneModel[];
	/** 每条轨道顶边的屏幕 y (已含纵向滚动). */
	tops: number[];
	total: number;
	panelWidth: number;
	areaTop: number;
	bottomLimit: number;
	scrollY: number;
}

/** 片段拖动/裁剪的进行中状态. */
export interface SegmentDrag {
	id: number;
	zone: SegmentZone;
	startX: number;
	startY: number;
	/** 按下点到片段左边缘的距离, 移动时保持鼠标与块的相对位置. */
	grabOffset: number;
	origStart: number;
	origLength: number;
	origLane: number;
	previewStart: number;
	previewLength: number;
	previewLane: number;
	moved: boolean;
}

/** 拖动/裁剪的预览实体: 画在片段原位置之外的那一块. */
export interface SegmentPreview {
	id: number;
	start: number;
	length: number;
	lane: number;
}

/** 框选矩形 (屏幕坐标) 与按下时已有的选中集合. */
export interface SegmentMarquee {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
	baseIds: number[];
}

/** 歌词块的拖动状态; 只改预览, 提交才交给应用层. */
export interface LyricDrag {
	id: string;
	zone: SegmentZone;
	startX: number;
	startY: number;
	tick: number;
	length: number;
	lane: number;
	anchorOffset: number;
	moved: boolean;
}

/** 轨道头按下的位置, 超过阈值才升级为排序拖动. */
export interface LanePress {
	index: number;
	x: number;
	y: number;
}

/** 轨道排序拖动: 源行与当前落点行. */
export interface LaneDrag {
	from: number;
	to: number;
	moved: boolean;
}

/** 缩略图缓存项: 缓存键 + 离屏画布. */
export interface ThumbEntry {
	key: string;
	canvas: HTMLCanvasElement;
}

/** 命中结果: 片段块 / 歌词块 / 轨道头 / 「添加音轨」行. */
export type SegmentHit =
	| { type: 'clip'; clip: SegmentClip; zone: SegmentZone; x0: number; x1: number }
	| { type: 'lyric'; clip: LyricClip; zone: SegmentZone; x0: number; x1: number }
	| { type: 'lane'; lane: number; zone: 'body' | 'mute' }
	| { type: 'add' };

/** 一个 roll 的片段视图状态: 场景引用、意图、选中集合与剪贴板. */
export interface SegmentEditorState {
	installed: boolean;
	scene: SegmentScene | null;
	intents: SegmentIntents | null;
	selectedIds: number[];
	clipboard: SegmentClipboard | null;
	pressed: boolean;
	/** 标尺拖动中: 时间连续跟随指针. */
	seekDrag: boolean;
	lanePress: LanePress | null;
	laneDrag: LaneDrag | null;
	nameInput: HTMLInputElement | null;
	/** 上次同步进视图行的场景行高, 用来区分「应用层改了行高」与「用户用 Alt+滚轮缩放了行高」. */
	sceneHeights: Map<string, number>;
	disposers: Array<() => void>;
}

// ============ 文案 ============
/** 宿主语言包 (没有时原样返回中文). */
export function translate(text: string): string {
	const translator = (globalThis as { WebNBSI18n?: { translate?: (text: string) => string } })
		.WebNBSI18n?.translate;
	return translator ? translator(text) : text;
}

// ============ 模块状态 ============
const editors = new WeakMap<Roll, SegmentEditorState>();

export function stateOf(roll: Roll): SegmentEditorState {
	let state = editors.get(roll);
	if (!state) {
		state = {
			installed: false,
			scene: null,
			intents: null,
			selectedIds: [],
			clipboard: null,
			pressed: false,
			seekDrag: false,
			lanePress: null,
			laneDrag: null,
			nameInput: null,
			sceneHeights: new Map(),
			disposers: [],
		};
		editors.set(roll, state);
	}
	return state;
}

/** 片段视图的意图表: 专用表优先, 其次回落到 `RollIntents` 的同名成员. */
export function intentsOf(roll: Roll): SegmentIntents {
	const state = stateOf(roll);
	const shared: SegmentIntents = roll._intents ?? {};
	return state.intents ? { ...shared, ...state.intents } : shared;
}

export function readOnly(roll: Roll): boolean {
	if (roll.readOnly) return true;
	return intentsOf(roll).isReadOnly?.() === true;
}

// ---- roll 上的瞬时字段: 类型收窄到本模块的形状 ----
export function dragOf(roll: Roll): SegmentDrag | null {
	return (roll._segDrag ?? null) as unknown as SegmentDrag | null;
}

export function setDrag(roll: Roll, drag: SegmentDrag | null): void {
	roll._segDrag = drag as unknown as Record<string, unknown> | null;
}

export function lyricDragOf(roll: Roll): LyricDrag | null {
	return (roll._segLyricDrag ?? null) as unknown as LyricDrag | null;
}

export function setLyricDrag(roll: Roll, drag: LyricDrag | null): void {
	roll._segLyricDrag = drag as unknown as Record<string, unknown> | null;
}

export function marqueeOf(roll: Roll): SegmentMarquee | null {
	return (roll._segMarquee ?? null) as unknown as SegmentMarquee | null;
}

export function setMarquee(roll: Roll, marquee: SegmentMarquee | null): void {
	roll._segMarquee = marquee as unknown as Record<string, unknown> | null;
}

export function previewOf(roll: Roll): SegmentPreview | null {
	return (roll._segmentPreview ?? null) as unknown as SegmentPreview | null;
}

export function setPreview(roll: Roll, preview: SegmentPreview | null): void {
	roll._segmentPreview = preview as unknown as Record<string, unknown> | null;
}

export function thumbCache(roll: Roll): Record<string, ThumbEntry> {
	return roll._segThumbCache as unknown as Record<string, ThumbEntry>;
}

// ---- 悬停 ----
export function hoverZoneOf(roll: Roll, clipId: number): SegmentZone | null {
	const hover = roll._segHover as unknown as { type?: string; id?: number; zone?: SegmentZone } | null;
	if (!hover || hover.type !== 'clip' || hover.id !== clipId) return null;
	return hover.zone ?? 'move';
}

export function hoverLaneOf(roll: Roll): number {
	const hover = roll._segHover as unknown as { type?: string; lane?: number } | null;
	if (!hover || hover.type !== 'lane') return -1;
	return hover.lane ?? -1;
}

export function hoverLyricId(roll: Roll): string | null {
	const hover = roll._segHover as unknown as { type?: string; id?: string } | null;
	return hover?.type === 'lyric' && hover.id !== undefined ? hover.id : null;
}

export function hoverIsAddRow(roll: Roll): boolean {
	const hover = roll._segHover as unknown as { type?: string } | null;
	return hover?.type === 'add';
}

export function setHover(roll: Roll, hover: Record<string, unknown> | null): void {
	roll._segHover = hover;
}

// ============ 场景与布局 ============
/** 场景引用 (只读视角); 未接入时返回 `null`. */
export function segmentSceneOf(roll: Roll): SegmentScene | null {
	return stateOf(roll).scene;
}

/** 选中集合的副本. */
export function segmentSelection(roll: Roll): readonly number[] {
	return stateOf(roll).selectedIds.slice();
}

/** 本层备好的剪贴板, 供应用层自己的「粘贴」命令复用. */
export function segmentClipboardOf(roll: Roll): SegmentClipboard | null {
	return stateOf(roll).clipboard;
}

/**
 * 换上一个场景: 同步轨道行、清空缩略图缓存并请求重绘.
 *
 * 轨道行 (高度/名称/静音/独奏/特殊行) 写进 `roll.segmentLanes`, 因为相机与滚轮模块把行高读在
 * 那里; 用户刚用 Alt+滚轮改过的高度保留, 直到场景自己的行高变化为止.
 */
export function setSegmentScene(roll: Roll, scene: SegmentScene | null): void {
	const state = stateOf(roll);
	state.scene = scene;
	syncLaneRows(roll, state, scene);
	const alive = new Set<number>((scene?.clips ?? []).map((clip) => clip.id));
	state.selectedIds = state.selectedIds.filter((id) => alive.has(id));
	roll._segThumbCache = {};
	roll._segClampScroll();
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/** 注入片段视图的专用意图表; `null` 退回 `RollIntents` 的同名成员. */
export function setSegmentIntents(roll: Roll, intents: SegmentIntents | null): void {
	stateOf(roll).intents = intents;
}

/** 由应用层设置选中集合 (例如粘贴后选中新片段). */
export function setSegmentSelection(roll: Roll, ids: readonly number[]): void {
	setSelection(roll, [...ids], false);
}

function syncLaneRows(roll: Roll, state: SegmentEditorState, scene: SegmentScene | null): void {
	if (!scene) {
		roll.segmentLanes = [];
		state.sceneHeights.clear();
		return;
	}
	const previous = new Map<string, number>();
	for (const row of roll.segmentLanes || []) {
		if (row.id !== undefined) previous.set(row.id, row.height);
	}
	roll.segmentLanes = scene.lanes.map((lane: SegmentLane, index) => {
		const key = String(lane.id ?? index);
		const viewHeight = previous.get(key);
		const lastSceneHeight = state.sceneHeights.get(key);
		const keepView = viewHeight !== undefined && lastSceneHeight !== undefined
			&& Math.abs(lastSceneHeight - lane.height) < 0.01;
		state.sceneHeights.set(key, lane.height);
		return {
			id: key,
			name: lane.name,
			height: keepView ? viewHeight : lane.height,
			muted: lane.muted,
			solo: lane.solo,
			volume: lane.volume,
			special: lane.special ? { kind: lane.special.kind } : undefined,
		};
	});
}

/** 视图里的轨道行: 名称/静音等取自场景, 行高以 `roll.segmentLanes` 为准. */
export function laneModels(roll: Roll): LaneModel[] {
	const scene = stateOf(roll).scene;
	const rows = roll.segmentLanes || [];
	const count = scene ? scene.lanes.length : rows.length;
	const lanes: LaneModel[] = [];
	for (let index = 0; index < count; index++) {
		const lane = scene?.lanes[index];
		const row = rows[index];
		const special = specialOf(lane?.special ?? row?.special);
		lanes.push({
			id: lane?.id ?? index + 1,
			name: lane?.name ?? row?.name ?? '',
			muted: !!(lane?.muted ?? row?.muted),
			solo: !!(lane?.solo ?? row?.solo),
			volume: lane?.volume ?? row?.volume ?? 100,
			height: row && row.height > 0 ? row.height : (lane?.height ?? DEFAULT_LANE_HEIGHT),
			color: laneColorAt(lane, index),
			special,
		});
	}
	return lanes;
}

function specialOf(value: unknown): LaneModel['special'] {
	if (!value || typeof value !== 'object') return undefined;
	const special = value as { kind?: unknown; laneId?: unknown };
	if (special.kind !== 'lyric' && special.kind !== 'audio') return undefined;
	return { kind: special.kind, laneId: special.laneId === undefined ? '' : String(special.laneId) };
}

export function layoutOf(roll: Roll): SegmentLayout {
	const lanes = laneModels(roll);
	const scrollY = roll._segScrollY || 0;
	const areaTop = roll.getSegmentAreaTop();
	const tops: number[] = [];
	let y = areaTop - scrollY;
	let total = 0;
	for (const lane of lanes) {
		tops.push(y);
		y += lane.height;
		total += lane.height;
	}
	return {
		lanes,
		tops,
		total,
		panelWidth: roll.getSegmentPanelWidth(),
		areaTop,
		bottomLimit: roll._editAreaBottom(),
		scrollY,
	};
}

/** 一条轨道顶边的屏幕 y. */
export function segmentLaneTop(roll: Roll, index: number): number {
	const layout = layoutOf(roll);
	return layout.tops[index] ?? layout.areaTop - layout.scrollY + layout.total;
}

/** 某个 y 落在哪条轨道上 (与 legacy 一致: 超出末尾落到最后一行). */
export function segmentLaneAt(roll: Roll, y: number): number {
	return laneAt(layoutOf(roll), y);
}

export function laneAt(layout: SegmentLayout, y: number): number {
	const lanes = layout.lanes;
	if (lanes.length === 0) return 0;
	let acc = layout.areaTop - layout.scrollY;
	for (let index = 0; index < lanes.length; index++) {
		acc += lanes[index].height;
		if (y < acc) return index;
	}
	return lanes.length - 1;
}

/** 同 lane 内的绘制/命中顺序: 轨道升序 → 起点升序 → id 升序, 末尾即最上层. */
export function renderOrder(clips: readonly SegmentClip[]): SegmentClip[] {
	return [...clips].sort((a, b) => a.lane - b.lane || a.start - b.start || a.id - b.id);
}

/** 吸附候选: 0、播放头与其它片段的两个端点, 阈值内取最近. */
export function snapTick(roll: Roll, tick: number, ignoreId: number): number {
	const candidates: number[] = [0];
	const playhead = roll.playheadTick;
	if (playhead !== null && playhead !== undefined && Number.isFinite(playhead)) {
		candidates.push(Math.round(playhead));
	}
	for (const clip of clipsOf(roll)) {
		if (clip.id === ignoreId) continue;
		candidates.push(clip.start, clipEnd(clip));
	}
	let best = tick;
	let bestDistance = SNAP_TICKS;
	for (const candidate of candidates) {
		const distance = Math.abs(candidate - tick);
		if (distance < bestDistance) {
			bestDistance = distance;
			best = candidate;
		}
	}
	return Math.round(best);
}

export function laneIndexOf(lanes: readonly { id?: string }[] | undefined, laneId: string): number {
	const list = lanes ?? [];
	for (let index = 0; index < list.length; index++) {
		if (String(list[index]?.id) === laneId) return index;
	}
	const numeric = Number(laneId);
	if (Number.isInteger(numeric) && numeric >= 0 && numeric < list.length) return numeric;
	return -1;
}

export function lyricLength(roll: Roll, clip: LyricClip): number {
	const duration = typeof clip.duration === 'number' && Number.isFinite(clip.duration) && clip.duration >= 1
		? Math.round(clip.duration)
		: (roll.DEFAULT_LYRIC_DURATION || 4);
	return Math.max(1, duration);
}

/** 「添加音轨」行贴住片段绘画区底边 (legacy 的 26px 固定入口). */
export function addRowTop(layout: SegmentLayout): number {
	return Math.max(layout.areaTop, layout.bottomLimit - ADD_ROW_H);
}

// ============ 片段与选中 ============
export function clipsOf(roll: Roll): readonly SegmentClip[] {
	return stateOf(roll).scene?.clips ?? [];
}

export function clipOf(roll: Roll, id: number): SegmentClip | null {
	const scene = stateOf(roll).scene;
	if (!scene) return null;
	for (const clip of scene.clips) {
		if (clip.id === id) return clip;
	}
	return null;
}

export function selectedClips(roll: Roll): SegmentClip[] {
	const ids = stateOf(roll).selectedIds;
	return clipsOf(roll).filter((clip) => ids.includes(clip.id));
}

export function selectionOf(roll: Roll): number[] {
	return stateOf(roll).selectedIds;
}

export function setSelection(roll: Roll, ids: number[], additive: boolean): void {
	const state = stateOf(roll);
	state.selectedIds = ids;
	roll._fullRedrawNeeded = true;
	roll.requestRender();
	intentsOf(roll).onSegmentSelect?.(ids.slice(), additive);
}

export function isSelected(roll: Roll, id: number): boolean {
	return stateOf(roll).selectedIds.includes(id);
}
