/**
 * Track panel painter: the left chrome of the roll.
 *
 * Paints the panel backdrop and its right divider, then one row per NBS track — instrument colour
 * bar, annotated name, volume knob, mute/solo circle, select-all and delete chips, drag grip —
 * followed by the lyric and audio lane rows, the add-track drop button and the reorder indicators.
 * It runs after the grid and the notes, so it covers whatever scrolls under the panel.
 *
 * This is the legacy `_drawTrackPanel` and its helpers, with the same draw order, colours, font
 * strings and pixel arithmetic. The widened view, the row geometry, the button state and the
 * canvas primitives are `panel-draw`; this file is the pass that lays them out, row by row.
 *
 * Only the panel itself lives here: the lyric and audio *blocks* of the content area are painted by
 * `paint-notes`, which runs before this pass, exactly as the legacy render order separates them from
 * the lyric/audio *rows* this file draws.
 */

import { INSTRUMENT_COLORS } from './config';
import {
	addEntryChevronAngle,
	addEntryScale,
	annColorMap,
	buttonGlow,
	buttonState,
	colorWithAlpha,
	drawTrackDragHandle,
	drawVolumeKnob,
	findAudioById,
	getLyricLaneButtonLayout,
	getTrackButtonLayout,
	highlightVolumeOf,
	instrumentColor,
	paintButtonGlow,
	paintDeleteChip,
	paintRowDivider,
	pitchToPanelX,
	roundRectCorners,
	settleButtonGlows,
	truncateLabel,
	truncateTrackName,
	type PanelFrame,
	type PanelRoll,
	type TrackHighlightEntry,
} from './panel-draw';
import type { Roll } from './roll';
import type { AudioLane, LyricLane } from './view';

export { getLyricLaneButtonLayout, getTrackButtonLayout } from './panel-draw';
export type { LyricLaneButtonLayout, TrackButtonLayout } from './panel-draw';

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
	ctx.fillStyle = 'rgba(29,29,29, ' + panel.trackPanelAlpha + ')';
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
		const glowColor = roll.trackHighlightColorEnabled ? (highlight.color || '#6fa9e6') : '#6fa9e6';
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
	ctx.fillStyle = 'rgba(111,169,230, 0.15)';
	ctx.fillRect(0, rowY, pw, cellH);
	// 左侧高亮条
	ctx.fillStyle = '#6fa9e6';
	ctx.fillRect(0, rowY, 3, cellH);
}

/** 音轨名称 (单行, 静音时仍保持白色) + 所属片段轨道的颜色圆点. */
function paintTrackName(frame: PanelFrame, layer: number, rowY: number, rawName: string): void {
	const { roll, ctx, cellH, layout } = frame;
	const textY = rowY + cellH / 2;
	ctx.fillStyle = '#cccccc';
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
		ctx.fillStyle = '#cccccc';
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
		ctx.fillStyle = trackInfo.muted ? '#636363' : (volume === 0 ? '#ed5700' : '#48d9e6');
		ctx.font = 'bold 9px "Segoe UI", sans-serif';
		ctx.textAlign = 'right';
		ctx.textBaseline = 'middle';
		ctx.fillText(volume + '%', numRight, textY);
		ctx.restore();
	}

	paintMuteSoloSwitch(frame, layer, textY, trackInfo);

	// 全选本轨音符 (叠加选择); 文字必须居中, 否则 A / ✕ 会偏到按钮右半边
	ctx.textAlign = 'center';
	ctx.fillStyle = 'rgba(111,169,230,0.15)';
	ctx.fillRect(layout.selX, textY - btnSize / 2, layout.selW, btnSize);
	ctx.strokeStyle = 'rgba(111,169,230,0.55)';
	ctx.lineWidth = 0.5;
	ctx.strokeRect(layout.selX, textY - btnSize / 2, layout.selW, btnSize);
	ctx.fillStyle = '#6fa9e6';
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
		ctx.strokeStyle = 'rgba(237,87,0,0.75)';
		ctx.lineWidth = 1.2;
		ctx.stroke();
	} else {
		ctx.fillStyle = '#00d4a3';
		ctx.fill();
	}
	// 独奏状态: 外圈高亮
	if (trackInfo.solo) {
		ctx.beginPath();
		ctx.arc(swCx, textY, swR + 2, 0, Math.PI * 2);
		ctx.strokeStyle = '#ffaf23';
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
		ctx.fillStyle = 'rgba(111,169,230,0.15)';
		ctx.fillRect(layout.selX, textY - btnSize / 2, layout.selW, btnSize);
		paintButtonGlow(frame, layer, 'selectall', layout.selX, textY - btnSize / 2, layout.selW, btnSize);
		ctx.strokeStyle = '#6fa9e6';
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
	ctx.fillStyle = '#b3b3b3';
	ctx.font = 'bold ' + Math.max(8, btnSize) + 'px sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText('⋮', layout.moreX + btnSize / 2, textY + 1);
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
		ctx.fillStyle = '#cccccc';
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
				ctx.fillStyle = 'rgba(71,114,179, 0.14)';
				ctx.fillRect(0, rowY, pw, cellH);
			}
		}

		const textY = rowY + cellH / 2;
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		// 🔊 符号 + 轨道名 (青蓝色点缀; 静音态灰显)
		ctx.fillStyle = 'rgba(72,217,230, 0.55)';
		ctx.font = 'bold 10px "Segoe UI", sans-serif';
		ctx.fillText('\uD83D\uDD0A', layout.nameStart, textY);

		const maxNameW = Math.max(24, layout.nameEnd - layout.nameStart - 14);
		ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
		const name = truncateLabel(ctx, info.name || (word + ' ' + (lane + 1)), maxNameW);
		ctx.fillStyle = info.muted ? 'rgba(255, 255, 255, 0.32)' : '#cccccc';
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
	ctx.fillStyle = 'rgba(111,169,230, ' + addFillAlpha + ')';
	ctx.fill();
	ctx.strokeStyle = 'rgba(111,169,230, ' + addStrokeAlpha + ')';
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
	ctx.fillStyle = openDir ? '#6fa9e6' : (btnState ? '#48d9e6' : '#6fa9e6');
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

// ============ 拖拽排序指示 ============
/** 拖拽排序视觉: 被拖行跟随动画偏移高亮, 落点行用基准坐标画虚线框. */
function paintTrackDragIndicators(frame: PanelFrame): void {
	const { roll, ctx, pw, cellH } = frame;
	if (!roll._isDraggingTrack) return;
	const dragged = roll._draggedTrackLayer;
	if (dragged === undefined || dragged < 0) return;

	// 高亮被拖拽的轨道 (跟随其动画偏移, 与移动中的行内容贴合)
	const dragY = roll._rowScreenY(dragged);
	ctx.fillStyle = 'rgba(111,169,230,0.2)';
	ctx.fillRect(0, dragY, pw, cellH);
	ctx.strokeStyle = '#6fa9e6';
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
