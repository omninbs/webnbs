/**
 * The track panel's drawing kit: the widened view, the row geometry, the button state and the
 * canvas primitives every row draws with.
 *
 * A row painter needs more of the roll than `Roll` declares — hover/press hits, the glow and name
 * caches, the add-button animation, the dragged layer — so the panel reads them under the legacy
 * field names through `PanelStateFields`; all fields are optional, so a gesture port can write the
 * same names without changing this module. The button geometry and the interaction state live here
 * rather than in the painter because the hit test and the draw pass must agree on the same numbers
 * and the same 0/1/2 button state.
 *
 * The primitives take a context and numbers (or a label and a width) and nothing else: the volume
 * knob, the drag grip, the delete chip, the row divider, the label truncation and the colour
 * helpers are the legacy `_drawVolumeKnob` / `_drawTrackDragHandle` / `_roundRectCorners` bodies
 * with the same colours, radii and pixel arithmetic.
 */

import { INSTRUMENT_COLORS, MINECRAFT_PITCH_MAX, MINECRAFT_PITCH_MIN } from './config';
import type { PlayHighlight, Roll } from './roll';
import type { AudioClip, SegmentLane } from './view';

// ============ 面板状态字段 (Roll 尚未声明) ============
/** 按钮热区标识: 面板按钮的悬浮/按下状态按键 + 类型记录. */
export interface PanelButtonHit {
	layer: number;
	type: string;
}

/**
 * 音轨面板需要、但 `Roll` 目前没有声明的字段.
 *
 * 全部可选: 缺省时面板按「无悬浮/无按下、缓存为空、下拉按钮收起」绘制. 字段名沿用 legacy,
 * 将来手势模块接管交互时直接写同一批字段即可, 不需要改本模块.
 */
export interface PanelStateFields {
	_trackPanelHover?: PanelButtonHit | null;
	_trackPanelPressed?: PanelButtonHit | null;
	_btnGlowMap?: Record<string, number>;
	_trackNameCache?: Record<string, string>;
	_customColorMap?: Record<number, string>;
	_addEntryBtnRect?: { x: number; y: number; w: number; h: number } | null;
	_addEntryMenuOpen?: 'up' | 'down' | null;
	_addEntryScale?: number;
	_addEntryChevAngle?: number;
	_annColorSig?: string;
	_draggedTrackLayer?: number;
	_dragTargetLayer?: number;
}

/** `Roll` 加上面板私有状态后的视图. */
export type PanelRoll = Roll & PanelStateFields;

/** 片段轨道行: 引擎只拿到 `SegmentLane`, 颜色由应用层的轨道数据携带. */
export interface ColorableSegmentLane extends SegmentLane {
	color?: string;
}

/** 播放高亮实例: legacy 在触发时附带音色色 / 音调 / 音量, `Roll` 的类型只声明了时间窗. */
export interface TrackHighlightEntry extends PlayHighlight {
	color?: string;
	key?: number;
	volume?: number;
}

// ============ 布局 ============
/** 一条 NBS 轨道行的按钮几何 (绘制与命中判定共用同一份数字). */
export interface TrackButtonLayout {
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
}

/** 歌词/音频轨道行的按钮几何: 只有删除与拖动手柄, 没有静音/音量/全选. */
export interface LyricLaneButtonLayout {
	btnSize: number;
	dragX: number;
	dragW: number;
	deleteX: number;
	deleteW: number;
	nameStart: number;
	nameEnd: number;
}

/** 一帧内所有行共用的绘制参数. */
export interface PanelFrame {
	roll: PanelRoll;
	ctx: CanvasRenderingContext2D;
	/** 面板宽度. */
	pw: number;
	/** 画布高度. */
	h: number;
	/** 编辑区上边界 (时间栏高度). */
	top: number;
	/** 行高 (cellH × zoomY). */
	cellH: number;
	layout: TrackButtonLayout;
	annColors: Record<number, string>;
	showAnnInPanel: boolean;
}

/** 计算一条 NBS 轨道行的按钮位置 (legacy `_getTrackButtonLayout`; view.ts 不提供, 本地移植): 桌面端为名称/音量/M/全选/删除/拖动柄, 移动端收成 全选/拖动/更多. */
export function getTrackButtonLayout(roll: Roll, cellH: number): TrackButtonLayout {
	const pw = roll._currentPanelWidth;
	// 触控端按钮放大到 ≥16px, 保证手指能稳定点中 (桌面保持紧凑样式)
	const btnSize = roll._isDesktop
		? Math.min(14, cellH * 0.55)
		: Math.max(16, Math.min(22, cellH * 0.66));

	if (roll._isDesktop && pw >= 220) {
		const rightMargin = 4;
		const btnGap = 1;
		const btnW = 16;
		const btnH = Math.min(20, cellH * 0.7);
		const dragW = 14;
		// 音量区: 旋钮 + 数值, 宽度固定并紧贴 M 按钮左侧 (含 2px 间隙)
		const volAreaW = 48;

		let x = pw - rightMargin;
		const dragX = x - dragW; x -= dragW + btnGap;
		const deleteX = x - btnW; x -= btnW + btnGap;
		const selectX = x - btnW; x -= btnW + btnGap;
		// 静音/独奏合并为一个圆形开关: 左键静音, 右键独奏
		const muteX = x - btnW;
		const volEnd = muteX - 2;
		// 名称区至少保留 44px, 避免窄面板下音量区把名称挤没
		const volStart = Math.max(8 + 44, volEnd - volAreaW);

		const nameStart = 8;
		const nameEnd = volStart - 4;

		return {
			btnSize: btnH,
			isDesktop: true,
			nameStart: nameStart,
			nameEnd: nameEnd,
			volStart: volStart, volEnd: volEnd,
			muteX: muteX, muteW: btnW,
			selX: selectX, selW: btnW,
			deleteX: deleteX, deleteW: btnW,
			dragX: dragX, dragW: dragW,
			moreX: -1, moreW: 0,
			crowded: false,
		};
	}

	const gap = 3;
	const smallW = btnSize;
	let selW = smallW;
	const moreW = smallW;

	// 从右到左排列: 更多(⋮) → 拖动手柄 → 全选
	// M/S/音量/删除 收起在"更多"菜单中, 避免小屏幕按钮溢出
	let x = pw - 2;
	let moreX = x - moreW; x -= moreW + gap;
	let dragX = x - smallW; x -= smallW + gap;  // 拖动手柄
	let selX = x - selW; x -= selW + gap;

	// 动态拥挤度检测: 名称区域至少需要 30px 才不拥挤
	let nameEnd = x;
	const nameStart = 6;
	const nameSpace = nameEnd - nameStart;
	const crowded = nameSpace < 30;

	// 仍然拥挤时隐藏全选按钮, 保留更多和拖动手柄
	if (crowded) {
		x = pw - 2;
		moreX = x - moreW; x -= moreW + gap;
		dragX = x - smallW; x -= smallW + gap;
		selX = -1; selW = 0;  // 标记隐藏
		nameEnd = x;
	}

	return {
		btnSize: btnSize,
		isDesktop: false,
		nameStart: nameStart,
		nameEnd: nameEnd,
		volStart: 0, volEnd: 0,
		muteX: 0, muteW: 0,
		selX: selX, selW: selW,
		deleteX: 0, deleteW: 0,
		dragX: dragX, dragW: smallW,
		moreX: moreX, moreW: moreW,
		crowded: crowded,
	};
}

/** 计算一条歌词/音频轨道行的按钮位置 (legacy `_getLyricLaneButtonLayout`; view.ts 不提供, 本地移植): 只有 删除 + 拖动柄, 尺寸与 NBS 轨道行一致. */
export function getLyricLaneButtonLayout(roll: Roll, cellH: number): LyricLaneButtonLayout {
	const pw = roll._currentPanelWidth;
	const btnH = roll._isDesktop ? Math.min(20, cellH * 0.7) : Math.min(14, cellH * 0.55);
	const btnW = 16;
	const dragW = roll._isDesktop ? 14 : Math.min(14, cellH * 0.55);
	const rightMargin = roll._isDesktop ? 4 : 2;
	const gap = roll._isDesktop ? 1 : 3;
	let x = pw - rightMargin;
	const dragX = x - dragW; x -= dragW + gap;
	const deleteX = x - btnW; x -= btnW + gap;
	return {
		btnSize: btnH,
		dragX: dragX, dragW: dragW,
		deleteX: deleteX, deleteW: btnW,
		nameStart: 6,
		nameEnd: Math.max(42, x - 2),
	};
}

// ============ 按钮状态 / 缓动 ============
/** 按钮交互状态 (legacy `_trackBtnState`; view.ts 不提供, 本地移植): 0=正常, 1=悬浮, 2=按下. */
export function buttonState(roll: PanelRoll, layer: number, type: string): number {
	const pressed = roll._trackPanelPressed;
	if (pressed && pressed.layer === layer && pressed.type === type) return 2;
	const hover = roll._trackPanelHover;
	if (hover && hover.layer === layer && hover.type === type) return 1;
	return 0;
}

/** 按钮高亮缓动 (legacy `_btnGlow`; view.ts 不提供, 本地移植) 0..1: 悬浮约 0.62, 按下 1, 松开回落; 收敛前标记需要下一帧. */
export function buttonGlow(roll: PanelRoll, layer: number, type: string): number {
	const key = layer + ':' + type;
	const glowMap = roll._btnGlowMap || (roll._btnGlowMap = {});
	const state = buttonState(roll, layer, type);
	const target = state === 2 ? 1 : (state === 1 ? 0.62 : 0);
	let cur = glowMap[key];
	if (cur === undefined) cur = target;
	if (roll._reduceMotion) {
		cur = target;
	} else if (Math.abs(target - cur) > 0.012) {
		cur += (target - cur) * 0.28;
		roll._btnGlowDirty = true;
	} else {
		cur = target;
	}
	if (cur < 0.001) {
		delete glowMap[key];
		return 0;
	}
	glowMap[key] = cur;
	return cur;
}

/** 把上一帧残留的高亮值向目标收敛 (移出按钮后也能淡出). */
export function settleButtonGlows(panel: PanelRoll): void {
	const glowMap = panel._btnGlowMap;
	if (!glowMap) return;
	for (const key of Object.keys(glowMap)) {
		const parts = key.split(':');
		buttonGlow(panel, parseInt(parts[0], 10), parts[1]);
	}
}

/** 按钮悬浮/按下高亮辅助 (平滑缓动, 覆盖在按钮底色上, 不遮挡文字/图标). */
export function paintButtonGlow(frame: PanelFrame, layer: number, type: string, x: number, y: number, w: number, h: number): void {
	const glow = buttonGlow(frame.roll, layer, type);
	if (glow <= 0.01) return;
	frame.ctx.fillStyle = 'rgba(255,255,255,' + (0.28 * glow).toFixed(3) + ')';
	frame.ctx.fillRect(x, y, w, h);
}

/** 添加按钮的按下缩放缓动: 按下缩到 0.94, 松手回弹; 菜单展开期间保持原尺寸. */
export function addEntryScale(roll: PanelRoll, btnState: number, openDir: string | null): number {
	const target = (btnState === 2 && !openDir) ? 0.94 : 1;
	let cur = roll._addEntryScale === undefined ? 1 : roll._addEntryScale;
	if (roll._reduceMotion) {
		cur = target;
		roll._addEntryScale = cur;
	} else if (Math.abs(target - cur) > 0.003) {
		cur += (target - cur) * 0.3;
		roll._addEntryScale = cur;
		roll.requestRender();
	} else {
		roll._addEntryScale = target;
		cur = target;
	}
	return cur;
}

/** 添加按钮 chevron 的翻转缓动: 展开时转向 π (朝上), 收起时回到 0. */
export function addEntryChevronAngle(roll: PanelRoll, openDir: string | null): number {
	const target = openDir ? Math.PI : 0;
	let cur = roll._addEntryChevAngle || 0;
	if (roll._reduceMotion) {
		cur = target;
		roll._addEntryChevAngle = cur;
	} else if (Math.abs(target - cur) > 0.02) {
		cur += (target - cur) * 0.3;
		roll._addEntryChevAngle = cur;
		roll.requestRender();
	} else {
		roll._addEntryChevAngle = target;
		cur = target;
	}
	return cur;
}

// ============ 颜色 / 数据查找 ============
/** 获取乐器颜色 (legacy `_getInstrumentColor`; Roll 不提供, 本地移植): 自定义音色优先用用户设置色 (若应用层已注入), 其余用内置色板取模. */
export function instrumentColor(roll: PanelRoll, instrument: number): string {
	if (instrument >= 20) {
		const custom = roll._customColorMap;
		if (custom && custom[instrument]) return custom[instrument];
	}
	return INSTRUMENT_COLORS[instrument % INSTRUMENT_COLORS.length];
}

/** 播放高亮的音量 (0..100); 旧类型不携带该字段时按满音量定位. */
export function highlightVolumeOf(highlight: TrackHighlightEntry): number {
	return typeof highlight.volume === 'number' && Number.isFinite(highlight.volume) ? highlight.volume : 100;
}

/** 层号 → 片段轨道颜色 (legacy `_getAnnColorMap` 的本地兜底: 不读应用状态, 只用注入的分组与轨道色); 无颜色归属时返回空表. */
export function annColorMap(roll: PanelRoll): Record<number, string> {
	const lanes = roll.segmentLanes as ColorableSegmentLane[];
	const groups = roll._nbsLayerGroups || [];
	let sig = roll.trackCount + '|';
	for (const lane of lanes) sig += (lane.id || '') + ':' + (lane.color || '') + ',';
	for (const group of groups) sig += group.lane + ':' + group.from + ':' + group.to + ',';
	if (roll._annColorCache && roll._annColorSig === sig) return roll._annColorCache;

	const map: Record<number, string> = {};
	for (const group of groups) {
		const lane = lanes[group.lane];
		if (!lane || lane.special) continue;
		const color = typeof lane.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(lane.color) ? lane.color : null;
		if (!color) continue;
		for (let layer = group.from; layer <= group.to; layer++) map[layer] = color;
	}
	roll._annColorCache = map;
	roll._annColorSig = sig;
	return map;
}

/** 在音频块列表里按 id 找块 (legacy `_findAudioById`; view.ts 不提供, 本地移植; 面板只用于高亮所在轨道). */
export function findAudioById(roll: Roll, id: string | null): AudioClip | null {
	if (id == null) return null;
	for (const clip of roll.audioClips) {
		if (clip.id === id) return clip;
	}
	return null;
}

// ============ 图形辅助 ============
/** 音量旋钮 (legacy `_drawVolumeKnob`; view.ts 不提供, 本地移植; canvas 版, 视觉与片段模式侧栏旋钮一致): 270° 弧 + 中心圆盘 + 指针. */
export function drawVolumeKnob(ctx: CanvasRenderingContext2D, x: number, cy: number, d: number, val: number, muted: boolean, hover: boolean): void {
	const r = Math.max(5, d / 2);
	const cx = x + r;
	const start = Math.PI * 0.75;          // 左下 (对应 CSS conic 225deg)
	const sweep = Math.PI * 1.5;           // 顺时针 270°
	const ratio = Math.max(0, Math.min(1, (val || 0) / 100));
	// 轨道弧
	ctx.beginPath();
	ctx.arc(cx, cy, r - 1, start, start + sweep);
	ctx.strokeStyle = muted ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.16)';
	ctx.lineWidth = 2;
	ctx.lineCap = 'round';
	ctx.stroke();
	// 数值弧
	if (ratio > 0) {
		ctx.beginPath();
		ctx.arc(cx, cy, r - 1, start, start + sweep * ratio);
		ctx.strokeStyle = muted ? 'rgba(255,255,255,0.25)'
			: (val <= 0 ? '#ed5700' : (hover ? '#6fa9e6' : '#6fa9e6'));
		ctx.lineWidth = 2;
		ctx.lineCap = 'round';
		ctx.stroke();
	}
	// 中心圆盘
	ctx.beginPath();
	ctx.arc(cx, cy, Math.max(2.5, r - 3.6), 0, Math.PI * 2);
	ctx.fillStyle = '#262626';
	ctx.fill();
	// 指针
	const ang = start + sweep * ratio;
	ctx.beginPath();
	ctx.moveTo(cx + Math.cos(ang) * (r * 0.35), cy + Math.sin(ang) * (r * 0.35));
	ctx.lineTo(cx + Math.cos(ang) * (r - 2.4), cy + Math.sin(ang) * (r - 2.4));
	ctx.strokeStyle = muted ? 'rgba(255,255,255,0.35)' : '#f2f2f2';
	ctx.lineWidth = 1.4;
	ctx.lineCap = 'round';
	ctx.stroke();
	ctx.lineCap = 'butt';
}

/** 轨道拖动手柄 (legacy `_drawTrackDragHandle`; view.ts 不提供, 本地移植): 桌面端淡色 6 点 grip dots; 移动端浅底 + ≡ 三横线. */
export function drawTrackDragHandle(ctx: CanvasRenderingContext2D, x: number, w: number, h: number, cy: number, isDesktop: boolean): void {
	const cx = x + w / 2;
	const gripInk = 'rgba(255, 255, 255, 0.26)';
	if (isDesktop) {
		// 多排点 grip dots 图标, 代表防滑/可拖拽; 收敛为背景级淡色, 不与按钮抢注意力
		const dH = h * 0.65;
		const colGap = 5;
		const rowGap = dH / 2;
		ctx.fillStyle = gripInk;
		for (let dr = 0; dr < 3; dr++) {
			for (let dc = 0; dc < 2; dc++) {
				const dx = cx + (dc - 0.5) * colGap;
				const dy = cy + (dr - 1) * rowGap;
				ctx.beginPath();
				ctx.arc(dx, dy, 1.3, 0, Math.PI * 2);
				ctx.fill();
			}
		}
		return;
	}
	// ≡ 图标, 长按拖动调整顺序
	ctx.fillStyle = 'rgba(255,255,255,0.08)';
	ctx.fillRect(x, cy - h / 2, h, h);
	ctx.strokeStyle = gripInk;
	ctx.lineWidth = 1.2;
	ctx.lineCap = 'round';
	const s = h * 0.25;
	ctx.beginPath();
	ctx.moveTo(cx - s, cy - s * 0.7);
	ctx.lineTo(cx + s, cy - s * 0.7);
	ctx.moveTo(cx - s, cy);
	ctx.lineTo(cx + s, cy);
	ctx.moveTo(cx - s, cy + s * 0.7);
	ctx.lineTo(cx + s, cy + s * 0.7);
	ctx.stroke();
}

/** 删除按钮 (✕): 淡底 + 红描边, NBS 轨道 / 歌词轨道 / 音频轨道共用. */
export function paintDeleteChip(frame: PanelFrame, layer: number, type: string, x: number, textY: number, w: number, h: number): void {
	const { ctx } = frame;
	ctx.fillStyle = 'rgba(255,255,255,0.06)';
	ctx.fillRect(x, textY - h / 2, w, h);
	paintButtonGlow(frame, layer, type, x, textY - h / 2, w, h);
	ctx.strokeStyle = 'rgba(237,87,0,0.5)';
	ctx.lineWidth = 0.5;
	ctx.strokeRect(x, textY - h / 2, w, h);
	ctx.fillStyle = '#ed5700';
	ctx.font = 'bold ' + Math.max(8, Math.min(12, h * 0.65)) + 'px "Segoe UI", sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText('✕', x + w / 2, textY);
}

/** 行分隔线 (NBS / 歌词 / 音频轨道行共用). */
export function paintRowDivider(ctx: CanvasRenderingContext2D, pw: number, bottom: number): void {
	ctx.strokeStyle = 'rgba(255,255,255,0.04)';
	ctx.lineWidth = 0.5;
	ctx.beginPath();
	ctx.moveTo(0, bottom - 0.5);
	ctx.lineTo(pw, bottom - 0.5);
	ctx.stroke();
}

/** 四角独立圆角的矩形路径 (legacy `_roundRectCorners`; view.ts 不提供, 本地移植; 下拉按钮展开时, 与菜单相接的一侧变直角). */
export function roundRectCorners(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, tl: number, tr: number, br: number, bl: number): void {
	const m = Math.min(w, h) / 2;
	const tlR = Math.max(0, Math.min(tl, m));
	const trR = Math.max(0, Math.min(tr, m));
	const brR = Math.max(0, Math.min(br, m));
	const blR = Math.max(0, Math.min(bl, m));
	ctx.beginPath();
	ctx.moveTo(x + tlR, y);
	ctx.lineTo(x + w - trR, y);
	if (trR) ctx.arcTo(x + w, y, x + w, y + trR, trR);
	ctx.lineTo(x + w, y + h - brR);
	if (brR) ctx.arcTo(x + w, y + h, x + w - brR, y + h, brR);
	ctx.lineTo(x + blR, y + h);
	if (blR) ctx.arcTo(x, y + h, x, y + h - blR, blR);
	ctx.lineTo(x, y + tlR);
	if (tlR) ctx.arcTo(x, y, x + tlR, y, tlR);
	ctx.closePath();
}

/** 按可用宽度截断标签 (legacy 统一补 '..'): 歌词/音频轨道行与音轨名称共用. */
export function truncateLabel(ctx: CanvasRenderingContext2D, label: string, maxWidth: number): string {
	let drawn = label;
	if (ctx.measureText(drawn).width > maxWidth) {
		while (drawn.length > 1 && ctx.measureText(drawn + '..').width > maxWidth) {
			drawn = drawn.slice(0, -1);
		}
		drawn += '..';
	}
	return drawn;
}

/** 音轨名称截断: 结果按「名称|可用宽度|字体」缓存, 避免每帧对每个可见行逐字符 measureText. */
export function truncateTrackName(roll: PanelRoll, ctx: CanvasRenderingContext2D, name: string, maxTextW: number): string {
	let cache = roll._trackNameCache || (roll._trackNameCache = {});
	const key = name + '|' + maxTextW + '|' + ctx.font;
	const cached = cache[key];
	if (cached !== undefined) return cached;

	const displayName = truncateLabel(ctx, name, maxTextW);
	// 上限约 512 条, 超出后整体清空 (与音频块标签缓存策略一致)
	if (Object.keys(cache).length >= 512) cache = roll._trackNameCache = {};
	cache[key] = displayName;
	return displayName;
}

/** Minecraft 音域 F#3(33) ~ F#5(57) 映射到面板横向位置 (legacy `_pitchToPanelX`; view.ts 不提供, 本地移植); 超出音域时贴左/贴右. */
export function pitchToPanelX(key: number | undefined, pw: number): number {
	const pitch = Number(key);
	if (!Number.isFinite(pitch)) return pw * 0.5;
	const span = MINECRAFT_PITCH_MAX - MINECRAFT_PITCH_MIN;
	let frac = (pitch - MINECRAFT_PITCH_MIN) / span;
	if (frac < 0) frac = 0;
	if (frac > 1) frac = 1;
	return pw * frac;
}

/** hex 颜色 + 透明度 → rgba 字符串 (legacy `_colorWithAlpha`; view.ts 不提供, 本地移植, 用于渐变淡出). */
export function colorWithAlpha(color: string, alpha: number): string {
	const src = String(color || '#6fa9e6').trim();
	if (src.charAt(0) === '#') {
		let hex = src.slice(1);
		if (hex.length === 3) hex = hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
		const r = parseInt(hex.slice(0, 2), 16);
		const g = parseInt(hex.slice(2, 4), 16);
		const b = parseInt(hex.slice(4, 6), 16);
		if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
			return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha.toFixed(3) + ')';
		}
	}
	return src;
}
