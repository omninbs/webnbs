/**
 * Note, highlight and playhead painter for the roll.
 *
 * Paints the dynamic layer over the static backdrop in the legacy order: the notes of every visible
 * tick (grouped by instrument colour, selection ring, volume alpha, play highlight), the placement
 * and deletion animations, the sustain preview and the find highlight. The playhead line and its
 * triangle are exposed beside it, because the caller decides whether they land in the main canvas
 * (playing) or in the overlay canvas (paused).
 *
 * It reads the roll's note array, index, animation queues and camera methods and writes no document
 * state; the note index is rebuilt only when the roll marks it dirty or hands over a new note array.
 * Display preferences (icon, pitch, block name, click count) are read as optional fields on the roll
 * — the engine may not import the app store — and fall back to the factory values in `config.ts`.
 *
 * The sprites are the legacy ones, loaded once per window with `new Image()` and repainted as they
 * arrive; block maths, colours and text metrics are the legacy figures unchanged.
 */

import {
	DEFAULT_NOTE_DISPLAY_CFG,
	INSTRUMENT_COLORS,
	MINECRAFT_PITCH_MAX,
	MINECRAFT_PITCH_MIN,
	NOTE_BLOCK_NAMES,
	noteBlockClicks,
	noteCornerFlags,
	noteIconSize,
	noteTextSize,
	pitchClassLabel,
	type NoteDisplayConfig,
	type PitchLabelOptions,
} from './config';
import type { NoteAnim, Roll, RollNote } from './roll';

// ============ 绘制所需的显示状态 ============
/**
 * 绘制读取、但 `Roll` 尚未声明的字段: 显示偏好与长按脉冲的动画阶段.
 *
 * 应用层是这些值的唯一写入方; 字段缺失时按 `config.ts` 的出厂值绘制, 因此 `Roll` 长出新
 * 字段之前画面不会变. 字段名与 app/store/display.ts 的信号名一致, 接线只是逐项赋值.
 */
export interface RollPaintState {
	/** 音符上的图标/文字尺寸、位置与颜色 (设置 → 显示 → 音符显示). */
	noteDisplay?: NoteDisplayConfig;
	/** 音符显示右键点击次数 (noteblock.show_note_clicks). */
	noteClicks?: boolean;
	/** 音符显示 Minecraft 方块名 (noteblock.show_note_block). */
	noteBlockNames?: boolean;
	/** 音高标签带八度数字; 缺省开启. */
	octaveLabels?: boolean;
	/** 降号记号 (Db/Eb); 缺省升号. */
	flatNotation?: boolean;
	/** 笔刷配置: 只有 `mode === 'sustain'` 才画延音预览. */
	brushConfig?: { mode?: string } | null;
	/** 自定义音色 (instrument >= 20) 的颜色, 缺失时用内置色板. */
	customInstrumentColors?: Record<number, string> | null;
	/** 长按脉冲: 放大阶段是否进行中. */
	_isAnimating?: boolean;
	/** 长按脉冲: 停在放大终点. */
	_animHoldAtEnd?: boolean;
	/** 长按脉冲: 参与放大的音符 id. */
	_animNoteIds?: string[];
	/** 长按脉冲: 放大起点时刻 (performance.now). */
	_animStartTime?: number;
	/** 长按脉冲: 放大时长. */
	_animDuration?: number;
	/** 长按反馈的快速时长 (360ms), 优先于 `_animDuration`. */
	_lpAnimDuration?: number;
	/** 长按脉冲: 收起阶段是否进行中. */
	_animShrinking?: boolean;
	/** 收起阶段起点时刻. */
	_shrinkStartTime?: number;
	/** 收起阶段起始缩放 (缺省 1.22). */
	_shrinkFromScale?: number;
}

/** 拖动预览快照 (legacy `_dragPreview`): 浮点预览位置与吸附目标格. */
interface DragPreview {
	baseTick: number;
	baseLayer: number;
	previewTick: number;
	previewLayer: number;
	targetTick: number;
	targetLayer: number;
}

/** 拖动起点快照 (legacy `_dragNoteStart[id]`). */
interface DragOrigin {
	tick: number;
	layer: number;
}

/** 动画队列项: `NoteAnim` 在 legacy 里还带音符快照, 用于隐藏原音符并画出乐器/音高. */
type AnimQueueItem = NoteAnim & { id?: string; instrument?: number; key?: number };

/** 一次分组绘制所需的单音符数据. */
interface NoteBlockDraw {
	note: RollNote;
	drawX: number;
	drawW: number;
	ny: number;
	isSelected: boolean;
	pitchLabel: string;
	scale: number;
	highlightAlpha: number;
}

// ============ 精灵 ============
/** 2D note-block texture, a 12px tile supplied by the operator. */
const NOTE_BLOCK_SPRITE_URL = new URL('../../assets/sprites/spr_block/note_block_12.png', import.meta.url).href;

/** 音色图标 (legacy `static/sprites/spr_instrumenticons/inst_<index>.png`), 按音色序号索引. */
const INSTRUMENT_SPRITE_MODULES = import.meta.glob<string>('../../assets/sprites/spr_instrumenticons/inst_*.png', {
	eager: true,
	query: '?url',
	import: 'default',
});

const INSTRUMENT_SPRITE_URLS: string[] = [];
for (const path of Object.keys(INSTRUMENT_SPRITE_MODULES)) {
	const match = /inst_(\d+)\.png$/.exec(path);
	if (match) INSTRUMENT_SPRITE_URLS[Number(match[1])] = INSTRUMENT_SPRITE_MODULES[path];
}

/** 加载好的音符精灵: 方块纹理一张 + 每个音色一张图标. */
interface NoteSprites {
	block: HTMLImageElement;
	icons: HTMLImageElement[];
}

let sprites: NoteSprites | null = null;
/** 最近一次绘制的 roll, 供精灵加载完成后补一帧 (legacy `img.onload = () => render()`). */
let repaintTarget: Roll | null = null;

/** 取音符精灵 (首次调用时创建并开始加载, 之后全窗口共用). */
function noteSprites(roll: Roll): NoteSprites {
	repaintTarget = roll;
	if (sprites) return sprites;
	const block = new Image();
	block.onload = () => repaintTarget?.requestRender();
	block.src = NOTE_BLOCK_SPRITE_URL;
	const icons: HTMLImageElement[] = [];
	for (let index = 0; index < INSTRUMENT_SPRITE_URLS.length; index++) {
		const url = INSTRUMENT_SPRITE_URLS[index];
		if (!url) continue;
		const icon = new Image();
		icon.onload = () => repaintTarget?.requestRender();
		icon.src = url;
		icons[index] = icon;
	}
	sprites = { block, icons };
	return sprites;
}

/** 图片是否可以直接 drawImage (legacy 的 `complete && naturalWidth > 0` 判定). */
function spriteReady(image: HTMLImageElement | undefined): image is HTMLImageElement {
	return !!image && image.complete && image.naturalWidth > 0;
}

// ============ 显示状态读取 ============
/** 音高标签的拼写: 降号开关 + 八度数字 (缺省升号 + 带八度). */
function pitchOptions(state: RollPaintState): PitchLabelOptions {
	return { flat: !!state.flatNotation, octave: state.octaveLabels !== false };
}

/** 音符显示配置; 未注入时使用出厂值. */
function noteDisplayOf(state: RollPaintState): Readonly<NoteDisplayConfig> {
	return state.noteDisplay ?? DEFAULT_NOTE_DISPLAY_CFG;
}

/** 乐器颜色: 自定义音色用应用层给的色, 其余用内置色板 (legacy `_getInstrumentColor`). */
function instrumentColorOf(state: RollPaintState, instrument: number): string {
	if (typeof instrument === 'number' && instrument >= 20) {
		const custom = state.customInstrumentColors;
		if (custom && custom[instrument]) return custom[instrument];
	}
	return INSTRUMENT_COLORS[instrument % INSTRUMENT_COLORS.length];
}

/** 音量透明度: 0 → 0.2, 100 → 1.0; 开关关闭时恒为 1 (legacy `_velocityToOpacity`). */
function velocityToOpacity(roll: Roll, velocity: number): number {
	if (!roll.volumeOpacityEnabled) return 1;
	const value = Math.max(0, Math.min(100, velocity || 0));
	return 0.2 + (value / 100) * 0.8;
}

/** 背景模式: 界面半透明时音符可以画进时间栏区域 (legacy `body.bg-active`). */
function backgroundMode(): boolean {
	return document.body.classList.contains('bg-active');
}

// ============ 音符索引 ============
/** 上次建索引时的音符数组; `setNotesData` 换的是新数组, 未标脏也能被发现. */
const indexedNotes = new WeakMap<Roll, RollNote[]>();

/**
 * 索引脏或整体换歌 (数组引用变了) 时重建, 避免画出上一首歌的音符.
 *
 * legacy 只在 `_noteIndexDirty` 时重建; 这里多看一次数组引用, 因为 `Roll` 的数据入口目前
 * 不标脏, 第二次载入会沿用旧索引.
 */
function ensureNoteIndex(roll: Roll): void {
	if (!roll._noteIndexDirty && indexedNotes.get(roll) === roll.notes) return;
	roll._rebuildNoteIndex();
	indexedNotes.set(roll, roll.notes);
}

// ============ 入口 ============
/**
 * 绘制音符层: 音符 → 放置/删除动画 → 延音预览 → 查找高亮.
 *
 * 歌词/音频轨道块不在这里: 它们各自的绘制属于后续接入的轨道绘制.
 */
export function paintNotes(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const state = roll as Roll & RollPaintState;
	const art = noteSprites(roll);
	paintNoteBodies(roll, state, art, ctx);
	paintAnimatedNotes(roll, state, art, ctx);
	paintSustainPreview(roll, state, ctx);
	paintFindHighlight(roll, ctx);
}

/**
 * 主画布上的播放头 (播放中绘制, 覆盖层此时隐藏).
 *
 * 只决定位置与可见性, 画法交给 `paintPlayheadLine`; 停止状态下不画.
 */
export function paintPlayhead(roll: Roll): void {
	if (roll.playheadTick === null || roll.playheadTick === undefined) return;
	const w = roll.displayWidth;
	const pw = roll._editOriginX();
	const displayTick = roll._getDisplayTick();
	const x = playheadDrawX(roll, displayTick);
	if (x < pw || x > w) return;
	paintPlayheadLine(roll, roll.ctx, x);
}

/**
 * 覆盖层上的播放头 (非播放状态).
 *
 * 显隐由调用方先处理 (legacy `redrawPlaybackOverlay` 的前半段); 这里清空覆盖层并画出播放头,
 * 进度条上的播放头标记属于时间栏绘制.
 */
export function paintPlaybackOverlay(roll: Roll): void {
	const ctx = roll._overlayCtx;
	if (!ctx) return;
	const w = roll.displayWidth;
	const h = roll.displayHeight;
	ctx.clearRect(0, 0, w, h);
	// 暂停/编辑状态下也保持播放头可见 (playheadTick === null 表示已停止, 需要隐藏)
	if (roll.playheadTick === null || roll.playheadTick === undefined) return;
	const pw = roll._editOriginX();
	const displayTick = roll._getDisplayTick();
	const x = playheadDrawX(roll, displayTick);
	if (x >= pw && x <= w) paintPlayheadLine(roll, ctx, x);
}

// ============ 音符 ============
/** 绘制可见音符 (legacy `_drawNotes`): 空间索引只遍历可见 tick, 按乐器颜色分组落笔. */
function paintNoteBodies(
	roll: Roll,
	state: RollPaintState,
	art: NoteSprites,
	ctx: CanvasRenderingContext2D,
): void {
	const w = roll.displayWidth;
	const h = roll.displayHeight;
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	const cellW = cfg.cellW * roll._zoomX();
	const cellH = cfg.cellH * roll._zoomY();
	// 音符间隔 (左右内边距, 单位 px; 0-16)
	const notePad = Math.max(0, Math.min(16, roll.notePadding || 0));
	const now = performance.now();

	// 拖动预览: 只要正在拖动就渲染 (即使尚未跨格, 音符也应平滑跟随鼠标)
	const preview = roll._dragPreview as unknown as DragPreview | null;
	const dragActive = !!(preview && roll._isDraggingNote);
	const dragDeltaTick = dragActive && preview ? preview.previewTick - preview.baseTick : 0;
	const dragDeltaLayer = dragActive && preview ? preview.previewLayer - preview.baseLayer : 0;
	const origins = roll._dragNoteStart as unknown as Record<string, DragOrigin>;

	// 正在播放放置/删除动画的音符由 paintAnimatedNotes 负责
	const animTypes: Record<string, string> = {};
	for (const anim of roll._noteAnims as AnimQueueItem[]) {
		if (anim.id !== undefined) animTypes[anim.id] = anim.type;
	}
	const animScale = animationScale(state, now);
	const animNoteSet = animationNoteSet(state);

	// 信息栏透明时, 音符渲染范围延伸到屏幕左边缘 (在信息栏区域也继续渲染)
	const leftClip = roll.trackPanelAlpha < 0.999 ? 0 : pw;
	// 垂直裁剪: 背景模式时画到画布顶部边缘 (透过半透明时间栏可见)
	const topClip = backgroundMode() ? 0 : cfg.timelineHeight;

	ensureNoteIndex(roll);
	const tickStart = Math.max(0, Math.floor((roll.scrollX - pw + leftClip) / cellW));
	const tickEnd = Math.ceil((roll.scrollX + w - pw) / cellW);
	const visited: Record<number, boolean> = {};
	// 批量绘制优化: 按颜色分组, 减少 fillStyle 切换
	const buckets = new Map<string, NoteBlockDraw[]>();

	for (let tick = tickStart; tick <= tickEnd; tick++) {
		const bucket = roll._notesByTick[tick];
		if (!bucket) continue;
		for (const index of bucket) {
			if (visited[index]) continue;
			visited[index] = true;
			const note = roll.notes[index];
			if (!note) continue;
			if (note.id !== undefined && animTypes[note.id]) continue;

			const isSelected = note.id !== undefined && !!roll.selectedNotes[note.id];

			// 拖动预览: 选中音符按浮点预览位置渲染 (抓取点贴着鼠标平滑跟随)
			let drawTick = note.tick;
			let drawLayer = note.layer;
			const origin = isSelected && note.id !== undefined ? origins[note.id] : undefined;
			if (dragActive && origin) {
				drawTick = Math.max(0, origin.tick + dragDeltaTick);
				drawLayer = Math.max(0, Math.min(roll.trackCount - 1, origin.layer + dragDeltaLayer));
			}

			const nx = roll._tickToScreen(drawTick);
			const ny = roll._layerToScreen(drawLayer);
			if (nx + cellW < leftClip || nx > w || ny + cellH < topClip || ny > h) continue;

			const color = instrumentColorOf(state, note.instrument);
			const pitchKey = typeof note.key === 'number' && note.key >= 0 ? note.key : note.layer;
			const animating = !!animNoteSet && note.id !== undefined && !!animNoteSet[note.id];

			// 拖拽移动中的音符保持原始尺寸, 不做放大
			const scale = animating ? animScale : 1;
			const item: NoteBlockDraw = {
				note: note,
				drawX: nx + notePad,
				drawW: Math.max(2, cellW - notePad * 2),
				ny: ny,
				isSelected: isSelected,
				pitchLabel: pitchClassLabel(pitchKey, pitchOptions(state)),
				scale: scale,
				highlightAlpha: highlightAlphaOf(roll, note, now),
			};
			const list = buckets.get(color);
			if (list) list.push(item);
			else buckets.set(color, [item]);
		}
	}

	for (const [color, items] of buckets) {
		for (const item of items) {
			drawNoteBlock(ctx, roll, state, art, item.drawX, item.ny, item.drawW, cellH, color,
				item.isSelected, item.pitchLabel, item.note, item.scale, item.highlightAlpha);
		}
	}

	// 拖动预览: 描边显示所有选中音符的吸附目标格 (松手后会落在的格子)
	if (dragActive && preview) {
		ctx.save();
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
		ctx.lineWidth = 2;
		ctx.setLineDash([4, 3]);
		const targetDeltaTick = preview.targetTick - preview.baseTick;
		const targetDeltaLayer = preview.targetLayer - preview.baseLayer;
		for (const id of Object.keys(roll.selectedNotes)) {
			const origin = origins[id];
			if (!origin) continue;
			const tick = Math.max(0, origin.tick + targetDeltaTick);
			const layer = Math.max(0, Math.min(roll.trackCount - 1, origin.layer + targetDeltaLayer));
			const tx = roll._tickToScreen(tick);
			const ty = roll._layerToScreen(layer);
			if (tx + cellW < leftClip || tx > w || ty + cellH < topClip || ty > h) continue;
			ctx.strokeRect(tx + 1, ty + 1, cellW - 2, cellH - 2);
		}
		ctx.restore();
	}
}

/** 播放高亮透明度: 从 0.72 快速淡到 0 (legacy 的 `_playHighlights` 进度). */
function highlightAlphaOf(roll: Roll, note: RollNote, now: number): number {
	const highlight = note.id !== undefined ? roll._playHighlights[note.id] : undefined;
	if (!highlight) return 0;
	const progress = Math.min(1, Math.max(0, (now - highlight.startTime) / highlight.duration));
	return (1 - progress) * 0.72;
}

/** 长按「全选」脉冲的缩放: 放大阶段 1 → 1.22, 收起阶段回到 1 (legacy `_getAnimationScale`). */
function animationScale(state: RollPaintState, now: number): number {
	if (state._animShrinking) {
		const t = Math.min(1, (now - (state._shrinkStartTime || 0)) / 160);
		const eased = 1 - Math.pow(1 - t, 3);
		const from = state._shrinkFromScale || 1.22;
		return from + (1 - from) * eased;
	}
	if (!state._isAnimating && !state._animHoldAtEnd) return 1;
	if (state._animHoldAtEnd) return 1.22;
	const elapsed = now - (state._animStartTime || 0);
	// 长按反馈用独立的快速时长 (360ms), 其余场景回退到 _animDuration
	const duration = state._lpAnimDuration || state._animDuration || 360;
	if (elapsed >= duration) return 1.22;
	const eased = 1 - Math.pow(1 - elapsed / duration, 2.5);
	return 1 + 0.22 * eased;
}

/** 脉冲动画中要放大的音符 id 集合 (legacy `_animNoteSet`); 无动画时为 null. */
function animationNoteSet(state: RollPaintState): Record<string, boolean> | null {
	const ids = state._animNoteIds;
	if (!(state._isAnimating || state._animHoldAtEnd) || !ids) return null;
	const set: Record<string, boolean> = {};
	for (const id of ids) set[id] = true;
	return set;
}

// ============ 单个音符块 ============
/**
 * 绘制一个音符块 (legacy `_drawNoteBlock`): 底色 + 纹理 + 图标 + 音高 + 方块名 + 序号.
 *
 * 各元素的尺寸、位置与颜色来自音符显示设置; 超出 Minecraft 标准音域 (33-57) 的音高按设置标红.
 */
function drawNoteBlock(
	ctx: CanvasRenderingContext2D,
	roll: Roll,
	state: RollPaintState,
	art: NoteSprites,
	x: number,
	y: number,
	w: number,
	h: number,
	color: string,
	isSelected: boolean,
	pitchLabel: string,
	note: RollNote,
	scale: number,
	highlightAlpha: number,
): void {
	const display = noteDisplayOf(state);
	const cx = x + w / 2;
	const cy = y + h / 2;

	ctx.save();
	// 音符块整体不绘制任何阴影 (底色/纹理/图标), 避免继承外部绘制状态
	ctx.shadowColor = 'rgba(0,0,0,0)';
	ctx.shadowBlur = 0;
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = 0;
	if (scale !== 1) {
		ctx.translate(cx, cy);
		ctx.scale(scale, scale);
		ctx.translate(-cx, -cy);
	}

	// 音量透明度 (音符不受背景透明度影响, 仅由音量决定)
	const velocityAlpha = velocityToOpacity(roll, note.velocity);
	if (velocityAlpha < 1) ctx.globalAlpha = velocityAlpha;

	// 音符盒填充整个网格单元 (留 1px 边距防止重叠)
	const pad = 1;
	const bx = x + pad;
	const by = y + pad;
	const bw = w - pad * 2;
	const bh = h - pad * 2;

	// 底色 (乐器颜色)
	ctx.fillStyle = color;
	ctx.fillRect(bx, by, bw, bh);

	// 叠加 note block sprite 纹理 (仅一次绘制, 避免 multiply 在低端设备上过于昂贵)
	if (spriteReady(art.block)) {
		ctx.save();
		ctx.globalAlpha = 0.4;
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(art.block, 0, 0, art.block.naturalWidth, art.block.naturalHeight, bx, by, bw, bh);
		ctx.restore();
	}

	// 乐器图标: 就近采样缩放 (不插值), 并显式清除阴影避免继承外部绘制状态
	if (bw > 14) {
		const iconSize = noteIconSize(display.iconSize, bw);
		const iconFlags = noteCornerFlags(display.iconPos);
		const ix = iconFlags[0] ? (bx + bw - iconSize - 2) : (bx + 2);
		const iy = iconFlags[1] ? (by + bh - iconSize - 2) : (by + 2);
		const icon = art.icons[note.instrument];
		ctx.save();
		ctx.shadowColor = 'rgba(0,0,0,0)';
		ctx.shadowBlur = 0;
		ctx.shadowOffsetX = 0;
		ctx.shadowOffsetY = 0;
		ctx.imageSmoothingEnabled = false;
		ctx.imageSmoothingQuality = 'low';
		if ((typeof note.instrument === 'number' && note.instrument >= 20) || !spriteReady(icon)) {
			// 自定义音色 / 图标缺失: 纯色方块
			ctx.fillStyle = instrumentColorOf(state, note.instrument);
			ctx.fillRect(ix, iy, iconSize, iconSize);
		} else {
			ctx.drawImage(icon, 0, 0, icon.naturalWidth, icon.naturalHeight, ix, iy, iconSize, iconSize);
		}
		ctx.restore();
	}

	// 音高标签 (位置/字号/颜色可配置)
	const pitchKeyNum = typeof note.key === 'number' ? note.key : note.layer;
	if (bw > 12) {
		const labelSize = noteTextSize(display.pitchSize, bw);
		const pitchFlags = noteCornerFlags(display.pitchPos);
		const pitchX = pitchFlags[0] ? (bx + bw - 2) : (bx + 2);
		const pitchY = pitchFlags[1] ? (by + bh - 2) : (by + 2);
		// 超出 Minecraft 标准音域 (33-57) 时标红 (可在设置中关闭)
		const outOfRange = pitchKeyNum < MINECRAFT_PITCH_MIN || pitchKeyNum > MINECRAFT_PITCH_MAX;
		const markRange = outOfRange && display.markOutOfRange !== false;
		ctx.font = 'bold ' + labelSize + 'px "Segoe UI", sans-serif';
		ctx.textAlign = pitchFlags[0] ? 'right' : 'left';
		ctx.textBaseline = pitchFlags[1] ? 'bottom' : 'top';
		if (markRange) {
			ctx.strokeStyle = 'rgba(0,0,0,0.8)';
			ctx.lineWidth = 2;
			ctx.strokeText(pitchLabel, pitchX, pitchY);
		}
		ctx.fillStyle = markRange ? '#ff5555' : (display.pitchColor || '#ffffff');
		ctx.fillText(pitchLabel, pitchX, pitchY);
	}

	// 方块名 — 独立开关, 字号/颜色/位置可配置
	if (state.noteBlockNames && bw > 18) {
		const blockName = NOTE_BLOCK_NAMES[note.instrument] || '';
		if (blockName) {
			const blockSize = noteTextSize(display.blockSize, bw);
			const blockFlags = noteCornerFlags(display.blockPos);
			const blockX = blockFlags[0] ? (bx + bw - 2) : (bx + 2);
			const blockY = blockFlags[1] ? (by + bh - 2) : (by + 2);
			ctx.font = blockSize + 'px "Segoe UI", sans-serif';
			ctx.textAlign = blockFlags[0] ? 'right' : 'left';
			ctx.textBaseline = blockFlags[1] ? 'bottom' : 'top';
			ctx.fillStyle = display.blockColor || 'rgba(255,255,255,0.92)';
			ctx.fillText(blockName, blockX, blockY);
		}
	}

	// 音符序号 (原「点击次数」) — 独立开关, 字号/颜色/位置可配置
	if (state.noteClicks && bw > 16) {
		const clickText = '' + noteBlockClicks(pitchKeyNum);
		const clickSize = noteTextSize(display.indexSize, bw);
		const indexFlags = noteCornerFlags(display.indexPos);
		const indexX = indexFlags[0] ? (bx + bw - 2) : (bx + 2);
		const indexY = indexFlags[1] ? (by + bh - 2) : (by + 2);
		ctx.font = clickSize + 'px "Segoe UI", sans-serif';
		ctx.textAlign = indexFlags[0] ? 'right' : 'left';
		ctx.textBaseline = indexFlags[1] ? 'bottom' : 'top';
		ctx.fillStyle = display.indexColor || 'rgba(255,255,255,0.92)';
		ctx.fillText(clickText, indexX, indexY);
	}

	// 播放高亮: 白色叠加, 快速淡入淡出 (音符本身保持白色, 与音轨栏光带无关)
	if (highlightAlpha > 0) {
		ctx.save();
		ctx.globalAlpha = highlightAlpha;
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(bx, by, bw, bh);
		ctx.restore();
	}

	// 黑色边框
	ctx.strokeStyle = 'rgba(0,0,0,0.5)';
	ctx.lineWidth = 1;
	ctx.strokeRect(bx, by, bw, bh);

	// 选中高亮
	if (isSelected) {
		ctx.strokeStyle = roll._cfg.selectionBorder;
		ctx.lineWidth = 2;
		ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
	}

	ctx.restore();
}

// ============ 放置/删除动画 ============
/** 绘制动画中的音符 (legacy `_drawAnimatedNotes`): 放置回弹、删除放大淡出、删除闪光. */
function paintAnimatedNotes(
	roll: Roll,
	state: RollPaintState,
	art: NoteSprites,
	ctx: CanvasRenderingContext2D,
): void {
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	const cellW = cfg.cellW * roll._zoomX();
	const cellH = cfg.cellH * roll._zoomY();
	// 信息栏透明时, 动画音符同样延伸到屏幕左边缘
	const leftClip = roll.trackPanelAlpha < 0.999 ? 0 : pw;
	// 垂直裁剪: 背景模式时延伸到画布顶部, 非背景模式时裁剪到时间栏
	const topClip = backgroundMode() ? 0 : cfg.timelineHeight;
	const now = performance.now();

	for (const anim of roll._noteAnims as AnimQueueItem[]) {
		const progress = Math.min(1, Math.max(0, (now - anim.startTime) / anim.duration));
		const nx = roll._tickToScreen(anim.tick);
		const ny = roll._layerToScreen(anim.layer);
		if (nx + cellW < leftClip || ny + cellH < topClip) continue;

		if (anim.type === 'delete-flash') {
			const eased = easeOutCubic(progress);
			ctx.save();
			ctx.globalAlpha = (1.0 - eased) * 0.6;
			ctx.fillStyle = '#e94560';
			ctx.fillRect(nx, ny, cellW, cellH);
			ctx.restore();
			continue;
		}

		const color = instrumentColorOf(state, anim.instrument ?? 0);
		const animKey = typeof anim.key === 'number' && anim.key >= 0 ? anim.key : anim.layer;
		const pitchLabel = pitchClassLabel(animKey, pitchOptions(state));

		if (anim.type === 'place') {
			// 放置: 0.3 → 1.08 (ease-out-back 末段轻微回弹) → 1.0
			let placeScale = 0.3 + 0.78 * easeOutBack(progress);
			if (progress > 0.75) {
				placeScale = 1.0 - 0.05 * (1 - easeOutCubic((progress - 0.75) / 0.25));
			}
			drawAnimatedNoteBlock(ctx, art, nx, ny, cellW, cellH, color, pitchLabel, placeScale,
				easeOutCubic(progress), false, animKey);
		} else if (anim.type === 'delete') {
			// 删除: 1.0 → 1.25 (ease-out) + alpha 1.0 → 0 (ease-in)
			const eased = easeOutCubic(progress);
			drawAnimatedNoteBlock(ctx, art, nx, ny, cellW, cellH, color, pitchLabel, 1.0 + 0.25 * eased,
				1.0 - eased, true, animKey);
		}
	}
}

/** 缓动: cubic ease-out. */
function easeOutCubic(t: number): number {
	return 1 - Math.pow(1 - t, 3);
}

/** 缓动: ease-out-back (放置动画末段轻微软回弹). */
function easeOutBack(t: number): number {
	const c1 = 1.70158;
	const c3 = c1 + 1;
	return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/** 绘制动画中的音符块 (legacy `_drawNoteBlockAnim`): 固定小号音高标签, 不受音符显示设置影响. */
function drawAnimatedNoteBlock(
	ctx: CanvasRenderingContext2D,
	art: NoteSprites,
	x: number,
	y: number,
	w: number,
	h: number,
	color: string,
	pitchLabel: string,
	scale: number,
	alpha: number,
	isDelete: boolean,
	pitchKey: number,
): void {
	ctx.save();
	ctx.shadowColor = 'rgba(0,0,0,0)';
	ctx.shadowBlur = 0;
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = 0;
	ctx.globalAlpha = alpha;
	const cx = x + w / 2;
	const cy = y + h / 2;
	ctx.translate(cx, cy);
	ctx.scale(scale, scale);
	ctx.translate(-cx, -cy);

	const pad = 1;
	const bx = x + pad;
	const by = y + pad;
	const bw = w - pad * 2;
	const bh = h - pad * 2;

	// 底色
	ctx.fillStyle = color;
	ctx.fillRect(bx, by, bw, bh);

	// 纹理 (单次绘制, 避免 multiply 在低端设备上过于昂贵)
	if (spriteReady(art.block)) {
		ctx.globalAlpha = alpha * 0.4;
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(art.block, 0, 0, art.block.naturalWidth, art.block.naturalHeight, bx, by, bw, bh);
	}

	// 音高标签左上角; 超出标准音域时用深色描边 + 红色文字 (性能优于 shadowBlur)
	ctx.globalAlpha = alpha;
	if (bw > 12) {
		const labelSize = Math.max(7, Math.min(bw * 0.35, 11));
		const outOfRange = (typeof pitchKey === 'number')
			&& (pitchKey < MINECRAFT_PITCH_MIN || pitchKey > MINECRAFT_PITCH_MAX);
		ctx.font = 'bold ' + labelSize + 'px "Segoe UI", sans-serif';
		ctx.textAlign = 'left';
		ctx.textBaseline = 'top';
		if (outOfRange) {
			ctx.strokeStyle = 'rgba(0,0,0,0.8)';
			ctx.lineWidth = 2;
			ctx.strokeText(pitchLabel, bx + 2, by + 2);
			ctx.fillStyle = '#ff5555';
		} else {
			ctx.fillStyle = '#ffffff';
		}
		ctx.fillText(pitchLabel, bx + 2, by + 2);
	}

	// 边框
	if (isDelete) {
		ctx.strokeStyle = 'rgba(233,69,96,' + alpha + ')';
		ctx.lineWidth = 2;
	} else {
		ctx.strokeStyle = 'rgba(0,0,0,' + (alpha * 0.5) + ')';
		ctx.lineWidth = 1;
	}
	ctx.strokeRect(bx, by, bw, bh);

	ctx.restore();
}

// ============ 延音预览 / 查找高亮 ============
/** 绘制延音放置预览 (legacy `_drawSustainPreview`): 半透明块, 叠加音量透明度. */
function paintSustainPreview(roll: Roll, state: RollPaintState, ctx: CanvasRenderingContext2D): void {
	const cells = roll._hoverSustainCells;
	if (!cells || cells.length === 0) return;
	if (roll.currentTool !== 'brush' && roll.currentTool !== 'default') return;
	if (!state.brushConfig || state.brushConfig.mode !== 'sustain') return;
	const cfg = roll._cfg;
	const w = roll.displayWidth;
	const h = roll.displayHeight;
	const cellW = cfg.cellW * roll._zoomX();
	const cellH = cfg.cellH * roll._zoomY();
	const pw = roll._currentPanelWidth;
	for (const cell of cells) {
		const sx = roll._tickToScreen(cell.tick);
		const sy = roll._layerToScreen(cell.layer);
		if (sx + cellW < pw || sx > w || sy + cellH < cfg.timelineHeight || sy > h) continue;
		const alpha = 0.35 * velocityToOpacity(roll, cell.velocity);
		ctx.fillStyle = 'rgba(120, 200, 255,' + alpha.toFixed(3) + ')';
		ctx.fillRect(sx + 1, sy + 1, Math.max(1, cellW - 2), Math.max(1, cellH - 2));
	}
}

/** 绘制查找浮层: 当前命中的音符高亮 (legacy `_drawFindHighlight`). */
function paintFindHighlight(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const id = roll._findHighlightId;
	if (id === null || id === undefined) return;
	const note = roll.notes.find((candidate) => candidate.id === id);
	if (!note) return;
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	const w = roll.displayWidth;
	const h = roll.displayHeight;
	const cellW = cfg.cellW * roll._zoomX();
	const cellH = cfg.cellH * roll._zoomY();
	const x = roll._tickToScreen(note.tick);
	const y = roll._layerToScreen(note.layer);
	if (x + cellW < pw || x > w || y + cellH < cfg.timelineHeight || y > h) return;
	ctx.save();
	ctx.fillStyle = 'rgba(255, 214, 70, 0.25)';
	ctx.fillRect(x + 1, y + 1, cellW - 2, cellH - 2);
	ctx.strokeStyle = 'rgba(255, 214, 70, 0.95)';
	ctx.lineWidth = 2;
	ctx.strokeRect(x + 1, y + 1, cellW - 2, cellH - 2);
	ctx.restore();
}

// ============ 播放头 ============
/** 播放头屏幕 x: 居中跟随锁定成功时钉在左侧 1/3, 其余情况按真实位置 (legacy `_playheadDrawX`). */
function playheadDrawX(roll: Roll, tick: number): number {
	const w = roll.displayWidth;
	const pw = roll._editOriginX();
	const cellW = roll._cfg.cellW * roll._zoomX();
	const real = tick * cellW - roll.scrollX + pw;
	if (!(cellW > 0) || !roll.isPlaying) return real;
	if (roll._playbackViewHold || roll._playbackReturnRAF) return real;
	const follow = roll._followState();
	if (!follow.centered) return real;
	// 与 _followScrollTarget 同一套量化与夹取规则
	const target = (follow.mode === 'tick' ? Math.floor(tick) : tick) * cellW - (w - pw) / 3;
	if (target < 0 || target > roll._getMaxScrollX()) return real;
	return pw + (w - pw) / 3;
}

/** 播放头竖线 + 三角 (主画布与覆盖层共用, 顶部/底部布局自动镜像). */
function paintPlayheadLine(roll: Roll, ctx: CanvasRenderingContext2D, x: number): void {
	if (!Number.isFinite(x)) return;
	const top = roll.timelineAtBottom ? roll._editAreaTop() : roll._baseTimelineHeight;
	const bottom = roll.timelineAtBottom ? roll._editAreaBottom() : roll.displayHeight;
	ctx.save();
	ctx.strokeStyle = '#e94560';
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(x, top);
	ctx.lineTo(x, bottom);
	ctx.stroke();
	// 亮色辅助线 (模拟发光, 无 shadow 开销)
	ctx.strokeStyle = 'rgba(255, 100, 130, 0.4)';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(x - 1, top);
	ctx.lineTo(x - 1, bottom);
	ctx.stroke();
	// 三角: 底部布局向下伸展, 顶部布局向上伸展 (镜像)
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
