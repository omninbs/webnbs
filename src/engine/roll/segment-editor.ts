/**
 * The 片段 (segment) timeline: lanes of clips, their chrome, and every gesture over them.
 *
 * This is the legacy segment editor split into a paint pass here and a pointer pass beside it,
 * with the document taken from `@/core/segments` instead of a mutable global. The scene is a value
 * the caller hands in with `setSegmentScene` and every edit leaves through `SegmentIntents`; this
 * module owns only what a canvas owns — the selection, the drag preview, the marquee, the
 * lane-header chrome and the thumbnail cache. Nothing here writes a clip, a lane or the song, so a
 * gesture can be replayed against a scene the caller still owns.
 *
 * `installSegmentEditor` binds the pointer and keyboard listeners the legacy `_segBindEvents` and
 * `setSegmentsEditMode` bound, and patches the instance so the segment view paints even before the
 * shell wires `Roll._renderSegmentEditor`. The numbers — row padding, the 7px trim edge, the 3.5
 * tick snap, the lane radius and the palette — are the legacy editor's, read through `SEG_THEME`.
 */

import { clipEnd, type SegmentClip } from '@/core/segments';
import { INSTRUMENT_COLORS, SEG_THEME, multiplyColor, segPhysicalPitch } from './config';
import { paintProgressBar, paintTimeline } from './paint-grid';
import type { Roll } from './roll';
import {
	ADD_ROW_H,
	BLOCK_RADIUS,
	HANDLE_MIN_W,
	HANDLE_W,
	HEADER_PAD,
	KNOB_R,
	LANE_NAME_X,
	LANE_TITLE_Y,
	LANE_VOL_Y,
	METER_H,
	METER_X,
	MUTE_R,
	ROW_PAD,
	SEG_ACCENT,
	addRowTop,
	clipOf,
	clipsOf,
	dragOf,
	hoverIsAddRow,
	hoverLaneOf,
	hoverLyricId,
	hoverZoneOf,
	isSelected,
	laneIndexOf,
	layoutOf,
	lyricDragOf,
	lyricLength,
	marqueeOf,
	previewOf,
	renderOrder,
	setHover,
	stateOf,
	thumbCache,
	translate,
	type LaneDrag,
	type LaneModel,
	type SegmentEditorState,
	type SegmentIntents,
	type SegmentLayout,
} from './segment-model';

import {
	onContextMenu,
	onDoubleClick,
	onKeyDown,
	onMouseDown,
	onMouseMove,
	onMouseUp,
} from './segment-gestures';

// ============ 模块增补 ============
declare module './interactions' {
	/** 片段视图的意图并入同一张表, 应用层只需要一个 `setRollIntents`. */
	interface RollIntents extends SegmentIntents {}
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
		ctx.fillStyle = 'rgba(114,114,114,0.18)';
		roundRect(ctx, x0, row.top, width, row.height, BLOCK_RADIUS);
		ctx.fill();
		ctx.strokeStyle = 'rgba(170,170,170,0.42)';
		ctx.lineWidth = 1;
		roundRect(ctx, x0 + 0.5, row.top + 0.5, Math.max(2, width - 1), row.height - 1, BLOCK_RADIUS);
		ctx.stroke();
		ctx.strokeStyle = 'rgba(230,230,230,0.55)';
		ctx.beginPath();
		ctx.moveTo(x0 + 2, row.top + row.height / 2);
		ctx.lineTo(x0 + Math.max(2, width - 2), row.top + row.height / 2);
		ctx.stroke();
		drawRowLabel(ctx, row, String(clip.name || ''), x0, x0 + width,
			'10px "Segoe UI", sans-serif', 'rgba(242,242,242,0.92)');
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
		ctx.fillStyle = 'rgba(230,213,115, 0.72)';
		roundRect(ctx, x0, row.top, width, row.height, BLOCK_RADIUS);
		ctx.fill();
		ctx.strokeStyle = highlighted ? 'rgba(255,255,255,0.95)' : 'rgba(0,0,0,0.3)';
		ctx.lineWidth = highlighted ? 1.5 : 1;
		roundRect(ctx, x0 + 0.5, row.top + 0.5, Math.max(2, width - 1), row.height - 1, BLOCK_RADIUS);
		ctx.stroke();
		drawRowLabel(ctx, row, String(clip.text || ''), x0, x0 + width,
			'10px "Segoe UI", sans-serif', '#303030');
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
	ctx.fillStyle = 'rgba(72,217,230, 0.85)';
	ctx.fillText(translate('同步'), width - 6, top + 3);
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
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
	ctx.fillStyle = 'rgba(17,17,17, ' + alpha + ')';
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
		ctx.strokeStyle = 'rgba(237,87,0,0.8)';
		ctx.lineWidth = 1;
		ctx.stroke();
	} else {
		ctx.beginPath();
		ctx.arc(cx, cy, MUTE_R, 0, Math.PI * 2);
		ctx.fillStyle = '#00d4a3';
		ctx.shadowColor = 'rgba(0,212,163,0.45)';
		ctx.shadowBlur = 4;
		ctx.fill();
		ctx.shadowBlur = 0;
		if (lane.solo) {
			ctx.strokeStyle = '#ffaf23';
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.arc(cx, cy, MUTE_R + 2, 0, Math.PI * 2);
			ctx.stroke();
		}
	}
	if (lane.solo && lane.muted) {
		ctx.strokeStyle = '#ffaf23';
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
	ctx.fillStyle = '#262626';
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
	ctx.fillStyle = '#f2f2f2';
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
	ctx.fillStyle = 'rgba(153,198,255,0.9)';
	roundRect(ctx, x, y, Math.min(2, width), METER_H, 1);
	ctx.fill();
}

function drawLaneSyncTag(ctx: CanvasRenderingContext2D, panelWidth: number, centerY: number): void {
	ctx.font = '9px "Segoe UI", sans-serif';
	ctx.textAlign = 'right';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = 'rgba(72,217,230, 0.85)';
	ctx.fillText(translate('同步'), panelWidth - HEADER_PAD, centerY);
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
}

/** 侧边板底部固定的「+ 添加音轨」行 (不随轨道滚动). */
function drawAddLaneRow(roll: Roll, ctx: CanvasRenderingContext2D, layout: SegmentLayout): void {
	const top = addRowTop(layout);
	if (top < layout.areaTop || top >= layout.bottomLimit) return;
	const hover = hoverIsAddRow(roll);
	ctx.fillStyle = hover ? 'rgba(111,169,230,0.14)' : 'rgba(29,29,29,0.98)';
	ctx.fillRect(0, top, layout.panelWidth, ADD_ROW_H);
	ctx.fillStyle = 'rgba(255,255,255,0.10)';
	ctx.fillRect(0, top, layout.panelWidth, 1);
	ctx.font = '11px "Segoe UI", sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = hover ? '#e6e6e6' : SEG_THEME.textDim;
	ctx.fillText('+ ' + translate('添加音轨'), HEADER_PAD, top + ADD_ROW_H / 2 + 0.5);
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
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
	ctx.strokeStyle = '#ed5700';
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(x, top);
	ctx.lineTo(x, bottom);
	ctx.stroke();
	ctx.strokeStyle = 'rgba(240,64,64, 0.4)';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(x - 1, top);
	ctx.lineTo(x - 1, bottom);
	ctx.stroke();
	ctx.fillStyle = '#ed5700';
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
	const laneEven = bgActive ? 'rgba(29,29,29,0.55)' : SEG_THEME.laneEven;
	const laneOdd = bgActive ? 'rgba(24,24,24,0.40)' : SEG_THEME.laneOdd;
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

// ============ 公共导出 ============
export type { SegmentIntents, SegmentMove, SegmentZone } from './segment-model';

export {
	segmentClipboardOf,
	segmentSceneOf,
	segmentSelection,
	setSegmentIntents,
	setSegmentScene,
	setSegmentSelection,
} from './segment-model';

export { segmentLaneAt, segmentLaneTop } from './segment-model';

export {
	copySelectedSegment,
	deleteSelectedSegments,
	pasteSegment,
	splitSegmentAtPlayhead,
	trimSelectedSegment,
} from './segment-gestures';
