/**
 * Track panel painter: the left chrome of the roll.
 *
 * Paints the panel backdrop and its right divider, then one row per NBS track — instrument colour
 * bar, annotated name, volume knob, mute/solo circle, select-all and delete chips, drag grip —
 * followed by the lyric and audio lane rows, the add-track drop button and the reorder indicators.
 * It runs after the grid and the notes, so it covers whatever scrolls under the panel.
 *
 * This is the legacy `_drawTrackPanel` and its helpers, with the same draw order, colours, font
 * strings and pixel arithmetic. Interaction state the roll does not declare yet (button hover and
 * press, glow easing, the name-truncation cache and the add-button animation) is read and written
 * under the legacy field names through a widened view, so a gesture port can share it; no other
 * module is touched.
 *
 * Only the panel itself lives here: the lyric and audio *blocks* of the content area are painted by
 * `paint-notes`, which runs before this pass, exactly as the legacy render order separates them from
 * the lyric/audio *rows* this file draws.
 */

import { INSTRUMENT_COLORS, MINECRAFT_PITCH_MAX, MINECRAFT_PITCH_MIN } from './config';
import type { PlayHighlight, Roll } from './roll';
import type { AudioClip, AudioLane, LyricLane, SegmentLane } from './view';

// ============ 面板状态字段 (Roll 尚未声明) ============
/** 按钮热区标识: 面板按钮的悬浮/按下状态按键 + 类型记录. */
interface PanelButtonHit {
	layer: number;
	type: string;
}

/**
 * 音轨面板需要、但 `Roll` 目前没有声明的字段.
 *
 * 全部可选: 缺省时面板按「无悬浮/无按下、缓存为空、下拉按钮收起」绘制. 字段名沿用 legacy,
 * 将来手势模块接管交互时直接写同一批字段即可, 不需要改本文件.
 */
interface PanelStateFields {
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
type PanelRoll = Roll & PanelStateFields;

/** 片段轨道行: 引擎只拿到 `SegmentLane`, 颜色由应用层的轨道数据携带. */
interface ColorableSegmentLane extends SegmentLane {
	color?: string;
}

/** 播放高亮实例: legacy 在触发时附带音色色 / 音调 / 音量, `Roll` 的类型只声明了时间窗. */
interface TrackHighlightEntry extends PlayHighlight {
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
interface PanelFrame {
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

// ============ 入口 ============
/** 绘制左侧音轨信息栏 (覆盖在音符之上): 背景、NBS 轨道行、歌词/音频轨道行、添加按钮与排序指示. */
export function paintTrackPanel(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const panel = roll as PanelRoll;
	const pw = panel._currentPanelWidth;
	if (pw <= 0) return;  // 面板折叠时不绘制

	const cfg = panel._cfg;
	const h = panel.displayHeight;
	const top = cfg.timelineHeight;

	// 背景 (使用独立的音轨信息栏透明度, 不受面板透明度影响)
	ctx.fillStyle = 'rgba(18, 18, 42, ' + panel.trackPanelAlpha + ')';
	ctx.fillRect(0, top, pw, h - top);

	// 右侧分隔线
	ctx.strokeStyle = 'rgba(255,255,255,0.1)';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(pw - 0.5, top);
	ctx.lineTo(pw - 0.5, h);
	ctx.stroke();

	const cellH = cfg.cellH * panel._zoomY();
	const firstLayer = Math.max(0, Math.floor(panel.scrollY / cellH));
	const lastLayer = Math.ceil((panel.scrollY + h - top) / cellH);

	// 片段轨道标注: 层 -> 片段轨道颜色 (首次加载也能完整取到)
	const annMode = panel.segmentAnnotationMode || 'lane';
	const frame: PanelFrame = {
		roll: panel,
		ctx: ctx,
		pw: pw,
		h: h,
		top: top,
		cellH: cellH,
		layout: getTrackButtonLayout(panel, cellH),
		annColors: annMode !== 'off' ? annColorMap(panel) : {},
		showAnnInPanel: annMode === 'lane' || annMode === 'both',
	};

	// 先让上一帧残留的高亮值向目标收敛 (移出按钮后也能淡出)
	settleButtonGlows(panel);

	for (let layer = firstLayer; layer <= Math.min(panel.trackCount - 1, lastLayer); layer++) {
		paintTrackRow(frame, layer);
	}
	paintLyricRows(frame);
	paintAudioRows(frame);
	paintAddEntryButton(frame);
	paintTrackDragIndicators(frame);
}

// ============ 按钮布局 ============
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

// ============ NBS 轨道行 ============
/** 画一条 NBS 轨道行: 交替底色、播放高亮、选轨高亮、颜色条、名称、按钮与分隔线. */
function paintTrackRow(frame: PanelFrame, layer: number): void {
	const { roll, ctx, pw, top, cellH, layout } = frame;
	const rowY = roll._layerToScreen(layer);
	if (rowY + cellH < top || rowY > frame.h) return;

	const trackInfo = roll.getTrackInfo(layer);
	let color: string = INSTRUMENT_COLORS[0]; // 默认颜色

	// 使用缓存的层→乐器映射 (避免每帧遍历所有音符)
	if (roll._noteIndexDirty) roll._rebuildNoteIndex();
	const instrument = roll._layerInstrument[layer];
	if (instrument !== undefined) color = instrumentColor(roll, instrument);

	// 行背景
	if (trackInfo.muted) {
		ctx.fillStyle = 'rgba(255,255,255,0.02)';
	} else {
		ctx.fillStyle = (roll._trackRowOrEdge(layer) % 2 === 0)
			? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.01)';
	}
	ctx.fillRect(0, rowY, pw, cellH);

	paintTrackHighlights(frame, layer, rowY, trackInfo.muted);
	paintSelectedTrackBand(frame, layer, rowY);

	// 左侧颜色条
	ctx.fillStyle = color;
	ctx.globalAlpha = trackInfo.muted ? 0.3 : 0.7;
	ctx.fillRect(0, rowY, 3, cellH);
	ctx.globalAlpha = 1;

	paintTrackName(frame, layer, rowY, trackInfo.name);

	if (layout.isDesktop) {
		paintDesktopTrackButtons(frame, layer, rowY, trackInfo);
	} else {
		paintMobileTrackButtons(frame, layer, rowY);
	}

	paintRowDivider(ctx, pw, rowY + cellH);
}

/** 播放触发的轨道光带: 同一轨道可有多个实例, 中心按音量或音调定位, 两侧淡出. */
function paintTrackHighlights(frame: PanelFrame, layer: number, rowY: number, muted: boolean): void {
	const { roll, ctx, pw, cellH } = frame;
	// 静音轨道不显示播放特效 (避免误以为仍在发声)
	const highlights = muted ? null : roll._trackHighlights[layer] as TrackHighlightEntry[] | undefined;
	if (!highlights || !highlights.length) return;

	const now = performance.now();
	for (const highlight of highlights) {
		const progress = (now - highlight.startTime) / highlight.duration;
		if (progress >= 1) continue;
		// 单实例透明度按并发数分摊, 避免多层叠加过曝成白色
		const alpha = (1 - progress) * 0.55 / Math.min(3, Math.sqrt(highlights.length));
		const glowColor = roll.trackHighlightColorEnabled ? (highlight.color || '#4cc2ff') : '#4cc2ff';
		// 中心位置: 按音量 或 按音调 (Minecraft 音域 F#3-F#5 线性映射)
		const centerX = roll.trackHighlightPositionMode === 'pitch'
			? pitchToPanelX(highlight.key, pw)
			: pw * (highlightVolumeOf(highlight) / 100);
		const radius = Math.max(20, pw * 0.45);
		const gradient = ctx.createLinearGradient(centerX - radius, 0, centerX + radius, 0);
		gradient.addColorStop(0, colorWithAlpha(glowColor, 0));
		gradient.addColorStop(0.5, colorWithAlpha(glowColor, alpha));
		gradient.addColorStop(1, colorWithAlpha(glowColor, 0));
		ctx.fillStyle = gradient;
		ctx.fillRect(0, rowY, pw, cellH);
	}
}

/** 选轨模式 (演奏模式 / 通用选轨) 下高亮选中的音轨. */
function paintSelectedTrackBand(frame: PanelFrame, layer: number, rowY: number): void {
	const { roll, ctx, pw, cellH } = frame;
	const selected = roll._trackSelectMode ? roll.compressionSelectedLayers
		: (roll.currentTool === 'performance' ? roll.performanceSelectedLayers : null);
	if (!selected || selected.indexOf(layer) < 0) return;
	ctx.fillStyle = 'rgba(76, 194, 255, 0.15)';
	ctx.fillRect(0, rowY, pw, cellH);
	// 左侧高亮条
	ctx.fillStyle = '#4cc2ff';
	ctx.fillRect(0, rowY, 3, cellH);
}

/** 音轨名称 (单行, 静音时仍保持白色) + 所属片段轨道的颜色圆点. */
function paintTrackName(frame: PanelFrame, layer: number, rowY: number, rawName: string): void {
	const { roll, ctx, cellH, layout } = frame;
	const textY = rowY + cellH / 2;
	ctx.fillStyle = '#d0d0d0';
	ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';

	let nameLeft = layout.nameStart;
	// 标注片段轨道信息: 名称前加所属片段轨道颜色的圆点
	const annColor = frame.annColors[layer];
	if (frame.showAnnInPanel && annColor) {
		const dotR = 3.5;
		ctx.beginPath();
		ctx.arc(nameLeft + dotR, textY, dotR, 0, Math.PI * 2);
		ctx.fillStyle = annColor;
		ctx.fill();
		nameLeft += dotR * 2 + 5;
		ctx.fillStyle = '#d0d0d0';
	}

	const maxTextW = layout.nameEnd - nameLeft;
	const displayName = truncateTrackName(roll, ctx, rawName || ('Layer ' + (layer + 1)), maxTextW);
	ctx.fillText(displayName, nameLeft, textY);
}

/** 桌面端一行: 音量旋钮 + 百分比、静音/独奏圆形开关、全选 (A)、删除 (✕)、拖动手柄. */
function paintDesktopTrackButtons(frame: PanelFrame, layer: number, rowY: number, trackInfo: { muted: boolean; solo: boolean; volume: number }): void {
	const { roll, ctx, cellH, layout } = frame;
	const textY = rowY + cellH / 2;
	const btnSize = layout.btnSize;

	// 音量旋钮 (270° 弧 + 指针 + 数值), 按下垂直拖动/滚轮微调/双击复位
	const volW = layout.volEnd - layout.volStart;
	const volY = textY - btnSize / 2;
	const volH = btnSize;
	const volume = trackInfo.volume !== undefined ? trackInfo.volume : 100;
	ctx.fillStyle = 'rgba(255,255,255,0.04)';
	ctx.fillRect(layout.volStart, volY, volW, volH);
	paintButtonGlow(frame, layer, 'volume', layout.volStart, volY, volW, volH);
	// 旋钮贴左, 直径不超过行高; 数值只占用旋钮右侧的剩余空间, 与 M 按钮互不侵占
	const knobD = Math.max(8, Math.min(volH - 2, 18));
	const knobX = layout.volStart + 1;
	drawVolumeKnob(ctx, knobX, textY, knobD, volume,
		!!trackInfo.muted, buttonState(roll, layer, 'volume') > 0);
	const numLeft = knobX + knobD + 3;
	const numRight = layout.volEnd - 1;
	if (numRight - numLeft >= 12) {
		ctx.save();
		ctx.beginPath();
		ctx.rect(numLeft, volY, numRight - numLeft, volH);
		ctx.clip();
		ctx.fillStyle = trackInfo.muted ? '#666' : (volume === 0 ? '#e94560' : '#9fe9e2');
		ctx.font = 'bold 9px "Segoe UI", sans-serif';
		ctx.textAlign = 'right';
		ctx.textBaseline = 'middle';
		ctx.fillText(volume + '%', numRight, textY);
		ctx.restore();
	}

	paintMuteSoloSwitch(frame, layer, textY, trackInfo);

	// 全选本轨音符 (叠加选择); 文字必须居中, 否则 A / ✕ 会偏到按钮右半边
	ctx.textAlign = 'center';
	ctx.fillStyle = 'rgba(78,205,196,0.15)';
	ctx.fillRect(layout.selX, textY - btnSize / 2, layout.selW, btnSize);
	ctx.strokeStyle = 'rgba(78,205,196,0.55)';
	ctx.lineWidth = 0.5;
	ctx.strokeRect(layout.selX, textY - btnSize / 2, layout.selW, btnSize);
	ctx.fillStyle = '#4ecdc4';
	ctx.font = 'bold ' + Math.max(8, Math.min(11, btnSize * 0.62)) + 'px "Segoe UI", sans-serif';
	ctx.fillText('A', layout.selX + layout.selW / 2, textY);

	paintDeleteChip(frame, layer, 'delete', layout.deleteX, textY, layout.deleteW, btnSize);
	// 拖动手柄 (共用 grip dots 绘制)
	drawTrackDragHandle(ctx, layout.dragX, layout.dragW, btnSize, textY, true);
}

/** 静音/独奏圆形开关: 绿色圆点 = 发声, 空心红圈 = 静音; 独奏外圈金色; 悬浮/按下有圆形光晕. */
function paintMuteSoloSwitch(frame: PanelFrame, layer: number, textY: number, trackInfo: { muted: boolean; solo: boolean }): void {
	const { roll, ctx, layout } = frame;
	const swR = Math.max(4, Math.min(layout.muteW, layout.btnSize) / 2 - 1.5);
	const swCx = layout.muteX + layout.muteW / 2;
	ctx.beginPath();
	ctx.arc(swCx, textY, swR, 0, Math.PI * 2);
	if (trackInfo.muted) {
		ctx.fillStyle = 'rgba(255,255,255,0.06)';
		ctx.fill();
		ctx.strokeStyle = 'rgba(233,69,96,0.75)';
		ctx.lineWidth = 1.2;
		ctx.stroke();
	} else {
		ctx.fillStyle = '#3ecf72';
		ctx.fill();
	}
	// 独奏状态: 外圈高亮
	if (trackInfo.solo) {
		ctx.beginPath();
		ctx.arc(swCx, textY, swR + 2, 0, Math.PI * 2);
		ctx.strokeStyle = '#e9c445';
		ctx.lineWidth = 1.2;
		ctx.stroke();
	}
	// 悬停/按下: 圆形光晕 (缓动)
	const muteGlow = buttonGlow(roll, layer, 'mute');
	if (muteGlow > 0.01) {
		ctx.beginPath();
		ctx.arc(swCx, textY, swR + 2 + 2.5 * muteGlow, 0, Math.PI * 2);
		ctx.fillStyle = 'rgba(255,255,255,' + (0.18 * muteGlow).toFixed(3) + ')';
		ctx.fill();
	}
}

/** 移动端一行: 全选 (双勾)、拖动柄 (≡)、更多 (⋮); M/S/音量/删除在更多菜单内. */
function paintMobileTrackButtons(frame: PanelFrame, layer: number, rowY: number): void {
	const { ctx, cellH, layout } = frame;
	const textY = rowY + cellH / 2;
	const btnSize = layout.btnSize;

	if (layout.selX >= 0) {
		ctx.fillStyle = 'rgba(78,205,196,0.15)';
		ctx.fillRect(layout.selX, textY - btnSize / 2, layout.selW, btnSize);
		paintButtonGlow(frame, layer, 'selectall', layout.selX, textY - btnSize / 2, layout.selW, btnSize);
		ctx.strokeStyle = '#4ecdc4';
		ctx.lineWidth = 1.5;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		const cx = layout.selX + layout.selW / 2;
		const cy = textY;
		const s = btnSize * 0.3;
		ctx.beginPath();
		ctx.moveTo(cx - s * 1.2, cy);
		ctx.lineTo(cx - s * 0.5, cy + s * 0.7);
		ctx.lineTo(cx + s * 0.2, cy - s * 0.8);
		ctx.moveTo(cx + s * 0.3, cy);
		ctx.lineTo(cx + s, cy + s * 0.7);
		ctx.lineTo(cx + s * 1.7, cy - s * 0.8);
		ctx.stroke();
	}

	// 拖动手柄 (共用 ≡ 绘制, 长按拖动调整顺序)
	drawTrackDragHandle(ctx, layout.dragX, btnSize, btnSize, textY, false);

	// 更多按钮 (⋮): 点击展开 M/S/音量/删除 菜单
	ctx.fillStyle = 'rgba(255,255,255,0.08)';
	ctx.fillRect(layout.moreX, textY - btnSize / 2, btnSize, btnSize);
	paintButtonGlow(frame, layer, 'more', layout.moreX, textY - btnSize / 2, btnSize, btnSize);
	ctx.fillStyle = '#aaa';
	ctx.font = 'bold ' + Math.max(8, btnSize) + 'px sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText('⋮', layout.moreX + btnSize / 2, textY + 1);
}

/** 删除按钮 (✕): 淡底 + 红描边, NBS 轨道 / 歌词轨道 / 音频轨道共用. */
function paintDeleteChip(frame: PanelFrame, layer: number, type: string, x: number, textY: number, w: number, h: number): void {
	const { ctx } = frame;
	ctx.fillStyle = 'rgba(255,255,255,0.06)';
	ctx.fillRect(x, textY - h / 2, w, h);
	paintButtonGlow(frame, layer, type, x, textY - h / 2, w, h);
	ctx.strokeStyle = 'rgba(233,69,96,0.5)';
	ctx.lineWidth = 0.5;
	ctx.strokeRect(x, textY - h / 2, w, h);
	ctx.fillStyle = '#e94560';
	ctx.font = 'bold ' + Math.max(8, Math.min(12, h * 0.65)) + 'px "Segoe UI", sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText('✕', x + w / 2, textY);
}

// ============ 歌词 / 音频轨道行 ============
/** 画歌词轨道行: 与 NBS 轨道行同高、同底色、同分隔线, 只保留 名称 / 删除 / 拖动排序. */
function paintLyricRows(frame: PanelFrame): void {
	const { roll, ctx, pw, top, cellH } = frame;
	const laneCount = roll._lyricLaneCount();
	if (laneCount <= 0) return;
	const layout = getLyricLaneButtonLayout(roll, cellH);
	const word = '歌词';

	for (let lane = 0; lane < laneCount; lane++) {
		const row = roll._lyricRow(lane);
		const rowY = roll._lyricRowScreenY(lane);   // 含轨道排序动画偏移
		if (rowY + cellH < top || rowY > frame.h) continue;
		const info = roll.lyricLanes[lane] || ({} as LyricLane);

		// 行背景: 与 NBS 轨道行完全相同的奇偶底色 (不额外加歌词色)
		ctx.fillStyle = (row % 2 === 0)
			? 'rgba(255, 255, 255, 0.03)'
			: 'rgba(255, 255, 255, 0.01)';
		ctx.fillRect(0, rowY, pw, cellH);

		const textY = rowY + cellH / 2;
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		// 音符符号 + 轨道名 (中性配色, 与 NBS 轨道行一致)
		ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
		ctx.font = 'bold 11px "Segoe UI", sans-serif';
		ctx.fillText('\u266A', layout.nameStart, textY);

		const maxNameW = Math.max(24, layout.nameEnd - layout.nameStart - 12);
		ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
		const name = truncateLabel(ctx, info.name || (word + ' ' + (lane + 1)), maxNameW);
		ctx.fillStyle = '#d0d0d0';
		ctx.fillText(name, layout.nameStart + 12, textY);

		paintDeleteChip(frame, -(100 + lane), 'lyric-delete', layout.deleteX, textY, layout.deleteW, layout.btnSize);
		drawTrackDragHandle(ctx, layout.dragX, layout.dragW, layout.btnSize, textY, roll._isDesktop);

		paintRowDivider(ctx, pw, rowY + cellH);
	}
}

/** 画音频轨道行: 与歌词轨道行同布局, 符号 🔊 + 青蓝色点缀, 静音态灰显并加 M 标记. */
function paintAudioRows(frame: PanelFrame): void {
	const { roll, ctx, pw, top, cellH } = frame;
	const laneCount = roll._audioLaneCount();
	if (laneCount <= 0) return;
	const layout = getLyricLaneButtonLayout(roll, cellH);
	const word = '音频';

	for (let lane = 0; lane < laneCount; lane++) {
		const row = roll._rowIndexOfAudio(lane);
		const rowY = roll._audioRowScreenY(lane);   // 含轨道排序动画偏移
		if (rowY + cellH < top || rowY > frame.h) continue;
		const info = roll.audioLanes[lane] || ({} as AudioLane);

		// 行背景: 与 NBS/歌词轨道行相同的奇偶底色
		ctx.fillStyle = (row % 2 === 0)
			? 'rgba(255, 255, 255, 0.03)'
			: 'rgba(255, 255, 255, 0.01)';
		ctx.fillRect(0, rowY, pw, cellH);

		// 选中音频块所在轨道高亮 (青蓝)
		if (roll.audioSelectedId != null) {
			const selectedClip = findAudioById(roll, roll.audioSelectedId);
			if (selectedClip && (selectedClip.lane || 0) === lane) {
				ctx.fillStyle = 'rgba(61, 157, 184, 0.14)';
				ctx.fillRect(0, rowY, pw, cellH);
			}
		}

		const textY = rowY + cellH / 2;
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		// 🔊 符号 + 轨道名 (青蓝色点缀; 静音态灰显)
		ctx.fillStyle = 'rgba(109, 200, 220, 0.55)';
		ctx.font = 'bold 10px "Segoe UI", sans-serif';
		ctx.fillText('\uD83D\uDD0A', layout.nameStart, textY);

		const maxNameW = Math.max(24, layout.nameEnd - layout.nameStart - 14);
		ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
		const name = truncateLabel(ctx, info.name || (word + ' ' + (lane + 1)), maxNameW);
		ctx.fillStyle = info.muted ? 'rgba(255, 255, 255, 0.32)' : '#d0d0d0';
		ctx.fillText(name, layout.nameStart + 14, textY);
		if (info.muted) {
			ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
			ctx.font = 'bold 9px "Segoe UI", sans-serif';
			ctx.textAlign = 'left';
			// 名称宽度按当前 (9px bold) 字体测量, 与 legacy 的求值顺序一致
			ctx.fillText('M', layout.nameStart + 14 + ctx.measureText(name).width + 6, textY);
		}

		paintDeleteChip(frame, -(200 + lane), 'audio-delete', layout.deleteX, textY, layout.deleteW, layout.btnSize);
		drawTrackDragHandle(ctx, layout.dragX, layout.dragW, layout.btnSize, textY, roll._isDesktop);

		paintRowDivider(ctx, pw, rowY + cellH);
	}
}

// ============ 「+ 添加」下拉按钮 ============
/** 画轨道最下方的添加按钮: 按下缩放、展开时 chevron 翻转、与下拉层相接一侧变直角. */
function paintAddEntryButton(frame: PanelFrame): void {
	const { roll, ctx, pw, h, top, cellH } = frame;
	const addTrackY = roll._rowCount() * cellH - roll.scrollY + top;
	const addBtnH = 24;
	roll._addEntryBtnRect = null;

	if (!(addTrackY + addBtnH < h && roll.trackCount > 0)) return;

	// 宽度固定 (面板足够宽时恒为 148), 避免面板微调时按钮忽宽忽窄
	const addBtnW = Math.min(148, Math.max(60, pw - 16));
	const addBtnX = Math.max(4, Math.round((pw - addBtnW) / 2));
	const btnY = Math.round(addTrackY + 5);
	roll._addEntryBtnRect = { x: addBtnX, y: btnY, w: addBtnW, h: addBtnH };

	const openDir = roll._addEntryMenuOpen || null;
	const btnState = buttonState(roll, -3, 'addentry');
	const curScale = addEntryScale(roll, btnState, openDir);
	const angle = addEntryChevronAngle(roll, openDir);

	ctx.save();
	ctx.translate(addBtnX + addBtnW / 2, btnY + addBtnH / 2);
	ctx.scale(curScale, curScale);
	ctx.translate(-(addBtnX + addBtnW / 2), -(btnY + addBtnH / 2));
	const addRadius = Math.min(6, addBtnH / 2);
	const addTl = (openDir === 'up') ? 0 : addRadius;
	const addTr = (openDir === 'up') ? 0 : addRadius;
	const addBr = (openDir === 'down') ? 0 : addRadius;
	const addBl = (openDir === 'down') ? 0 : addRadius;
	const addFillAlpha = openDir ? 0.22 : (btnState === 2 ? 0.26 : (btnState === 1 ? 0.18 : 0.12));
	const addStrokeAlpha = openDir ? 0.62 : (btnState ? 0.56 : 0.4);

	// 填充 + 描边 (展开时与菜单相接的一侧为直角, 且不描该边)
	roundRectCorners(ctx, addBtnX, btnY, addBtnW, addBtnH, addTl, addTr, addBr, addBl);
	ctx.fillStyle = 'rgba(78, 205, 196, ' + addFillAlpha + ')';
	ctx.fill();
	ctx.strokeStyle = 'rgba(78, 205, 196, ' + addStrokeAlpha + ')';
	ctx.lineWidth = 1;
	if (openDir === 'down') {
		// 只画 上/左/右 三边, 底边留给下拉层
		ctx.beginPath();
		ctx.moveTo(addBtnX + 0.5, btnY + addBtnH);
		ctx.lineTo(addBtnX + 0.5, btnY + addTl);
		ctx.arcTo(addBtnX + 0.5, btnY + 0.5, addBtnX + 0.5 + addTl, btnY + 0.5, addTl);
		ctx.lineTo(addBtnX + addBtnW - addTr, btnY + 0.5);
		ctx.arcTo(addBtnX + addBtnW - 0.5, btnY + 0.5, addBtnX + addBtnW - 0.5, btnY + 0.5 + addTr, addTr);
		ctx.lineTo(addBtnX + addBtnW - 0.5, btnY + addBtnH);
		ctx.stroke();
	} else if (openDir === 'up') {
		// 只画 下/左/右 三边, 顶边留给下拉层
		ctx.beginPath();
		ctx.moveTo(addBtnX + 0.5, btnY);
		ctx.lineTo(addBtnX + 0.5, btnY + addBtnH - addBl);
		ctx.arcTo(addBtnX + 0.5, btnY + addBtnH - 0.5, addBtnX + 0.5 + addBl, btnY + addBtnH - 0.5, addBl);
		ctx.lineTo(addBtnX + addBtnW - addBr, btnY + addBtnH - 0.5);
		ctx.arcTo(addBtnX + addBtnW - 0.5, btnY + addBtnH - 0.5, addBtnX + addBtnW - 0.5, btnY + addBtnH - addBr - 0.5, addBr);
		ctx.lineTo(addBtnX + addBtnW - 0.5, btnY);
		ctx.stroke();
	} else {
		ctx.stroke();
	}

	// 文字 + chevron (展开时箭头朝向收起方向)
	const label = '+ 添加';
	ctx.font = 'bold 11px "Segoe UI", "Microsoft YaHei", sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	const textW = ctx.measureText(label).width;
	const arrowGap = 7;
	const arrowW = 8;
	const contentW = textW + arrowGap + arrowW;
	const startX = addBtnX + Math.max(8, (addBtnW - contentW) / 2);
	const midY = btnY + addBtnH / 2 + 0.5;
	ctx.fillStyle = openDir ? '#8ff0e8' : (btnState ? '#7fe3dc' : '#4ecdc4');
	ctx.fillText(label, startX, midY);

	const chevX = startX + textW + arrowGap + arrowW / 2;
	ctx.save();
	ctx.translate(chevX, midY);
	ctx.rotate(angle);
	ctx.beginPath();
	ctx.moveTo(-4, -2);
	ctx.lineTo(0, 2);
	ctx.lineTo(4, -2);
	ctx.strokeStyle = ctx.fillStyle;
	ctx.lineWidth = 1.6;
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	ctx.stroke();
	ctx.restore();
	// 结束按下缩放变换
	ctx.restore();
}

/** 添加按钮的按下缩放缓动: 按下缩到 0.94, 松手回弹; 菜单展开期间保持原尺寸. */
function addEntryScale(roll: PanelRoll, btnState: number, openDir: string | null): number {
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
function addEntryChevronAngle(roll: PanelRoll, openDir: string | null): number {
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

// ============ 拖拽排序指示 ============
/** 拖拽排序视觉: 被拖行跟随动画偏移高亮, 落点行用基准坐标画虚线框. */
function paintTrackDragIndicators(frame: PanelFrame): void {
	const { roll, ctx, pw, cellH } = frame;
	if (!roll._isDraggingTrack) return;
	const dragged = roll._draggedTrackLayer;
	if (dragged === undefined || dragged < 0) return;

	// 高亮被拖拽的轨道 (跟随其动画偏移, 与移动中的行内容贴合)
	const dragY = roll._rowScreenY(dragged);
	ctx.fillStyle = 'rgba(78,205,196,0.2)';
	ctx.fillRect(0, dragY, pw, cellH);
	ctx.strokeStyle = '#4ecdc4';
	ctx.lineWidth = 2;
	ctx.strokeRect(0.5, dragY + 0.5, pw - 1, cellH - 1);

	// 落点提示: 目标行用不含动画偏移的基准坐标画虚线框 (标记轨道将落下的位置)
	const target = roll._dragTargetLayer;
	if (target === undefined || target < 0 || target === dragged) return;
	const targetY = roll._rowY(target);
	ctx.save();
	ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
	ctx.fillRect(pw, targetY, roll.displayWidth - pw, cellH);
	ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
	ctx.lineWidth = 2;
	ctx.setLineDash([5, 4]);
	ctx.strokeRect(pw + 0.5, targetY + 0.5, roll.displayWidth - pw - 1, cellH - 1);
	ctx.setLineDash([]);
	ctx.restore();
}

// ============ 按钮状态 / 颜色辅助 ============
/** 按钮交互状态 (legacy `_trackBtnState`; view.ts 不提供, 本地移植): 0=正常, 1=悬浮, 2=按下. */
function buttonState(roll: PanelRoll, layer: number, type: string): number {
	const pressed = roll._trackPanelPressed;
	if (pressed && pressed.layer === layer && pressed.type === type) return 2;
	const hover = roll._trackPanelHover;
	if (hover && hover.layer === layer && hover.type === type) return 1;
	return 0;
}

/** 按钮高亮缓动 (legacy `_btnGlow`; view.ts 不提供, 本地移植) 0..1: 悬浮约 0.62, 按下 1, 松开回落; 收敛前标记需要下一帧. */
function buttonGlow(roll: PanelRoll, layer: number, type: string): number {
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
function settleButtonGlows(panel: PanelRoll): void {
	const glowMap = panel._btnGlowMap;
	if (!glowMap) return;
	for (const key of Object.keys(glowMap)) {
		const parts = key.split(':');
		buttonGlow(panel, parseInt(parts[0], 10), parts[1]);
	}
}

/** 按钮悬浮/按下高亮辅助 (平滑缓动, 覆盖在按钮底色上, 不遮挡文字/图标). */
function paintButtonGlow(frame: PanelFrame, layer: number, type: string, x: number, y: number, w: number, h: number): void {
	const glow = buttonGlow(frame.roll, layer, type);
	if (glow <= 0.01) return;
	frame.ctx.fillStyle = 'rgba(255,255,255,' + (0.28 * glow).toFixed(3) + ')';
	frame.ctx.fillRect(x, y, w, h);
}

/** 获取乐器颜色 (legacy `_getInstrumentColor`; Roll 不提供, 本地移植): 自定义音色优先用用户设置色 (若应用层已注入), 其余用内置色板取模. */
function instrumentColor(roll: PanelRoll, instrument: number): string {
	if (instrument >= 20) {
		const custom = roll._customColorMap;
		if (custom && custom[instrument]) return custom[instrument];
	}
	return INSTRUMENT_COLORS[instrument % INSTRUMENT_COLORS.length];
}

/** 播放高亮的音量 (0..100); 旧类型不携带该字段时按满音量定位. */
function highlightVolumeOf(highlight: TrackHighlightEntry): number {
	return typeof highlight.volume === 'number' && Number.isFinite(highlight.volume) ? highlight.volume : 100;
}

/** Minecraft 音域 F#3(33) ~ F#5(57) 映射到面板横向位置 (legacy `_pitchToPanelX`; view.ts 不提供, 本地移植); 超出音域时贴左/贴右. */
function pitchToPanelX(key: number | undefined, pw: number): number {
	const pitch = Number(key);
	if (!Number.isFinite(pitch)) return pw * 0.5;
	const span = MINECRAFT_PITCH_MAX - MINECRAFT_PITCH_MIN;
	let frac = (pitch - MINECRAFT_PITCH_MIN) / span;
	if (frac < 0) frac = 0;
	if (frac > 1) frac = 1;
	return pw * frac;
}

/** hex 颜色 + 透明度 → rgba 字符串 (legacy `_colorWithAlpha`; view.ts 不提供, 本地移植, 用于渐变淡出). */
function colorWithAlpha(color: string, alpha: number): string {
	const src = String(color || '#4cc2ff').trim();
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

/** 按可用宽度截断标签 (legacy 统一补 '..'): 歌词/音频轨道行与音轨名称共用. */
function truncateLabel(ctx: CanvasRenderingContext2D, label: string, maxWidth: number): string {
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
function truncateTrackName(roll: PanelRoll, ctx: CanvasRenderingContext2D, name: string, maxTextW: number): string {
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

/** 层号 → 片段轨道颜色 (legacy `_getAnnColorMap` 的本地兜底: 不读应用状态, 只用注入的分组与轨道色); 无颜色归属时返回空表. */
function annColorMap(roll: PanelRoll): Record<number, string> {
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
function findAudioById(roll: Roll, id: string | null): AudioClip | null {
	if (id == null) return null;
	for (const clip of roll.audioClips) {
		if (clip.id === id) return clip;
	}
	return null;
}

// ============ 图形辅助 ============
/** 音量旋钮 (legacy `_drawVolumeKnob`; view.ts 不提供, 本地移植; canvas 版, 视觉与片段模式侧栏旋钮一致): 270° 弧 + 中心圆盘 + 指针. */
function drawVolumeKnob(ctx: CanvasRenderingContext2D, x: number, cy: number, d: number, val: number, muted: boolean, hover: boolean): void {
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
			: (val <= 0 ? '#e94560' : (hover ? '#8ff0e8' : '#4ecdc4'));
		ctx.lineWidth = 2;
		ctx.lineCap = 'round';
		ctx.stroke();
	}
	// 中心圆盘
	ctx.beginPath();
	ctx.arc(cx, cy, Math.max(2.5, r - 3.6), 0, Math.PI * 2);
	ctx.fillStyle = '#22272d';
	ctx.fill();
	// 指针
	const ang = start + sweep * ratio;
	ctx.beginPath();
	ctx.moveTo(cx + Math.cos(ang) * (r * 0.35), cy + Math.sin(ang) * (r * 0.35));
	ctx.lineTo(cx + Math.cos(ang) * (r - 2.4), cy + Math.sin(ang) * (r - 2.4));
	ctx.strokeStyle = muted ? 'rgba(255,255,255,0.35)' : '#eaf7ff';
	ctx.lineWidth = 1.4;
	ctx.lineCap = 'round';
	ctx.stroke();
	ctx.lineCap = 'butt';
}

/** 轨道拖动手柄 (legacy `_drawTrackDragHandle`; view.ts 不提供, 本地移植): 桌面端淡色 6 点 grip dots; 移动端浅底 + ≡ 三横线. */
function drawTrackDragHandle(ctx: CanvasRenderingContext2D, x: number, w: number, h: number, cy: number, isDesktop: boolean): void {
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

/** 行分隔线 (NBS / 歌词 / 音频轨道行共用). */
function paintRowDivider(ctx: CanvasRenderingContext2D, pw: number, bottom: number): void {
	ctx.strokeStyle = 'rgba(255,255,255,0.04)';
	ctx.lineWidth = 0.5;
	ctx.beginPath();
	ctx.moveTo(0, bottom - 0.5);
	ctx.lineTo(pw, bottom - 0.5);
	ctx.stroke();
}

/** 四角独立圆角的矩形路径 (legacy `_roundRectCorners`; view.ts 不提供, 本地移植; 下拉按钮展开时, 与菜单相接的一侧变直角). */
function roundRectCorners(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, tl: number, tr: number, br: number, bl: number): void {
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
