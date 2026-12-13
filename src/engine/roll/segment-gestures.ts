/**
 * Gestures over the 片段 (segment) timeline: hit testing, pointer drags, marquee and keys.
 *
 * The handlers never write the document; they move the selection, the drag previews and the view
 * state, and leave every clip edit to an intent. `installSegmentEditor` binds them once per roll and
 * each handler checks `segmentsEditMode`, so the three view modes can share one canvas.
 */

import {
	clipAt,
	clipEnd,
	copyClip,
	type SegmentClip,
	type SegmentClipboard,
	type SegmentEdge,
} from '@/core/segments';
import { SEG_THEME } from './config';
import type { Roll } from './roll';
import {
	ADD_ROW_H,
	DRAG_START_PX,
	EDGE_PX,
	LANE_DRAG_PX,
	LANE_NAME_X,
	LANE_TITLE_Y,
	MUTE_R,
	addRowTop,
	clipsOf,
	dragOf,
	intentsOf,
	isSelected,
	laneAt,
	laneIndexOf,
	laneModels,
	layoutOf,
	lyricDragOf,
	lyricLength,
	marqueeOf,
	readOnly,
	renderOrder,
	selectedClips,
	selectionOf,
	segmentLaneTop,
	setDrag,
	setHover,
	setLyricDrag,
	setMarquee,
	setPreview,
	setSelection,
	snapTick,
	stateOf,
	translate,
	type SegmentEditorState,
	type SegmentHit,
	type SegmentLayout,
	type SegmentZone,
} from './segment-model';

// ============ 命中测试 ============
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

// ============ 指针: 按下 ============
export function onMouseDown(roll: Roll, event: MouseEvent, x: number, y: number): void {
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

/** 空白按下: Shift 拖出框选, 否则清空当前框选. */
function pressBlank(roll: Roll, event: MouseEvent, x: number, y: number): void {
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
	}
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/** 标尺拖动: 时间连续跟随指针, 不吸附到整数 tick. */
function seekToX(roll: Roll, x: number): void {
	const tick = roll._screenToTickFloat(x);
	if (!Number.isFinite(tick)) return;
	roll.seekToTick(Math.max(0, tick), true);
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
export function onMouseMove(roll: Roll, x: number, y: number): void {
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
export function onMouseUp(roll: Roll): void {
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
export function onContextMenu(roll: Roll, event: MouseEvent, x: number, y: number): void {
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

export function onDoubleClick(roll: Roll, event: MouseEvent, x: number, y: number): void {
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
	input.style.cssText = 'position:fixed;z-index:10000;background:#303030;color:#cccccc;'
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
export function onKeyDown(roll: Roll, event: KeyboardEvent): void {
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
	const at = Math.max(0, Math.floor(roll.playheadTick ?? 0));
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
	const at = Math.floor(roll.playheadTick ?? 0);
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
