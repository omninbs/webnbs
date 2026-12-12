/**
 * The 片段 (segment) timeline: lanes of clips, their chrome, and every gesture over them.
 *
 * This is the legacy segment editor split into a paint pass and a pointer pass over the same
 * geometry, with the document taken from `@/core/segments` instead of a mutable global. The scene
 * is a value the caller hands in with `setSegmentScene` and every edit leaves through
 * `SegmentIntents`; this module owns only what a canvas owns — the selection, the drag preview, the
 * marquee, the lane-header chrome and the thumbnail cache. Nothing here writes a clip, a lane or the
 * song, so a gesture can be replayed against a scene the caller still owns.
 *
 * `installSegmentEditor` binds the pointer and keyboard listeners the legacy `_segBindEvents` and
 * `setSegmentsEditMode` bound, and patches the instance so the segment view paints even before the
 * shell wires `Roll._renderSegmentEditor`. The numbers — row padding, the 7px trim edge, the 3.5
 * tick snap, the lane radius and the palette — are the legacy editor's, read through `SEG_THEME`.
 */

import {
	DEFAULT_LANE_HEIGHT,
	clipAt,
	clipEnd,
	copyClip,
	laneColorAt,
	type SegmentClip,
	type SegmentClipboard,
	type SegmentEdge,
	type SegmentLane,
	type SegmentScene,
} from '@/core/segments';
import { INSTRUMENT_COLORS, SEG_THEME, multiplyColor, segPhysicalPitch } from './config';
import { paintProgressBar, paintTimeline } from './paint-grid';
import type { LyricClip } from './view';
import type { Roll } from './roll';

// ============ 模块增补 ============
declare module './interactions' {
	/** 片段视图的意图并入同一张表, 应用层只需要一个 `setRollIntents`. */
	interface RollIntents extends SegmentIntents {}
}

// ============ 常量 ============
/** 片段块与轨道行上下边之间的内边距 (px), 与 legacy 的 `+5 / -10` 相同. */
const ROW_PAD = 5;
/** 片段块左右边缘的裁剪热区 (px). */
const EDGE_PX = 7;
/** 拖动判定的起点阈值 (px), 低于它仍算一次点击. */
const DRAG_START_PX = 3;
/** 吸附阈值 (tick): 片段端点或播放头落在这个范围内就吸附过去. */
const SNAP_TICKS = 3.5;
/** 块圆角半径 (px). */
const BLOCK_RADIUS = 4;
/** 选中端点手柄宽与最小画出手柄的块宽 (px). */
const HANDLE_W = 3;
const HANDLE_MIN_W = 18;
/** 轨道头内边距 (px), 与 legacy 侧边板的 4px 6px 对应. */
const HEADER_PAD = 6;
/** 轨道名 / 色块的横向起点与标题行中心 (相对行顶, px). */
const LANE_NAME_X = 22;
const LANE_TITLE_Y = 12;
/** 音量旋钮中心 (相对行顶) 与半径; 电平条与数值的位置. */
const LANE_VOL_Y = 35;
const KNOB_R = 12;
const METER_X = 36;
const METER_H = 5;
/** 静音/独奏圆点半径 (legacy 15px 圆). */
const MUTE_R = 7.5;
/** legacy 片段模式的强调色 (旋钮弧 / 高亮). */
const SEG_ACCENT = '#4cc2ff';
/** 轨道列表底部固定的「+ 添加音轨」行高 (px). */
const ADD_ROW_H = 26;
/** 轨道头拖拽排序的起始阈值 (px). */
const LANE_DRAG_PX = 4;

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
interface LaneModel {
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
interface SegmentLayout {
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
interface SegmentDrag {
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
interface SegmentPreview {
	id: number;
	start: number;
	length: number;
	lane: number;
}

/** 框选矩形 (屏幕坐标) 与按下时已有的选中集合. */
interface SegmentMarquee {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
	baseIds: number[];
}

/** 歌词块的拖动状态; 只改预览, 提交才交给应用层. */
interface LyricDrag {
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
interface LanePress {
	index: number;
	x: number;
	y: number;
}

/** 轨道排序拖动: 源行与当前落点行. */
interface LaneDrag {
	from: number;
	to: number;
	moved: boolean;
}

/** 缩略图缓存项: 缓存键 + 离屏画布. */
interface ThumbEntry {
	key: string;
	canvas: HTMLCanvasElement;
}

/** 命中结果: 片段块 / 歌词块 / 轨道头 / 「添加音轨」行. */
type SegmentHit =
	| { type: 'clip'; clip: SegmentClip; zone: SegmentZone; x0: number; x1: number }
	| { type: 'lyric'; clip: LyricClip; zone: SegmentZone; x0: number; x1: number }
	| { type: 'lane'; lane: number; zone: 'body' | 'mute' }
	| { type: 'add' };

/** 一个 roll 的片段视图状态: 场景引用、意图、选中集合与剪贴板. */
interface SegmentEditorState {
	installed: boolean;
	scene: SegmentScene | null;
	intents: SegmentIntents | null;
	selectedIds: number[];
	clipboard: SegmentClipboard | null;
	pressed: boolean;
	seekDrag: boolean;
	lanePress: LanePress | null;
	laneDrag: LaneDrag | null;
	nameInput: HTMLInputElement | null;
	/** 上次同步进视图行的场景行高, 用来区分「应用层改了行高」与「用户用 Alt+滚轮缩放了行高」. */
	sceneHeights: Map<string, number>;
	disposers: Array<() => void>;
}

// ============ 模块状态 ============
const editors = new WeakMap<Roll, SegmentEditorState>();

function stateOf(roll: Roll): SegmentEditorState {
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
function intentsOf(roll: Roll): SegmentIntents {
	const state = stateOf(roll);
	const shared: SegmentIntents = roll._intents ?? {};
	return state.intents ? { ...shared, ...state.intents } : shared;
}

function readOnly(roll: Roll): boolean {
	if (roll.readOnly) return true;
	return intentsOf(roll).isReadOnly?.() === true;
}

// ---- roll 上的瞬时字段: 类型收窄到本模块的形状 ----
function dragOf(roll: Roll): SegmentDrag | null {
	return (roll._segDrag ?? null) as unknown as SegmentDrag | null;
}

function setDrag(roll: Roll, drag: SegmentDrag | null): void {
	roll._segDrag = drag as unknown as Record<string, unknown> | null;
}

function lyricDragOf(roll: Roll): LyricDrag | null {
	return (roll._segLyricDrag ?? null) as unknown as LyricDrag | null;
}

function setLyricDrag(roll: Roll, drag: LyricDrag | null): void {
	roll._segLyricDrag = drag as unknown as Record<string, unknown> | null;
}

function marqueeOf(roll: Roll): SegmentMarquee | null {
	return (roll._segMarquee ?? null) as unknown as SegmentMarquee | null;
}

function setMarquee(roll: Roll, marquee: SegmentMarquee | null): void {
	roll._segMarquee = marquee as unknown as Record<string, unknown> | null;
}

function previewOf(roll: Roll): SegmentPreview | null {
	return (roll._segmentPreview ?? null) as unknown as SegmentPreview | null;
}

function setPreview(roll: Roll, preview: SegmentPreview | null): void {
	roll._segmentPreview = preview as unknown as Record<string, unknown> | null;
}

function thumbCache(roll: Roll): Record<string, ThumbEntry> {
	return roll._segThumbCache as unknown as Record<string, ThumbEntry>;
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
function laneModels(roll: Roll): LaneModel[] {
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

function layoutOf(roll: Roll): SegmentLayout {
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

function laneAt(layout: SegmentLayout, y: number): number {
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
function renderOrder(clips: readonly SegmentClip[]): SegmentClip[] {
	return [...clips].sort((a, b) => a.lane - b.lane || a.start - b.start || a.id - b.id);
}

function clipsOf(roll: Roll): readonly SegmentClip[] {
	return stateOf(roll).scene?.clips ?? [];
}

function clipOf(roll: Roll, id: number): SegmentClip | null {
	const scene = stateOf(roll).scene;
	if (!scene) return null;
	for (const clip of scene.clips) {
		if (clip.id === id) return clip;
	}
	return null;
}

function selectedClips(roll: Roll): SegmentClip[] {
	const ids = stateOf(roll).selectedIds;
	return clipsOf(roll).filter((clip) => ids.includes(clip.id));
}

function selectionOf(roll: Roll): number[] {
	return stateOf(roll).selectedIds;
}

function setSelection(roll: Roll, ids: number[], additive: boolean): void {
	const state = stateOf(roll);
	state.selectedIds = ids;
	roll._fullRedrawNeeded = true;
	roll.requestRender();
	intentsOf(roll).onSegmentSelect?.(ids.slice(), additive);
}

function isSelected(roll: Roll, id: number): boolean {
	return stateOf(roll).selectedIds.includes(id);
}

/** 吸附候选: 0、播放头与其它片段的两个端点, 阈值内取最近. */
function snapTick(roll: Roll, tick: number, ignoreId: number): number {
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

// ============ 绘制: 小工具 ============
function roundRect(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	radius: number,
): void {
	const r = Math.min(radius, Math.max(1, Math.min(w, h) / 2));
	ctx.beginPath();
	ctx.moveTo(x + r, y);
	ctx.lineTo(x + w - r, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + r);
	ctx.lineTo(x + w, y + h - r);
	ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
	ctx.lineTo(x + r, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - r);
	ctx.lineTo(x, y + r);
	ctx.quadraticCurveTo(x, y, x + r, y);
	ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
	if (ctx.measureText(text).width <= maxWidth) return text;
	let low = 0;
	let high = text.length;
	while (low < high) {
		const mid = Math.ceil((low + high) / 2);
		if (ctx.measureText(text.slice(0, mid) + '…').width <= maxWidth) low = mid;
		else high = mid - 1;
	}
	return text.slice(0, low) + '…';
}

/** 宿主语言包 (没有时原样返回中文). */
function translate(text: string): string {
	const translator = (globalThis as { WebNBSI18n?: { translate?: (text: string) => string } })
		.WebNBSI18n?.translate;
	return translator ? translator(text) : text;
}

function backgroundActive(): boolean {
	return typeof document !== 'undefined' && (
		document.body.classList.contains('bg-active')
		|| document.body.classList.contains('bg-video-active')
	);
}

// ============ 绘制: 音高范围 ============
/**
 * 缩略图的音高范围: 全曲固定映射, physical 模式按音色基音偏移后的物理音调.
 *
 * 先看 roll 的歌曲音符; 只喂了场景 (没有歌曲音符) 的宿主退回到片段材料本身.
 */
function ensureKeyRange(roll: Roll): void {
	if (!roll._segKeyDirty) return;
	const physical = roll.segmentPreviewMode === 'physical';
	let min = 999;
	let max = -1;
	const collect = (note: { key: number; instrument: number }): void => {
		const key = physical ? segPhysicalPitch(note) : note.key;
		if (!Number.isFinite(key)) return;
		if (key < min) min = key;
		if (key > max) max = key;
	};
	for (const note of roll.notes) collect(note);
	if (max < 0) {
		for (const clip of clipsOf(roll)) for (const note of clip.notes) collect(note);
	}
	roll._segKeyMin = max < 0 ? 0 : min;
	roll._segKeyMax = max < 0 ? 87 : max;
	roll._segKeyDirty = false;
}

// ============ 绘制: 片段缩略图 ============
/**
 * 片段块内的音符缩略图: 逐音符绘制缓存在离屏画布上, 每帧只贴一张图.
 *
 * 缓存键包含块尺寸、预览模式、片段跨度、音高范围与音符数, 所以换缩放级别或换片段都不会把上一
 * 帧的图贴错位置; `allowStale` (缩放/拖动中) 尺寸变了也拉伸旧图, 避免闪白.
 */
function drawThumb(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	clip: SegmentClip,
	x0: number,
	x1: number,
	top: number,
	height: number,
	allowStale: boolean,
): void {
	if (clip.notes.length === 0) return;
	const wpx = x1 - x0;
	if (wpx < 1 || height < 4) return;
	const dw = Math.max(1, Math.round(wpx));
	const dh = Math.max(1, Math.round(height));
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	const mode = roll.segmentPreviewMode;
	const key = dw + 'x' + dh + '|' + mode
		+ '|' + clip.start + '-' + clipEnd(clip)
		+ '|' + roll._segKeyMin + '|' + roll._segKeyMax + '|' + clip.notes.length
		+ '|dpr' + dpr;
	const cache = thumbCache(roll);
	const id = String(clip.id);
	const entry = cache[id];
	const stale = !entry || entry.key !== key;
	if (stale) {
		if (allowStale) {
			if (!entry) return;
		} else {
			const canvas = entry ? entry.canvas : document.createElement('canvas');
			canvas.width = Math.max(1, Math.round(dw * dpr));
			canvas.height = Math.max(1, Math.round(dh * dpr));
			const thumbCtx = canvas.getContext('2d');
			if (!thumbCtx) return;
			thumbCtx.setTransform(1, 0, 0, 1, 0, 0);
			thumbCtx.clearRect(0, 0, canvas.width, canvas.height);
			thumbCtx.imageSmoothingEnabled = false;
			paintThumb(roll, thumbCtx, clip, dw, dh, dpr);
			cache[id] = { key, canvas };
		}
	}
	const target = cache[id];
	if (!target) return;
	const previousSmoothing = ctx.imageSmoothingEnabled;
	ctx.imageSmoothingEnabled = allowStale && stale;
	ctx.drawImage(target.canvas, Math.round(x0), Math.round(top), dw, dh);
	ctx.imageSmoothingEnabled = previousSmoothing;
}

/** 缩略图实际绘制: 坐标是设备像素, 每个音符矩形取整落在像素网格上. */
function paintThumb(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	clip: SegmentClip,
	wpx: number,
	height: number,
	scale: number,
): void {
	const notes = clip.notes;
	const s = scale > 0 ? scale : 1;
	const span = Math.max(1, clip.length);
	const devW = wpx * s;
	const devH = height * s;
	const minKey = roll._segKeyMin !== undefined ? roll._segKeyMin : 0;
	const maxKey = roll._segKeyMax !== undefined ? roll._segKeyMax : 87;
	const spanKey = Math.max(1, maxKey - minKey);
	const padY = 3 * s;
	const available = Math.max(2, devH - padY * 2);
	const barH = Math.max(1, Math.min(3 * s, available * 0.10));
	const mode = roll.segmentPreviewMode;
	const useTrack = mode === 'track';
	const usePhysical = mode === 'physical';
	let minLayer = Number.POSITIVE_INFINITY;
	let maxLayer = Number.NEGATIVE_INFINITY;
	if (useTrack) {
		for (const note of notes) {
			const layer = Number.isFinite(note.layer) ? note.layer : 0;
			if (layer < minLayer) minLayer = layer;
			if (layer > maxLayer) maxLayer = layer;
		}
		if (!Number.isFinite(minLayer)) {
			minLayer = 0;
			maxLayer = 0;
		}
	}
	const spanLayer = Math.max(1, maxLayer - minLayer);
	const muteRel = roll._segmentMuteRel as unknown as Record<string, boolean> | null;
	ctx.save();
	ctx.beginPath();
	ctx.rect(s, s, Math.max(2, devW - 2 * s), Math.max(1, devH - 2 * s));
	ctx.clip();
	const noteW = Math.max(1, devW / span);
	const barSpan = available - barH;
	for (const note of notes) {
		const layer = Number.isFinite(note.layer) ? note.layer : 0;
		const rx = (note.offset / span) * devW;
		const pitch = usePhysical ? segPhysicalPitch(note) : note.key;
		const ry = useTrack
			? padY + ((layer - minLayer) / spanLayer) * barSpan
			: padY + (1 - (pitch - minKey) / spanKey) * barSpan;
		const qx0 = Math.round(rx);
		const qx1 = Math.max(qx0 + 1, Math.round(rx + noteW));
		const qh = Math.max(1, Math.round(barH));
		const velocity = Number.isFinite(note.velocity) ? note.velocity : 100;
		ctx.globalAlpha = 0.45 + 0.55 * Math.max(0, Math.min(1, velocity / 100));
		if (muteRel && muteRel[clip.lane + ':' + layer]) ctx.globalAlpha *= 0.26;
		ctx.fillStyle = INSTRUMENT_COLORS[((note.instrument % INSTRUMENT_COLORS.length)
			+ INSTRUMENT_COLORS.length) % INSTRUMENT_COLORS.length];
		ctx.fillRect(qx0, Math.round(ry), qx1 - qx0, qh);
	}
	ctx.restore();
}

// ============ 绘制: 片段块 ============
/** 一个片段块: 轨道色底、缩略图、边框、左侧色条、名称条与选中手柄. */
function drawBlock(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	clip: SegmentClip,
	layout: SegmentLayout,
	staleThumb: boolean,
	soloActive: boolean,
): void {
	const lane = layout.lanes[clip.lane];
	if (!lane) return;
	const x0 = roll._tickToScreen(clip.start);
	const x1 = roll._tickToScreen(clipEnd(clip));
	if (x1 < layout.panelWidth || x0 > roll.displayWidth) return;
	const top = (layout.tops[clip.lane] ?? layout.areaTop) + ROW_PAD;
	const height = lane.height - ROW_PAD * 2;
	if (height < 6) return;
	const selected = isSelected(roll, clip.id);
	const muted = lane.muted || (soloActive && !lane.solo);
	const hover = hoverZoneOf(roll, clip.id);
	const width = Math.max(3, x1 - x0);
	ctx.save();
	if (muted) ctx.globalAlpha = 0.5;
	ctx.fillStyle = selected ? multiplyColor(lane.color, 0.55) : multiplyColor(lane.color, 0.38);
	roundRect(ctx, x0, top, width, height, BLOCK_RADIUS);
	ctx.fill();
	drawThumb(roll, ctx, clip, x0, x1, top, height, staleThumb);
	ctx.strokeStyle = selected || hover !== null ? SEG_THEME.blockBorderSelected : SEG_THEME.blockBorder;
	ctx.lineWidth = selected ? 2 : (hover !== null ? 1.6 : 1.25);
	roundRect(ctx, x0 + 0.5, top + 0.5, Math.max(2, width - 1), height - 1, BLOCK_RADIUS);
	ctx.stroke();
	if (x1 - x0 > 10) {
		ctx.fillStyle = lane.color;
		roundRect(ctx, x0 + 1, top + 2, 3, Math.max(2, height - 4), 2);
		ctx.fill();
	}
	if (height >= 34) drawBlockLabel(roll, ctx, clip, x0, x1, top, height);
	if ((selected || hover !== null) && x1 - x0 > HANDLE_MIN_W) {
		ctx.fillStyle = 'rgba(255,255,255,0.92)';
		ctx.fillRect(x0 + 2, top + 3, HANDLE_W, height - 6);
		ctx.fillRect(x1 - 5, top + 3, HANDLE_W, height - 6);
	}
	ctx.restore();
}

/** 块上的名称条: 名称 + 长度, 贴着可见区裁剪并按宽度省略. */
function drawBlockLabel(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	clip: SegmentClip,
	x0: number,
	x1: number,
	top: number,
	height: number,
): void {
	const padX = 4;
	const clipLeft = roll.getSegmentPanelWidth() + 2;
	const clipRight = roll.displayWidth - 2;
	const textLeft = Math.max(x0 + 2 + padX, clipLeft);
	const textRight = Math.min(x1 - 2, clipRight);
	const labelMaxW = textRight - textLeft - padX;
	if (labelMaxW < 8) return;
	ctx.save();
	ctx.beginPath();
	ctx.rect(textLeft - padX, top, Math.max(0, textRight - (textLeft - padX)), height);
	ctx.clip();
	ctx.font = '11px "Segoe UI", sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	const full = (clip.name || translate('片段')) + '  ' + Math.max(1, clip.length) + 't';
	const label = fitText(ctx, full, labelMaxW);
	const textW = ctx.measureText(label).width + padX * 2;
	ctx.fillStyle = SEG_THEME.chip;
	roundRect(ctx, textLeft - padX, top + 4, textW, 15, 4);
	ctx.fill();
	ctx.fillStyle = SEG_THEME.text;
	ctx.fillText(label, textLeft, top + 12);
	ctx.restore();
}

// ============ 绘制: 特殊轨道 (歌词 / 音频镜像行) ============
function drawSpecialLanes(roll: Roll, ctx: CanvasRenderingContext2D, layout: SegmentLayout): void {
	const cellW = roll._cfg.cellW * roll._zoomX();
	const width = roll.displayWidth;
	for (let index = 0; index < layout.lanes.length; index++) {
		const lane = layout.lanes[index];
		const special = lane.special;
		if (!special) continue;
		const top = layout.tops[index] ?? layout.areaTop;
		if (top + lane.height < layout.areaTop || top > layout.bottomLimit) continue;
		const blockTop = top + ROW_PAD;
		const height = lane.height - ROW_PAD * 2;
		ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
		ctx.fillRect(layout.panelWidth, top, Math.max(0, width - layout.panelWidth),
			Math.min(lane.height, Math.max(0, layout.bottomLimit - top)));
		ctx.save();
		ctx.beginPath();
		ctx.rect(layout.panelWidth, layout.areaTop, Math.max(0, width - layout.panelWidth),
			Math.max(0, layout.bottomLimit - layout.areaTop));
		ctx.clip();
		const row = { layout, width, top: blockTop, height, cellW };
		if (special.kind === 'audio') drawAudioRow(roll, ctx, row, special.laneId);
		else drawLyricRow(roll, ctx, row, special.laneId);
		drawSyncBadge(ctx, top, width);
		ctx.restore();
	}
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
}

/** 一条镜像行的绘制参数. */
interface SpecialRow {
	layout: SegmentLayout;
	width: number;
	top: number;
	height: number;
	cellW: number;
}

/** 音频镜像行: 中性青灰只读块 + 名称 (波形聚合属于音频轨, 这里只画范围). */
function drawAudioRow(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	row: SpecialRow,
	laneId: string,
): void {
	if (row.height < 4) return;
	const laneIndex = laneIndexOf(roll.audioLanes, laneId);
	if (laneIndex < 0) return;
	for (const clip of roll.audioClips ?? []) {
		if ((clip.lane || 0) !== laneIndex) continue;
		const x0 = roll._tickToScreen(clip.tick);
		const width = Math.max(3, row.cellW * Math.max(1, clip.dur));
		if (x0 + width < row.layout.panelWidth || x0 > row.width) continue;
		ctx.fillStyle = 'rgba(86,122,132,0.18)';
		roundRect(ctx, x0, row.top, width, row.height, BLOCK_RADIUS);
		ctx.fill();
		ctx.strokeStyle = 'rgba(140,180,190,0.42)';
		ctx.lineWidth = 1;
		roundRect(ctx, x0 + 0.5, row.top + 0.5, Math.max(2, width - 1), row.height - 1, BLOCK_RADIUS);
		ctx.stroke();
		ctx.strokeStyle = 'rgba(198,232,248,0.55)';
		ctx.beginPath();
		ctx.moveTo(x0 + 2, row.top + row.height / 2);
		ctx.lineTo(x0 + Math.max(2, width - 2), row.top + row.height / 2);
		ctx.stroke();
		drawRowLabel(ctx, row, String(clip.name || ''), x0, x0 + width,
			'10px "Segoe UI", sans-serif', 'rgba(236,246,248,0.92)');
	}
}

/** 歌词镜像行: 米黄可编辑块, 拖动预览按拖动状态绘制. */
function drawLyricRow(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	row: SpecialRow,
	laneId: string,
): void {
	if (row.height < 4) return;
	const laneIndex = laneIndexOf(roll.lyricLanes, laneId);
	if (laneIndex < 0) return;
	const drag = lyricDragOf(roll);
	for (const clip of roll.lyricTicks ?? []) {
		if ((clip.lane || 0) !== laneIndex) continue;
		const live = drag && drag.id === clip.id && drag.moved ? drag : null;
		const highlighted = live !== null || hoverLyricId(roll) === clip.id;
		const x0 = roll._tickToScreen(live ? live.tick : clip.tick);
		const width = Math.max(3, row.cellW * (live ? live.length : lyricLength(roll, clip)));
		if (x0 + width < row.layout.panelWidth || x0 > row.width) continue;
		ctx.fillStyle = 'rgba(222, 196, 143, 0.72)';
		roundRect(ctx, x0, row.top, width, row.height, BLOCK_RADIUS);
		ctx.fill();
		ctx.strokeStyle = highlighted ? 'rgba(255,255,255,0.95)' : 'rgba(0,0,0,0.3)';
		ctx.lineWidth = highlighted ? 1.5 : 1;
		roundRect(ctx, x0 + 0.5, row.top + 0.5, Math.max(2, width - 1), row.height - 1, BLOCK_RADIUS);
		ctx.stroke();
		drawRowLabel(ctx, row, String(clip.text || ''), x0, x0 + width,
			'10px "Segoe UI", sans-serif', '#3a2f1d');
	}
}

function drawRowLabel(
	ctx: CanvasRenderingContext2D,
	row: SpecialRow,
	text: string,
	x0: number,
	x1: number,
	font: string,
	color: string,
): void {
	const left = Math.max(x0 + 5, row.layout.panelWidth + 2);
	const right = Math.min(x1, row.width - 2);
	const visible = right - left;
	if (visible <= 18 || !text) return;
	ctx.save();
	ctx.beginPath();
	ctx.rect(left, row.top, visible, row.height);
	ctx.clip();
	ctx.font = font;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = color;
	ctx.fillText(fitText(ctx, text, visible - 2), left, row.top + row.height / 2);
	ctx.restore();
}

/** 特殊行右上角的「同步」角标. */
function drawSyncBadge(ctx: CanvasRenderingContext2D, top: number, width: number): void {
	ctx.font = 'bold 9px "Segoe UI", sans-serif';
	ctx.textAlign = 'right';
	ctx.textBaseline = 'top';
	ctx.fillStyle = 'rgba(109, 200, 220, 0.85)';
	ctx.fillText(translate('同步'), width - 6, top + 3);
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
}

function laneIndexOf(lanes: readonly { id?: string }[] | undefined, laneId: string): number {
	const list = lanes ?? [];
	for (let index = 0; index < list.length; index++) {
		if (String(list[index]?.id) === laneId) return index;
	}
	const numeric = Number(laneId);
	if (Number.isInteger(numeric) && numeric >= 0 && numeric < list.length) return numeric;
	return -1;
}

function lyricLength(roll: Roll, clip: LyricClip): number {
	const duration = typeof clip.duration === 'number' && Number.isFinite(clip.duration) && clip.duration >= 1
		? Math.round(clip.duration)
		: (roll.DEFAULT_LYRIC_DURATION || 4);
	return Math.max(1, duration);
}

// ============ 绘制: 轨道头 ============
/**
 * 轨道侧边板: 与 legacy 的 `renderSegmentSidePanel()` 同一套几何和配色.
 *
 * 每行 52px: 第一行是色块 + `轨道 N` + 右侧静音圆点, 第二行是音量旋钮 + 电平条 + 数值;
 * 底部固定一条「+ 添加音轨」入口 (26px), 不随轨道滚动. 侧栏底色由本函数铺在画布上,
 * 与 NBS 音轨栏共用同一透明度.
 */
function drawLaneHeaders(roll: Roll, ctx: CanvasRenderingContext2D, layout: SegmentLayout): void {
	const state = stateOf(roll);
	const pw = layout.panelWidth;
	const alpha = typeof roll.trackPanelAlpha === 'number' ? roll.trackPanelAlpha : 1;
	const panelH = Math.max(0, layout.bottomLimit - layout.areaTop);
	ctx.fillStyle = 'rgba(16, 19, 23, ' + alpha + ')';
	ctx.fillRect(0, layout.areaTop, pw, panelH);
	ctx.fillStyle = SEG_THEME.divider;
	ctx.fillRect(pw - 1, layout.areaTop, 1, panelH);

	const addTop = addRowTop(layout);
	const rowsBottom = Math.max(layout.areaTop, Math.min(layout.bottomLimit, addTop));
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, layout.areaTop, pw, Math.max(0, rowsBottom - layout.areaTop));
	ctx.clip();
	const hover = hoverLaneOf(roll);
	for (let index = 0; index < layout.lanes.length; index++) {
		const lane = layout.lanes[index];
		const top = layout.tops[index] ?? layout.areaTop;
		const bottom = top + lane.height;
		if (bottom <= layout.areaTop || top >= rowsBottom) continue;
		if (state.laneDrag && state.laneDrag.moved && state.laneDrag.to === index) {
			ctx.fillStyle = SEG_THEME.accentSoft;
			ctx.fillRect(0, top, pw, lane.height);
		} else if (hover === index) {
			ctx.fillStyle = 'rgba(255,255,255,0.05)';
			ctx.fillRect(0, top, pw, lane.height);
		}
		drawLaneRow(ctx, lane, index, top, pw);
		ctx.fillStyle = SEG_THEME.divider;
		ctx.fillRect(0, Math.round(bottom) - 1, pw, 1);
	}
	ctx.restore();
	drawAddLaneRow(roll, ctx, layout);
	drawLaneDropLine(ctx, layout, state.laneDrag);
}

/** 一条轨道行: 色块 / 名称 / 静音圆点, 以及音量旋钮 / 电平条 / 数值. */
function drawLaneRow(
	ctx: CanvasRenderingContext2D,
	lane: LaneModel,
	index: number,
	top: number,
	panelWidth: number,
): void {
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, top, panelWidth, lane.height);
	ctx.clip();
	const titleY = top + LANE_TITLE_Y;
	// 色块 (legacy .seg-lane-color: 10x10, 圆角 3, 内描边)
	roundRect(ctx, HEADER_PAD, titleY - 5, 10, 10, 3);
	ctx.fillStyle = lane.color;
	ctx.fill();
	ctx.strokeStyle = 'rgba(255,255,255,0.22)';
	ctx.lineWidth = 1;
	ctx.stroke();

	// 名称: 默认 `轨道 N`, 与 legacy 的 `ln.name || '轨道 ' + (i+1)` 相同
	ctx.font = '600 11px "Segoe UI", "Microsoft YaHei", sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = lane.muted ? SEG_THEME.textDim : SEG_THEME.text;
	const name = lane.special
		? specialLaneLabel(lane)
		: (lane.name || translate('轨道') + ' ' + (index + 1));
	const nameRight = lane.special ? panelWidth - 44 : panelWidth - HEADER_PAD - MUTE_R * 2 - 4;
	ctx.fillText(fitText(ctx, name, Math.max(0, nameRight - LANE_NAME_X)), LANE_NAME_X, titleY);

	if (lane.special) {
		drawLaneSyncTag(ctx, panelWidth, titleY);
	} else {
		drawLaneMute(ctx, lane, panelWidth - 15, titleY - 1);
	}
	drawLaneKnob(ctx, HEADER_PAD + KNOB_R, top + LANE_VOL_Y, lane.volume);
	drawLaneMeter(ctx, METER_X, top + LANE_VOL_Y - METER_H / 2, panelWidth - 34 - METER_X);
	ctx.font = '10px "Segoe UI", sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = SEG_THEME.textFaint;
	ctx.fillText(String(Math.round(lane.volume)), panelWidth - 28, top + LANE_VOL_Y + 0.5);
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
	ctx.restore();
}

/** 特殊轨道 (歌词/音频) 的显示名, 与 legacy 的 `🔒 歌词轨道 · 名称` 一致. */
function specialLaneLabel(lane: LaneModel): string {
	const kind = lane.special?.kind === 'audio' ? translate('音频轨道') : translate('歌词轨道');
	return lane.name ? '🔒 ' + kind + ' · ' + lane.name : '🔒 ' + kind;
}

/** 静音/独奏合并圆点: 亮绿 = 发声, 暗 + 红边 = 静音, 金圈 = 独奏, 虚线 = 部分静音. */
function drawLaneMute(
	ctx: CanvasRenderingContext2D,
	lane: LaneModel,
	cx: number,
	cy: number,
): void {
	ctx.save();
	if (lane.muted) {
		ctx.beginPath();
		ctx.arc(cx, cy, MUTE_R, 0, Math.PI * 2);
		ctx.fillStyle = 'rgba(255,255,255,0.05)';
		ctx.fill();
		ctx.strokeStyle = 'rgba(233,69,96,0.8)';
		ctx.lineWidth = 1;
		ctx.stroke();
	} else {
		ctx.beginPath();
		ctx.arc(cx, cy, MUTE_R, 0, Math.PI * 2);
		ctx.fillStyle = '#3ecf72';
		ctx.shadowColor = 'rgba(62,207,114,0.45)';
		ctx.shadowBlur = 4;
		ctx.fill();
		ctx.shadowBlur = 0;
		if (lane.solo) {
			ctx.strokeStyle = '#e9c445';
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.arc(cx, cy, MUTE_R + 2, 0, Math.PI * 2);
			ctx.stroke();
		}
	}
	if (lane.solo && lane.muted) {
		ctx.strokeStyle = '#e9c445';
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.arc(cx, cy, MUTE_R + 2, 0, Math.PI * 2);
		ctx.stroke();
	}
	ctx.restore();
}

/** 音量旋钮: 270° conic 弧 (从 225° 起) + 深色盘面 + 随音量旋转的指针. */
function drawLaneKnob(ctx: CanvasRenderingContext2D, cx: number, cy: number, rawVolume: number): void {
	const volume = Math.max(0, Math.min(100, Number.isFinite(rawVolume) ? rawVolume : 100));
	const start = 135 * Math.PI / 180;
	const sweep = volume * 2.7 * Math.PI / 180;
	ctx.save();
	// 盘面: 中心深色圆
	ctx.beginPath();
	ctx.arc(cx, cy, KNOB_R - 2.4, 0, Math.PI * 2);
	ctx.fillStyle = '#22272d';
	ctx.fill();
	// 轨道弧
	ctx.beginPath();
	ctx.arc(cx, cy, KNOB_R - 2.25, start, start + 270 * Math.PI / 180);
	ctx.strokeStyle = 'rgba(255,255,255,0.10)';
	ctx.lineWidth = 2.5;
	ctx.stroke();
	// 当前音量弧
	if (volume > 0) {
		ctx.beginPath();
		ctx.arc(cx, cy, KNOB_R - 2.25, start, start + sweep);
		ctx.strokeStyle = SEG_ACCENT;
		ctx.lineWidth = 2.5;
		ctx.stroke();
	}
	// 外侧细描边 (legacy 的 inset 0 0 0 1px)
	ctx.beginPath();
	ctx.arc(cx, cy, KNOB_R - 0.5, 0, Math.PI * 2);
	ctx.strokeStyle = 'rgba(255,255,255,0.16)';
	ctx.lineWidth = 1;
	ctx.stroke();
	// 指针: 12 点方向的短刻度, 按音量旋转 (-135° ~ +135°)
	ctx.translate(cx, cy);
	ctx.rotate((-135 + volume * 2.7) * Math.PI / 180);
	ctx.fillStyle = '#eaf7ff';
	ctx.shadowColor = 'rgba(0,0,0,0.6)';
	ctx.shadowBlur = 2;
	roundRect(ctx, -1, -(KNOB_R - 2.5), 2, 5.5, 1);
	ctx.fill();
	ctx.restore();
}

/** 电平条: 播放时才填充, 这里保留底槽与峰值标记 (与 legacy 侧栏同宽). */
function drawLaneMeter(ctx: CanvasRenderingContext2D, x: number, y: number, width: number): void {
	if (!(width > 4)) return;
	roundRect(ctx, x, y, width, METER_H, METER_H / 2);
	ctx.fillStyle = 'rgba(255,255,255,0.08)';
	ctx.fill();
	ctx.fillStyle = 'rgba(184,184,255,0.9)';
	roundRect(ctx, x, y, Math.min(2, width), METER_H, 1);
	ctx.fill();
}

function drawLaneSyncTag(ctx: CanvasRenderingContext2D, panelWidth: number, centerY: number): void {
	ctx.font = '9px "Segoe UI", sans-serif';
	ctx.textAlign = 'right';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = 'rgba(109, 200, 220, 0.85)';
	ctx.fillText(translate('同步'), panelWidth - HEADER_PAD, centerY);
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
}

/** 侧边板底部固定的「+ 添加音轨」行 (不随轨道滚动). */
function drawAddLaneRow(roll: Roll, ctx: CanvasRenderingContext2D, layout: SegmentLayout): void {
	const top = addRowTop(layout);
	if (top < layout.areaTop || top >= layout.bottomLimit) return;
	const hover = hoverIsAddRow(roll);
	ctx.fillStyle = hover ? 'rgba(76,194,255,0.14)' : 'rgba(22,27,32,0.98)';
	ctx.fillRect(0, top, layout.panelWidth, ADD_ROW_H);
	ctx.fillStyle = 'rgba(255,255,255,0.10)';
	ctx.fillRect(0, top, layout.panelWidth, 1);
	ctx.font = '11px "Segoe UI", sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = hover ? '#cfe9ff' : SEG_THEME.textDim;
	ctx.fillText('+ ' + translate('添加音轨'), HEADER_PAD, top + ADD_ROW_H / 2 + 0.5);
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
}

/** 「添加音轨」行贴住片段绘画区底边 (legacy 的 26px 固定入口). */
function addRowTop(layout: SegmentLayout): number {
	return Math.max(layout.areaTop, layout.bottomLimit - ADD_ROW_H);
}

/** 轨道排序的落点指示线. */
function drawLaneDropLine(
	ctx: CanvasRenderingContext2D,
	layout: SegmentLayout,
	drag: LaneDrag | null,
): void {
	if (!drag || !drag.moved) return;
	const top = drag.to >= drag.from
		? (layout.tops[drag.to] ?? layout.areaTop) + (layout.lanes[drag.to]?.height ?? 0)
		: (layout.tops[drag.to] ?? layout.areaTop);
	ctx.fillStyle = SEG_THEME.accent;
	ctx.fillRect(0, Math.round(top) - 1, layout.panelWidth, 2);
}

// ============ 绘制: 空状态与播放头 ============
function drawEmptyState(roll: Roll, ctx: CanvasRenderingContext2D, layout: SegmentLayout): void {
	const left = layout.panelWidth;
	const width = roll.displayWidth - left;
	const centerX = left + width / 2;
	const centerY = (layout.areaTop + layout.bottomLimit) / 2;
	ctx.save();
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	if (layout.lanes.length === 0) {
		ctx.font = '13px "Segoe UI", sans-serif';
		ctx.fillStyle = SEG_THEME.textDim;
		ctx.fillText(translate('还没有片段轨道'), centerX, centerY - 10);
		ctx.font = '11px "Segoe UI", sans-serif';
		ctx.fillStyle = SEG_THEME.textFaint;
		ctx.fillText(translate('点击左下角的「+ 添加音轨」添加一条轨道'), centerX, centerY + 12);
	} else if (clipsOf(roll).length === 0) {
		ctx.font = '12px "Segoe UI", sans-serif';
		ctx.fillStyle = SEG_THEME.textFaint;
		ctx.fillText(translate('暂无片段'), centerX, centerY);
	}
	ctx.restore();
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
}

/** 播放头: 主画布上的一条红线与顶端的三角 (覆盖层留给后续模块). */
function drawPlayhead(roll: Roll, ctx: CanvasRenderingContext2D): void {
	if (roll.playheadTick === null || roll.playheadTick === undefined) return;
	const tick = roll._getDisplayTick();
	if (!Number.isFinite(tick)) return;
	const x = roll._tickToScreen(tick);
	const left = roll.getSegmentPanelWidth();
	if (x < left || x > roll.displayWidth) return;
	const top = roll.timelineAtBottom ? roll._editAreaTop() : roll._baseTimelineHeight;
	const bottom = roll.timelineAtBottom ? roll._editAreaBottom() : roll.displayHeight;
	ctx.save();
	ctx.strokeStyle = '#e94560';
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(x, top);
	ctx.lineTo(x, bottom);
	ctx.stroke();
	ctx.strokeStyle = 'rgba(255, 100, 130, 0.4)';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(x - 1, top);
	ctx.lineTo(x - 1, bottom);
	ctx.stroke();
	ctx.fillStyle = '#e94560';
	ctx.beginPath();
	ctx.moveTo(x, top);
	if (roll.timelineAtBottom) {
		ctx.lineTo(x - 6, top + 8);
		ctx.lineTo(x + 6, top + 8);
	} else {
		ctx.lineTo(x - 6, top - 8);
		ctx.lineTo(x + 6, top - 8);
	}
	ctx.closePath();
	ctx.fill();
	ctx.restore();
}

// ============ 绘制入口 ============
/**
 * 片段视图的一帧.
 *
 * 顺序沿用 legacy: 底色 → 时间栏 → 轨道底色 → 片段与拖动预览 → 特殊行 → 框选 → 侧边板与轨道头
 * → 空状态 → 播放头. 只读 `roll` 与场景, 不写任何文档字段.
 */
export function renderSegmentEditor(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const w = roll.displayWidth;
	const h = roll.displayHeight;
	ensureKeyRange(roll);
	roll._segClampScroll();
	const bgActive = backgroundActive();
	ctx.clearRect(0, 0, w, h);
	const layout = layoutOf(roll);
	if (!bgActive) {
		ctx.fillStyle = SEG_THEME.bg;
		ctx.fillRect(0, 0, w, h);
		ctx.fillStyle = SEG_THEME.areaBg;
		ctx.fillRect(0, layout.areaTop, w, Math.max(0, layout.bottomLimit - layout.areaTop));
	}
	paintTimeline(roll, ctx);
	paintProgressBar(roll, ctx);
	drawLaneBands(roll, ctx, layout, bgActive);
	drawClips(roll, ctx, layout);
	drawMarquee(roll, ctx, layout);
	drawLaneHeaders(roll, ctx, layout);
	drawEmptyState(roll, ctx, layout);
	drawPlayhead(roll, ctx);
}

/** 轨道行底色与分隔线 (全宽, 片段区外由侧边板覆盖). */
function drawLaneBands(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	layout: SegmentLayout,
	bgActive: boolean,
): void {
	const laneEven = bgActive ? 'rgba(27,31,36,0.55)' : SEG_THEME.laneEven;
	const laneOdd = bgActive ? 'rgba(21,24,28,0.40)' : SEG_THEME.laneOdd;
	for (let index = 0; index < layout.lanes.length; index++) {
		const lane = layout.lanes[index];
		const top = layout.tops[index] ?? layout.areaTop;
		if (top + lane.height < layout.areaTop || top > layout.bottomLimit) continue;
		const band = Math.min(lane.height, Math.max(0, layout.bottomLimit - top));
		ctx.fillStyle = index % 2 === 0 ? laneEven : laneOdd;
		ctx.fillRect(0, top, roll.displayWidth, band);
		ctx.fillStyle = SEG_THEME.divider;
		ctx.fillRect(layout.panelWidth, top + band - 1,
			Math.max(0, roll.displayWidth - layout.panelWidth), 1);
	}
}

/** 片段区: 片段块、被拖动块之外的预览实体、特殊镜像行, 统一裁到面板右侧. */
function drawClips(roll: Roll, ctx: CanvasRenderingContext2D, layout: SegmentLayout): void {
	ctx.save();
	ctx.beginPath();
	ctx.rect(layout.panelWidth, layout.areaTop, Math.max(0, roll.displayWidth - layout.panelWidth),
		Math.max(0, layout.bottomLimit - layout.areaTop));
	ctx.clip();
	const staleThumb = roll._isZooming();
	const soloActive = layout.lanes.some((lane) => lane.solo);
	const drag = dragOf(roll);
	for (const clip of renderOrder(clipsOf(roll))) {
		if (drag && drag.moved && drag.id === clip.id) continue;
		drawBlock(roll, ctx, clip, layout, staleThumb, soloActive);
	}
	drawDragPreview(roll, ctx, layout, soloActive);
	drawSpecialLanes(roll, ctx, layout);
	ctx.restore();
}

/** 拖动/裁剪预览: 用与正式片段同一套颜色/圆角/标签画在预览位置. */
function drawDragPreview(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	layout: SegmentLayout,
	soloActive: boolean,
): void {
	const drag = dragOf(roll);
	if (!drag || !drag.moved) return;
	const source = clipOf(roll, drag.id);
	if (!source) return;
	const preview = previewOf(roll);
	const clip: SegmentClip = {
		...source,
		start: preview ? preview.start : drag.previewStart,
		length: preview ? preview.length : drag.previewLength,
		lane: preview ? preview.lane : drag.previewLane,
	};
	drawBlock(roll, ctx, clip, layout, true, soloActive);
}

/** 框选矩形. */
function drawMarquee(roll: Roll, ctx: CanvasRenderingContext2D, layout: SegmentLayout): void {
	const marquee = marqueeOf(roll);
	if (!marquee) return;
	const x0 = Math.min(marquee.x0, marquee.x1);
	const x1 = Math.max(marquee.x0, marquee.x1);
	const y0 = Math.min(marquee.y0, marquee.y1);
	const y1 = Math.max(marquee.y0, marquee.y1);
	ctx.save();
	ctx.beginPath();
	ctx.rect(layout.panelWidth, layout.areaTop, Math.max(0, roll.displayWidth - layout.panelWidth),
		Math.max(0, layout.bottomLimit - layout.areaTop));
	ctx.clip();
	ctx.fillStyle = SEG_THEME.accentSoft;
	ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
	ctx.strokeStyle = SEG_THEME.accentLine;
	ctx.lineWidth = 1;
	ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
	ctx.restore();
}

// ============ 命中测试 ============
function hoverZoneOf(roll: Roll, clipId: number): SegmentZone | null {
	const hover = roll._segHover as unknown as { type?: string; id?: number; zone?: SegmentZone } | null;
	if (!hover || hover.type !== 'clip' || hover.id !== clipId) return null;
	return hover.zone ?? 'move';
}

function hoverLaneOf(roll: Roll): number {
	const hover = roll._segHover as unknown as { type?: string; lane?: number } | null;
	if (!hover || hover.type !== 'lane') return -1;
	return hover.lane ?? -1;
}

function hoverLyricId(roll: Roll): string | null {
	const hover = roll._segHover as unknown as { type?: string; id?: string } | null;
	return hover?.type === 'lyric' && hover.id !== undefined ? hover.id : null;
}

function hoverIsAddRow(roll: Roll): boolean {
	const hover = roll._segHover as unknown as { type?: string } | null;
	return hover?.type === 'add';
}

function setHover(roll: Roll, hover: Record<string, unknown> | null): void {
	roll._segHover = hover;
}

/** 命中测试: 时间栏返回 null (归时间栏自己), 面板区返回轨道头, 其余按绘制顺序反向命中. */
function hitTest(roll: Roll, x: number, y: number): SegmentHit | null {
	const layout = layoutOf(roll);
	if (y < layout.areaTop) return null;
	if (x < layout.panelWidth) return hitPanel(layout, x, y);
	const lane = laneAt(layout, y);
	const model = layout.lanes[lane];
	if (!model) return null;
	const top = layout.tops[lane] ?? layout.areaTop;
	if (y < top + 4 || y > top + model.height - 4) return null;
	if (model.special) {
		if (model.special.kind === 'lyric') return hitLyric(roll, model.special.laneId, x);
		return null;
	}
	const ordered = renderOrder(clipsOf(roll));
	for (let index = ordered.length - 1; index >= 0; index--) {
		const clip = ordered[index];
		if (clip.lane !== lane) continue;
		const x0 = roll._tickToScreen(clip.start);
		const x1 = roll._tickToScreen(clipEnd(clip));
		if (x < x0 - EDGE_PX || x > x1 + EDGE_PX) continue;
		let zone: SegmentZone = 'move';
		if (x <= x0 + EDGE_PX) zone = 'start';
		else if (x >= x1 - EDGE_PX) zone = 'end';
		return { type: 'clip', clip, zone, x0, x1 };
	}
	return null;
}

/** 面板区的命中: 「添加音轨」行优先, 其次轨道头与其静音圆点. */
function hitPanel(layout: SegmentLayout, x: number, y: number): SegmentHit | null {
	const addTop = addRowTop(layout);
	if (y >= addTop) {
		return y < addTop + ADD_ROW_H && addTop >= layout.areaTop ? { type: 'add' } : null;
	}
	for (let index = 0; index < layout.lanes.length; index++) {
		const lane = layout.lanes[index];
		const top = layout.tops[index] ?? layout.areaTop;
		if (y < top || y >= top + lane.height) continue;
		if (!lane.special && hitLaneMute(layout.panelWidth, top, x, y)) {
			return { type: 'lane', lane: index, zone: 'mute' };
		}
		return { type: 'lane', lane: index, zone: 'body' };
	}
	return null;
}

/** 静音圆点命中: 以 legacy 15px 圆为热区. */
function hitLaneMute(panelWidth: number, top: number, x: number, y: number): boolean {
	const cx = panelWidth - 15;
	const cy = top + LANE_TITLE_Y - 1;
	return Math.abs(x - cx) <= MUTE_R && Math.abs(y - cy) <= MUTE_R;
}

/** 歌词块命中: 左右边缘改长度, 中间移动. */
function hitLyric(roll: Roll, laneId: string, x: number): SegmentHit | null {
	const laneIndex = laneIndexOf(roll.lyricLanes, laneId);
	if (laneIndex < 0) return null;
	const cellW = roll._cfg.cellW * roll._zoomX();
	const edge = 6;
	const clips = roll.lyricTicks ?? [];
	for (let index = clips.length - 1; index >= 0; index--) {
		const clip = clips[index];
		if ((clip.lane || 0) !== laneIndex) continue;
		const x0 = roll._tickToScreen(clip.tick);
		const x1 = x0 + Math.max(3, cellW * lyricLength(roll, clip));
		if (x < x0 - 2 || x > x1 + 2) continue;
		let zone: SegmentZone = 'move';
		if (x1 - x0 > edge * 2.2) {
			if (x - x0 <= edge) zone = 'start';
			else if (x1 - x <= edge) zone = 'end';
		}
		return { type: 'lyric', clip, zone, x0, x1 };
	}
	return null;
}

// ============ 安装 ============
/**
 * 装上片段视图: 绑定画布指针、右键、双击与窗口键盘, 并接管实例的片段绘制入口.
 *
 * 只挂一次; 所有监听都先看 `roll.segmentsEditMode`, 因此三种视图共用一张画布时互不干扰.
 * 指针处理器自建状态, 不写入 NBS 鼠标层的 `_mouseDown`, 那一层在片段模式已经让路.
 */
export function installSegmentEditor(roll: Roll): void {
	const state = stateOf(roll);
	if (state.installed) return;
	state.installed = true;
	roll._renderSegmentEditor = (): void => renderSegmentEditor(roll, roll.ctx);
	bindPointerEvents(roll, state);
}

function bindPointerEvents(roll: Roll, state: SegmentEditorState): void {
	const canvas = roll.canvas;
	const listen = <E extends Event>(
		target: EventTarget,
		type: string,
		handler: (event: E) => void,
		options?: AddEventListenerOptions,
	): void => {
		const listener = handler as unknown as EventListener;
		target.addEventListener(type, listener, options);
		state.disposers.push(() => target.removeEventListener(type, listener, options));
	};

	listen<MouseEvent>(canvas, 'mousedown', (event) => {
		const point = pointOf(roll, event);
		onMouseDown(roll, event, point.x, point.y);
	});
	listen<MouseEvent>(canvas, 'mousemove', (event) => {
		const point = pointOf(roll, event);
		onMouseMove(roll, point.x, point.y);
	});
	listen<MouseEvent>(window, 'mousemove', (event) => {
		if (!state.pressed || event.target === canvas) return;
		const point = pointOf(roll, event);
		onMouseMove(roll, point.x, point.y);
	});
	listen<MouseEvent>(canvas, 'mouseup', () => onMouseUp(roll));
	listen<MouseEvent>(window, 'mouseup', () => {
		if (!state.pressed) return;
		onMouseUp(roll);
	});
	listen<MouseEvent>(canvas, 'mouseleave', () => {
		if (roll.segmentsEditMode && !state.pressed) clearHover(roll);
	});
	listen<MouseEvent>(canvas, 'contextmenu', (event) => {
		const point = pointOf(roll, event);
		onContextMenu(roll, event, point.x, point.y);
	});
	listen<MouseEvent>(canvas, 'dblclick', (event) => {
		const point = pointOf(roll, event);
		onDoubleClick(roll, event, point.x, point.y);
	});
	listen<KeyboardEvent>(window, 'keydown', (event) => onKeyDown(roll, event));
}

function pointOf(roll: Roll, event: MouseEvent): { x: number; y: number } {
	const rect = roll.canvas.getBoundingClientRect();
	return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function clearHover(roll: Roll): void {
	if (!roll._segHover) return;
	setHover(roll, null);
	roll.canvas.style.cursor = 'default';
	roll.requestRender();
}

// ============ 指针: 按下 ============
function onMouseDown(roll: Roll, event: MouseEvent, x: number, y: number): void {
	if (!roll.segmentsEditMode) return;
	if (event.button !== 0) return;
	if (readOnly(roll)) return;
	const state = stateOf(roll);
	state.pressed = true;
	removeNameEditor(state);
	roll._lastMouseX = x;
	roll._lastMouseY = y;
	const layout = layoutOf(roll);
	if (y < layout.areaTop || y >= layout.bottomLimit) {
		pressTimeline(roll, x, y);
		return;
	}
	const hit = hitTest(roll, x, y);
	if (hit?.type === 'add') {
		intentsOf(roll).onSegmentLaneAdd?.();
		state.pressed = false;
		return;
	}
	if (hit?.type === 'lane') {
		pressLane(roll, hit, x, y);
		return;
	}
	if (hit?.type === 'lyric') {
		beginLyricDrag(roll, hit, x, y);
		event.preventDefault();
		return;
	}
	if (hit?.type === 'clip') {
		pressClip(roll, hit.clip, hit.zone, event, x, y);
		event.preventDefault();
		return;
	}
	pressBlank(roll, event, x, y);
	event.preventDefault();
}

/** 时间栏按下: 进度条翻页, 标尺跳转 (片段模式里 NBS 鼠标层已经让路). */
function pressTimeline(roll: Roll, x: number, y: number): void {
	const state = stateOf(roll);
	const zone = roll._timelineZoneAt(y);
	if (zone === 'progress') {
		roll._scrollFromSliderX(x, true);
		state.pressed = false;
		return;
	}
	if (zone === 'ruler' && x >= roll.getSegmentPanelWidth()) {
		state.seekDrag = true;
		seekToX(roll, x);
		return;
	}
	state.pressed = false;
}

/** 片段按下: 先定选中集合, 再把这次按下变成一次移动/裁剪. */
function pressClip(
	roll: Roll,
	clip: SegmentClip,
	zone: SegmentZone,
	event: MouseEvent,
	x: number,
	y: number,
): void {
	const multi = event.ctrlKey || event.metaKey || event.shiftKey;
	let ids = selectionOf(roll).slice();
	if (multi) ids = ids.includes(clip.id) ? ids.filter((id) => id !== clip.id) : [...ids, clip.id];
	else if (!ids.includes(clip.id)) ids = [clip.id];
	if (!sameIds(ids, selectionOf(roll))) setSelection(roll, ids, multi);
	setMarquee(roll, null);
	setDrag(roll, {
		id: clip.id,
		zone,
		startX: x,
		startY: y,
		grabOffset: x - roll._tickToScreen(clip.start),
		origStart: clip.start,
		origLength: clip.length,
		origLane: clip.lane,
		previewStart: clip.start,
		previewLength: clip.length,
		previewLane: clip.lane,
		moved: false,
	});
	setPreview(roll, null);
	roll.canvas.style.cursor = zone === 'move' ? 'grabbing' : 'ew-resize';
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/** 空白按下: Shift 拖出框选, 否则播放头跟手 (按住可连续拖动). */
function pressBlank(roll: Roll, event: MouseEvent, x: number, y: number): void {
	const state = stateOf(roll);
	setDrag(roll, null);
	setLyricDrag(roll, null);
	if (event.shiftKey) {
		setMarquee(roll, {
			x0: x,
			y0: y,
			x1: x,
			y1: y,
			baseIds: selectionOf(roll).slice(),
		});
	} else {
		setMarquee(roll, null);
		state.seekDrag = true;
		seekToX(roll, x);
	}
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

function sameIds(a: readonly number[], b: readonly number[]): boolean {
	if (a.length !== b.length) return false;
	for (let index = 0; index < a.length; index++) {
		if (a[index] !== b[index]) return false;
	}
	return true;
}

/** 轨道头按下: 静音圆点立即生效, 其余进入拖拽排序的待命状态. */
function pressLane(roll: Roll, hit: Extract<SegmentHit, { type: 'lane' }>, x: number, y: number): void {
	const state = stateOf(roll);
	const intents = intentsOf(roll);
	if (hit.zone === 'mute') return intents.onSegmentLaneToggleMute?.(hit.lane);
	const lane = layoutOf(roll).lanes[hit.lane];
	if (!lane || lane.special) {
		state.pressed = false;
		return;
	}
	state.lanePress = { index: hit.lane, x, y };
}

// ============ 指针: 移动 ============
function onMouseMove(roll: Roll, x: number, y: number): void {
	if (!roll.segmentsEditMode) return;
	const state = stateOf(roll);
	if (state.seekDrag) {
		seekToX(roll, x);
		return;
	}
	const marquee = marqueeOf(roll);
	if (marquee) {
		applyMarquee(roll, x, y);
		roll._updateEdgeAutoScroll(x, y, false);
		return;
	}
	if (state.lanePress) {
		updateLaneDrag(roll, y);
		return;
	}
	if (lyricDragOf(roll)) {
		applyLyricDrag(roll, x, y);
		return;
	}
	const drag = dragOf(roll);
	if (!drag) {
		updateHover(roll, x, y);
		return;
	}
	applyClipDrag(roll, x, y);
}

/** 悬停: 更新光标与悬停高亮, 让裁剪手柄在指针靠近时出现. */
function updateHover(roll: Roll, x: number, y: number): void {
	const hit = hitTest(roll, x, y);
	const cursor = cursorFor(hit);
	if (roll.canvas.style.cursor !== cursor) roll.canvas.style.cursor = cursor;
	let hover: Record<string, unknown> | null = null;
	if (hit?.type === 'clip') hover = { type: 'clip', id: hit.clip.id, zone: hit.zone };
	else if (hit?.type === 'lyric') hover = { type: 'lyric', id: hit.clip.id, zone: hit.zone };
	else if (hit?.type === 'lane') hover = { type: 'lane', lane: hit.lane };
	else if (hit?.type === 'add') hover = { type: 'add' };
	if (sameHover(roll._segHover, hover)) return;
	setHover(roll, hover);
	roll.requestRender();
}

function sameHover(a: Record<string, unknown> | null, b: Record<string, unknown> | null): boolean {
	if (!a || !b) return !a && !b;
	const left = a as { type?: string; id?: unknown; zone?: unknown; lane?: unknown };
	const right = b as { type?: string; id?: unknown; zone?: unknown; lane?: unknown };
	return left.type === right.type && left.id === right.id && left.zone === right.zone
		&& left.lane === right.lane;
}

function cursorFor(hit: SegmentHit | null): string {
	if (!hit) return 'default';
	if (hit.type === 'add') return 'pointer';
	if (hit.type === 'lane') return hit.zone === 'body' ? 'grab' : 'pointer';
	if (hit.zone === 'move') return hit.type === 'lyric' ? 'move' : 'grab';
	return 'ew-resize';
}

/** 片段移动/裁剪的预览计算. */
function applyClipDrag(roll: Roll, x: number, y: number): void {
	const drag = dragOf(roll);
	if (!drag) return;
	if (!drag.moved) {
		if (Math.abs(x - drag.startX) < DRAG_START_PX && Math.abs(y - drag.startY) < DRAG_START_PX) return;
		drag.moved = true;
		intentsOf(roll).onSegmentEditStart?.();
	}
	const layout = layoutOf(roll);
	const tickNow = roll._screenToTickNearest(x);
	if (drag.zone === 'move') {
		const startTick = roll._screenToTickNearest(x - drag.grabOffset);
		const start = Math.max(0, snapTick(roll, startTick, drag.id));
		const lane = clampLane(layout, laneAt(layout, y));
		drag.previewStart = start;
		drag.previewLength = drag.origLength;
		drag.previewLane = lane;
	} else if (drag.zone === 'start') {
		const start = Math.max(0, Math.min(snapTick(roll, tickNow, drag.id),
			drag.origStart + drag.origLength - 1));
		drag.previewStart = start;
		drag.previewLength = drag.origStart + drag.origLength - start;
		drag.previewLane = drag.origLane;
	} else {
		const end = Math.max(snapTick(roll, tickNow, drag.id), drag.origStart + 1);
		drag.previewStart = drag.origStart;
		drag.previewLength = end - drag.origStart;
		drag.previewLane = drag.origLane;
	}
	roll.canvas.style.cursor = drag.zone === 'move' ? 'grabbing' : 'ew-resize';
	setPreview(roll, {
		id: drag.id,
		start: drag.previewStart,
		length: drag.previewLength,
		lane: drag.previewLane,
	});
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

function clampLane(layout: SegmentLayout, lane: number): number {
	return Math.max(0, Math.min(Math.max(0, layout.lanes.length - 1), lane));
}

/** 轨道头拖拽排序: 离开起始阈值后按指针所在行算落点. */
function updateLaneDrag(roll: Roll, y: number): void {
	const state = stateOf(roll);
	const press = state.lanePress;
	if (!press) return;
	if (!state.laneDrag && Math.abs(y - press.y) < LANE_DRAG_PX) return;
	const layout = layoutOf(roll);
	const to = clampLane(layout, laneAt(layout, y));
	state.laneDrag = { from: press.index, to, moved: true };
	roll.canvas.style.cursor = 'grabbing';
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

// ============ 指针: 抬起 ============
function onMouseUp(roll: Roll): void {
	if (!roll.segmentsEditMode) return;
	const state = stateOf(roll);
	if (!state.pressed) return;
	state.pressed = false;
	roll._stopEdgeAutoScroll();
	if (state.seekDrag) state.seekDrag = false;
	else if (marqueeOf(roll)) setMarquee(roll, null);
	else if (lyricDragOf(roll)) endLyricDrag(roll);
	else if (dragOf(roll)) commitClipDrag(roll);
	else if (state.laneDrag) commitLaneDrag(roll);
	state.lanePress = null;
	state.laneDrag = null;
	setDrag(roll, null);
	setPreview(roll, null);
	roll.canvas.style.cursor = 'default';
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/** 移动/裁剪提交: 只发意图, 场景由应用层用 `moveClip` / `trimClip` 落地. */
function commitClipDrag(roll: Roll): void {
	const drag = dragOf(roll);
	if (!drag || !drag.moved) return;
	const intents = intentsOf(roll);
	if (drag.zone === 'move') {
		intents.onSegmentMove?.({
			id: drag.id,
			start: Math.max(0, Math.round(drag.previewStart)),
			lane: drag.previewLane,
		});
		return;
	}
	const at = drag.zone === 'start'
		? drag.previewStart
		: drag.previewStart + drag.previewLength;
	intents.onSegmentTrim?.(drag.id, drag.zone === 'start' ? 'start' : 'end', Math.max(0, Math.round(at)));
}

function commitLaneDrag(roll: Roll): void {
	const state = stateOf(roll);
	const drag = state.laneDrag;
	if (!drag || !drag.moved || drag.from === drag.to) return;
	state.sceneHeights.clear();
	intentsOf(roll).onSegmentLaneReorder?.(drag.from, drag.to);
}

// ============ 框选 ============
function applyMarquee(roll: Roll, x: number, y: number): void {
	const marquee = marqueeOf(roll);
	if (!marquee) return;
	marquee.x1 = x;
	marquee.y1 = y;
	const layout = layoutOf(roll);
	const x0 = Math.min(marquee.x0, x);
	const x1 = Math.max(marquee.x0, x);
	const y0 = Math.min(marquee.y0, y);
	const y1 = Math.max(marquee.y0, y);
	const ids = marquee.baseIds.slice();
	for (const clip of renderOrder(clipsOf(roll))) {
		const lane = layout.lanes[clip.lane];
		const top = layout.tops[clip.lane];
		if (!lane || top === undefined) continue;
		const sx0 = roll._tickToScreen(clip.start);
		const sx1 = roll._tickToScreen(clipEnd(clip));
		if (sx1 < x0 || sx0 > x1 || top + lane.height < y0 || top > y1) continue;
		if (!ids.includes(clip.id)) ids.push(clip.id);
	}
	const state = stateOf(roll);
	const changed = !sameIds(ids, state.selectedIds);
	state.selectedIds = ids;
	roll._fullRedrawNeeded = true;
	roll.requestRender();
	if (changed) intentsOf(roll).onSegmentSelect?.(ids.slice(), true);
}

// ============ 歌词块的拖动 (只预览, 提交交给应用层) ============
function beginLyricDrag(
	roll: Roll,
	hit: Extract<SegmentHit, { type: 'lyric' }>,
	x: number,
	y: number,
): void {
	const clip = hit.clip;
	setDrag(roll, null);
	setMarquee(roll, null);
	stateOf(roll).seekDrag = false;
	setLyricDrag(roll, {
		id: clip.id,
		zone: hit.zone,
		startX: x,
		startY: y,
		tick: clip.tick,
		length: lyricLength(roll, clip),
		lane: clip.lane || 0,
		anchorOffset: roll._screenToTickFloat(x) - clip.tick,
		moved: false,
	});
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

function applyLyricDrag(roll: Roll, x: number, y: number): void {
	const drag = lyricDragOf(roll);
	if (!drag) return;
	if (!drag.moved) {
		if (Math.abs(x - drag.startX) < 2 && Math.abs(y - drag.startY) < 2) return;
		drag.moved = true;
		intentsOf(roll).onSegmentEditStart?.();
	}
	const tickNow = Math.round(roll._screenToTickFloat(x));
	if (drag.zone === 'move') {
		drag.tick = Math.max(0, Math.round(roll._screenToTickFloat(x) - drag.anchorOffset));
	} else if (drag.zone === 'end') {
		drag.length = Math.max(1, tickNow - drag.tick);
	} else {
		const start = Math.max(0, Math.min(drag.tick + drag.length - 1, tickNow));
		drag.length = drag.tick + drag.length - start;
		drag.tick = start;
	}
	roll.canvas.style.cursor = drag.zone === 'move' ? 'grabbing' : 'ew-resize';
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

function endLyricDrag(roll: Roll): void {
	const drag = lyricDragOf(roll);
	setLyricDrag(roll, null);
	if (!drag || !drag.moved) return;
	intentsOf(roll).onLyricClipChange?.(drag.id, drag.tick, drag.length, drag.lane);
}

// ============ 右键与双击 ============
function onContextMenu(roll: Roll, event: MouseEvent, x: number, y: number): void {
	if (!roll.segmentsEditMode) return;
	const layout = layoutOf(roll);
	const intents = intentsOf(roll);
	if (y < layout.areaTop || y >= layout.bottomLimit) {
		if (x < layout.panelWidth) return;
		event.preventDefault();
		const tick = Math.max(0, Math.round(roll._screenToTickFloat(x)));
		roll._intents?.onTimelineContextMenu?.(event.clientX, event.clientY, tick);
		return;
	}
	const hit = hitTest(roll, x, y);
	if (hit?.type === 'lane' && hit.zone === 'mute') {
		event.preventDefault();
		intents.onSegmentLaneToggleSolo?.(hit.lane);
		return;
	}
	if (hit?.type !== 'clip') return;
	event.preventDefault();
	if (!isSelected(roll, hit.clip.id)) setSelection(roll, [hit.clip.id], false);
	intents.onSegmentContextMenu?.(hit.clip.id, event.clientX, event.clientY);
}

function onDoubleClick(roll: Roll, event: MouseEvent, x: number, y: number): void {
	if (!roll.segmentsEditMode) return;
	const hit = hitTest(roll, x, y);
	const intents = intentsOf(roll);
	if (hit?.type === 'lyric') {
		event.preventDefault();
		intents.onLyricClipOpen?.(hit.clip.id, event.clientX, event.clientY);
		return;
	}
	if (hit?.type === 'clip') {
		event.preventDefault();
		intents.onSegmentOpen?.(hit.clip.id, {
			startTick: hit.clip.start,
			endTick: clipEnd(hit.clip),
		});
		return;
	}
	if (hit?.type === 'lane' && hit.zone === 'body') openNameEditor(roll, hit.lane);
}

// ============ 轨道头重命名 (锚在行上的输入框) ============
function openNameEditor(roll: Roll, lane: number): void {
	const state = stateOf(roll);
	removeNameEditor(state);
	const model = layoutOf(roll).lanes[lane];
	if (!model || model.special) return;
	const top = segmentLaneTop(roll, lane);
	const rect = roll.canvas.getBoundingClientRect();
	const input = document.createElement('input');
	input.type = 'text';
	input.value = model.name || translate('轨道') + ' ' + (lane + 1);
	const fontSize = roll._isDesktop ? 11 : 16;
	input.style.cssText = 'position:fixed;z-index:10000;background:#1a1a2e;color:#d0d0d0;'
		+ 'border:1px solid ' + SEG_THEME.accent + ';border-radius:3px;padding:2px 4px;'
		+ 'font-family:inherit;box-sizing:border-box;outline:none;-webkit-user-select:text;'
		+ 'user-select:text;font-size:' + fontSize + 'px;';
	input.style.left = rect.left + LANE_NAME_X + 'px';
	input.style.top = rect.top + top + 2 + 'px';
	input.style.width = Math.max(40, roll.getSegmentPanelWidth() - LANE_NAME_X - 8) + 'px';
	document.body.appendChild(input);
	state.nameInput = input;
	const stop = (event: Event): void => event.stopPropagation();
	input.addEventListener('mousedown', stop);
	input.addEventListener('touchstart', stop, { passive: true });
	const commit = (): void => {
		const value = input.value.trim();
		removeNameEditor(state);
		if (value.length === 0) return;
		state.sceneHeights.clear();
		intentsOf(roll).onSegmentLaneRename?.(lane, value);
	};
	input.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			commit();
			return;
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			removeNameEditor(state);
		}
	});
	input.addEventListener('blur', commit);
	requestAnimationFrame(() => {
		if (state.nameInput !== input) return;
		input.focus();
		input.select();
	});
}

function removeNameEditor(state: SegmentEditorState): void {
	if (!state.nameInput) return;
	const input = state.nameInput;
	state.nameInput = null;
	input.remove();
}

// ============ 键盘 (仅片段模式) ============
function onKeyDown(roll: Roll, event: KeyboardEvent): void {
	if (!roll.segmentsEditMode) return;
	if (isEditableTarget(event.target)) return;
	if (readOnly(roll)) return;
	const ctrl = event.ctrlKey || event.metaKey;
	const key = (event.key || '').toLowerCase();
	if (!ctrl && (key === 'delete' || key === 'backspace')) {
		if (deleteSelectedSegments(roll)) event.preventDefault();
		return;
	}
	if (!ctrl && key === 'q') {
		if (trimSelectedSegment(roll, 'start')) event.preventDefault();
		return;
	}
	if (!ctrl && key === 'e') {
		if (trimSelectedSegment(roll, 'end')) event.preventDefault();
		return;
	}
	if (ctrl && key === 'b') {
		if (splitSegmentAtPlayhead(roll)) event.preventDefault();
		return;
	}
	if (ctrl && key === 'c') {
		if (copySelectedSegment(roll)) event.preventDefault();
		return;
	}
	if (ctrl && key === 'x') {
		if (copySelectedSegment(roll) && deleteSelectedSegments(roll)) event.preventDefault();
		return;
	}
	if (ctrl && key === 'v') {
		if (pasteSegment(roll)) event.preventDefault();
		return;
	}
	applyZoomShortcut(roll, event, ctrl, key);
}

/** 缩放快捷键: Ctrl ±/0 横向, Alt ± 纵向 (与 legacy 一致). */
function applyZoomShortcut(
	roll: Roll,
	event: KeyboardEvent,
	ctrl: boolean,
	key: string,
): void {
	const zoomIn = key === '=' || key === '+';
	const zoomOut = key === '-' || key === '_';
	if (ctrl && key === '0') {
		roll.resetZoomAxis();
		event.preventDefault();
		return;
	}
	if (ctrl && (zoomIn || zoomOut)) {
		roll.zoomSegment(zoomIn ? 1.2 : 1 / 1.2);
		event.preventDefault();
		return;
	}
	if (event.altKey && (zoomIn || zoomOut)) {
		roll.zoomSegmentLanes(zoomIn ? 1.2 : 1 / 1.2);
		event.preventDefault();
	}
}

function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

// ============ 片段操作 (工具栏与快捷键共用) ============
/**
 * 在播放头处分割选中片段 (没有选中时取播放头下的片段).
 *
 * 播放头必须严格落在片段内部, 与 legacy 相同; 分割本身由应用层用 `splitClip` 落地.
 */
export function splitSegmentAtPlayhead(roll: Roll): boolean {
	const scene = stateOf(roll).scene;
	const at = Math.max(0, Math.floor(roll.currentTick || 0));
	const clip = targetClipForTick(roll, at) ?? selectedClips(roll)[0] ?? null;
	if (!clip) return false;
	if (at <= clip.start || at >= clipEnd(clip)) return false;
	if (scene && clipAt(scene, at) === null) return false;
	intentsOf(roll).onSegmentSplit?.(clip.id, at);
	return true;
}

function targetClipForTick(roll: Roll, tick: number): SegmentClip | null {
	const scene = stateOf(roll).scene;
	if (!scene) return null;
	const clip = clipAt(scene, tick);
	if (!clip) return null;
	const lane = scene.lanes[clip.lane];
	return lane?.special ? null : clip;
}

/** 把选中片段的起点或终点裁到播放头. */
export function trimSelectedSegment(roll: Roll, edge: SegmentEdge): boolean {
	const clip = selectedClips(roll)[0];
	if (!clip) return false;
	const at = Math.floor(roll.currentTick || 0);
	const end = clipEnd(clip);
	if (at <= clip.start || at >= end) return false;
	intentsOf(roll).onSegmentTrim?.(clip.id, edge, at);
	return true;
}

/** 删除选中片段; 返回是否发出了删除意图. */
export function deleteSelectedSegments(roll: Roll): boolean {
	const ids = selectionOf(roll).slice();
	if (ids.length === 0) return false;
	const intents = intentsOf(roll);
	stateOf(roll).selectedIds = [];
	roll._fullRedrawNeeded = true;
	roll.requestRender();
	intents.onSegmentDelete?.(ids);
	intents.onSegmentSelect?.([], false);
	return true;
}

/** 复制选中片段 (没有选中时取最后一个); 剪贴板留在本层, 应用层只记撤销点. */
export function copySelectedSegment(roll: Roll): boolean {
	const state = stateOf(roll);
	const clip = selectedClips(roll)[0] ?? null;
	if (!clip) return false;
	const scene = state.scene;
	const clipboard: SegmentClipboard = scene
		? (copyClip(scene, clip.id) ?? manualClipboard(clip))
		: manualClipboard(clip);
	state.clipboard = clipboard;
	intentsOf(roll).onSegmentCopy?.(clip.id, clipboard);
	return true;
}

function manualClipboard(clip: SegmentClip): SegmentClipboard {
	return {
		name: clip.name,
		length: clip.length,
		lane: clip.lane,
		start: clip.start,
		notes: clip.notes.map((note) => ({ ...note })),
	};
}

/** 粘贴: 规则 (来源下一行, 跳过特殊行与已占用时间窗, 无处落时补一条新轨) 由 `pasteClip` 决定. */
export function pasteSegment(roll: Roll): boolean {
	const state = stateOf(roll);
	if (!state.clipboard) return false;
	if (laneModels(roll).length === 0) return false;
	intentsOf(roll).onSegmentPaste?.(state.clipboard);
	return true;
}

// ============ 内部: 时间轴跳转 ============
function seekToX(roll: Roll, x: number): void {
	const tick = roll._screenToTickNearest(x);
	if (!Number.isFinite(tick)) return;
	roll.seekToTick(Math.max(0, Math.round(tick)), true);
}
