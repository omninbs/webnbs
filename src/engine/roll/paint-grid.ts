/**
 * Background and grid painter for the roll.
 *
 * Called on the offscreen static layer, so it paints only what is a pure function of scroll, zoom,
 * row count, layout and canvas size: the two-tone backdrop, the alternating row bands, the tick and
 * beat lines, the row separators and the mask over muted tracks. Notes, lane blocks and the chrome
 * painted above them are not its concern.
 *
 * The ruler, the navigation strip and the marquee change with playback and dragging, so they are
 * exported beside the grid for the dynamic pass. The strip's minimap is cached per roll inside this
 * module — `Roll` owns only the `_miniMapDirty` flag and no offscreen field.
 */

import { INSTRUMENT_COLORS, SEG_THEME } from './config';
import type { Roll } from './roll';

// ============ 网格几何 ============
/** 一帧网格绘制用到的像素尺寸 (全部按当前缩放/面板宽度/时间栏算出). */
interface GridGeometry {
	w: number;
	h: number;
	/** 左侧音轨信息区宽度: 网格与蒙版都从它开始, 左栏由面板绘制. */
	pw: number;
	cellW: number;
	cellH: number;
	timelineHeight: number;
	/** 网格透明度 (0-1, 1=完全透明), legacy 的 gridAlpha = 1 - gridOpacity. */
	gridAlpha: number;
}

function gridGeometry(roll: Roll): GridGeometry {
	const cfg = roll._cfg;
	return {
		w: roll.displayWidth,
		h: roll.displayHeight,
		pw: roll._currentPanelWidth,
		cellW: cfg.cellW * roll._zoomX(),
		cellH: cfg.cellH * roll._zoomY(),
		timelineHeight: cfg.timelineHeight,
		gridAlpha: 1 - roll.gridOpacity,
	};
}

// ============ 背景 / 行底色 / 网格线 ============
/** 绘制底色、交替行底色、tick/节拍/小节线、行分隔线与静音蒙版 (静态层). */
export function paintGrid(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const geo = gridGeometry(roll);
	paintBackdrop(ctx, geo);
	paintRowBands(roll, ctx, geo);
	paintTickLines(roll, ctx, geo);
	paintRowSeparators(roll, ctx, geo);
	paintMutedOverlays(roll, ctx, geo);
}

/** 画布底色: 时间栏横条 + 左侧音轨栏一色, 编辑区另一色; 背景图模式下保持透明. */
function paintBackdrop(ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	if (backgroundActive()) return;
	const { w, h, pw, timelineHeight } = geo;
	// 两色区域不重叠: 先铺时间栏横条与左侧音轨栏, 再铺编辑区
	ctx.fillStyle = '#303030';
	ctx.fillRect(0, 0, w, timelineHeight);
	ctx.fillRect(0, timelineHeight, pw, h - timelineHeight);
	ctx.fillStyle = '#2a2a2a';
	ctx.fillRect(pw, timelineHeight, w - pw, h - timelineHeight);
}

/**
 * 交替行底色 (一行暗一行亮), 在垂直线之前铺好作为底色.
 *
 * 相邻同奇偶且同标注色的行先合并成一段, 同奇偶的所有段再共用一条 path 一次 fill; 拖拽排序
 * 存在行偏移/重叠时退回逐行绘制, 保持原有叠放顺序.
 */
function paintRowBands(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const { w, h, pw, cellH, timelineHeight, gridAlpha } = geo;
	const rowCount = roll._rowCount();
	const rowStart = Math.max(0, Math.floor(roll.scrollY / cellH));
	const rowEnd = Math.min(rowCount - 1, Math.ceil((roll.scrollY + h - timelineHeight) / cellH));
	const annMode = roll.segmentAnnotationMode || 'lane';
	const annEnabled = annMode === 'notes' || annMode === 'both';
	const batch = !(roll._trackAnim && roll._trackAnim.active);
	// 奇偶 -> [top, bottom, ...]
	const runs: number[][] = [[], []];
	const annRuns: { top: number; bottom: number; color: string }[] = [];
	let runActive = false;
	let runTop = 0;
	let runBottom = 0;
	let runParity = 0;
	let runAnn: string | null = null;

	const fillRow = (parity: number, top: number, bottom: number, ann: string | null): void => {
		// 偶数层 (0, 2, 4...) 较亮, 奇数层较暗; 应用网格透明度
		ctx.fillStyle = parity === 0
			? 'rgba(255, 255, 255, ' + (0.025 * gridAlpha) + ')'
			: 'rgba(0, 0, 0, ' + (0.10 * gridAlpha) + ')';
		ctx.fillRect(pw, top, w - pw, bottom - top);
		// 标注片段轨道信息 (仅音符面板): 行底色改为所属片段轨道颜色
		if (!ann) return;
		ctx.save();
		ctx.globalAlpha = 0.14 * gridAlpha;
		ctx.fillStyle = ann;
		ctx.fillRect(pw, top, w - pw, bottom - top);
		ctx.restore();
	};
	const flushRun = (): void => {
		if (!runActive) return;
		if (batch) {
			runs[runParity].push(runTop, runBottom);
			if (runAnn) annRuns.push({ top: runTop, bottom: runBottom, color: runAnn });
		} else {
			fillRow(runParity, runTop, runBottom, runAnn);
		}
		runActive = false;
	};

	for (let row = rowStart; row <= rowEnd; row++) {
		const top = roll._rowScreenY(row);
		if (top + cellH < timelineHeight || top > h) continue;
		const parity = row % 2;
		const ann = annEnabled ? segmentLaneColorForLayer(roll, row) : null;
		// 轨道排序动画可能拉开行间距, 只有真正首尾相接才合并 (保持叠放顺序)
		if (runActive && parity === runParity && ann === runAnn && Math.abs(top - runBottom) < 0.01) {
			runBottom = top + cellH;
			continue;
		}
		flushRun();
		runActive = true;
		runTop = top;
		runBottom = top + cellH;
		runParity = parity;
		runAnn = ann;
	}
	flushRun();
	if (!batch) return;

	// 偶数/奇数行各一条 path, 每帧最多两次 fill (替代逐行 fillRect)
	const fillParityRuns = (parity: number, style: string): void => {
		const list = runs[parity];
		if (!list.length) return;
		ctx.fillStyle = style;
		ctx.beginPath();
		for (let i = 0; i < list.length; i += 2) {
			ctx.rect(pw, list[i], w - pw, list[i + 1] - list[i]);
		}
		ctx.fill();
	};
	fillParityRuns(0, 'rgba(255, 255, 255, ' + (0.025 * gridAlpha) + ')');
	fillParityRuns(1, 'rgba(0, 0, 0, ' + (0.10 * gridAlpha) + ')');
	// 片段标注色叠加 (仅音符面板): 在行底色之后绘制
	for (const run of annRuns) {
		ctx.save();
		ctx.globalAlpha = 0.14 * gridAlpha;
		ctx.fillStyle = run.color;
		ctx.fillRect(pw, run.top, w - pw, run.bottom - run.top);
		ctx.restore();
	}
}

/**
 * 垂直线 (tick 方向), 只铺在音轨行范围内, 最后一个轨道行以下留空.
 *
 * 三级粗细: 小节线 (4 拍 × 4 tick = 16 tick) 3px / 节拍线 (4 tick) 2px / tick 分割线 1px;
 * 后两级排除更粗的那一级, 避免同一 x 叠两条. 下边界是轨道行数 × 行高减去滚动偏移, 与
 * legacy `_drawGrid` 的 `trackAreaBottom` 同式; 轨道行铺满画布时自然退化为画布高.
 */
function paintTickLines(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const { w, h, pw, cellW, cellH, timelineHeight, gridAlpha } = geo;
	const rowCount = roll._rowCount();
	// 音轨区域在屏幕上的实际位置 (含歌词/音频轨道行)
	const top = timelineHeight;
	const bottom = Math.min(h, timelineHeight + rowCount * cellH - roll.scrollY);
	if (!(rowCount > 0) || !(bottom > top)) return;

	const tickStart = Math.floor(roll.scrollX / cellW);
	const tickEnd = Math.ceil((roll.scrollX + w - pw) / cellW);
	const strokeTicks = (mod: number, lineWidth: number, alpha: number, halfPixel: boolean, skip?: number): void => {
		ctx.lineWidth = lineWidth;
		ctx.strokeStyle = 'rgba(255, 255, 255, ' + (alpha * gridAlpha) + ')';
		ctx.beginPath();
		for (let tick = tickStart; tick <= tickEnd; tick++) {
			if (tick % mod !== 0) continue;
			if (skip !== undefined && tick % skip === 0) continue;
			const x = halfPixel
				? Math.round(roll._tickToScreen(tick)) + 0.5
				: Math.round(roll._tickToScreen(tick));
			if (x < pw || x > w) continue;
			ctx.moveTo(x, top);
			ctx.lineTo(x, bottom);
		}
		ctx.stroke();
	};
	// 折叠: 缩放变小时细的一级整级收起, 由更粗的一级接管, 间距富裕后再淡入.
	// Blender 的三维网格同样按像素间距挑选层级, 同一屏幕密度永远只看到一到两级;
	// 2rem = 32px 是可读的最小间距, 达不到就让细线整级消失而不是变密.
	const minSpacing = 32;
	const fade = (step: number): number => Math.min(1, (step * cellW - minSpacing) / minSpacing);
	let barStep = 16;
	while (barStep * cellW < minSpacing && barStep < 4096) barStep *= 4;
	const levels = [
		{ step: Math.max(1, Math.round(barStep / 16)), lineWidth: 1, alpha: 0.05 },
		{ step: Math.max(1, Math.round(barStep / 4)), lineWidth: 2, alpha: 0.10 },
		{ step: barStep, lineWidth: 3, alpha: 0.16 },
	];
	for (let i = levels.length - 1; i >= 0; i--) {
		const level = levels[i];
		if (level.step * cellW < minSpacing) continue;
		const coarser = levels[i + 1];
		strokeTicks(level.step, level.lineWidth, level.alpha * fade(level.step), i === 0, coarser ? coarser.step : undefined);
	}
}

/** 水平线 (行方向): 每 12 行 (八度) 一条亮线, 其余行一条淡线; 跟随排序动画偏移. */
function paintRowSeparators(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const { w, h, pw, cellH, timelineHeight, gridAlpha } = geo;
	const rowStart = Math.max(0, Math.floor(roll.scrollY / cellH));
	const rowEnd = Math.min(roll._rowCount() - 1, Math.ceil((roll.scrollY + h - timelineHeight) / cellH));

	// 折叠: 行高收窄时先收起单行淡线, 再收起八度线, 免得缩小时糊成一片灰.
	const octaveFade = Math.min(1, (12 * cellH - 2) / 6);
	const rowFade = Math.min(1, (cellH - 4) / 6);

	if (octaveFade > 0) {
		ctx.lineWidth = 1;
		ctx.strokeStyle = 'rgba(255,255,255,' + (0.1 * gridAlpha * octaveFade) + ')';
		ctx.beginPath();
		for (let row = rowStart; row <= rowEnd; row++) {
			if (row % 12 !== 0) continue;
			const y = roll._rowScreenY(row);
			if (y < timelineHeight || y > h) continue;
			ctx.moveTo(pw, y);
			ctx.lineTo(w, y);
		}
		ctx.stroke();
	}

	if (rowFade > 0) {
		ctx.lineWidth = 0.5;
		ctx.strokeStyle = 'rgba(255, 255, 255, ' + (0.03 * gridAlpha * rowFade) + ')';
		ctx.beginPath();
		for (let row = rowStart; row <= rowEnd; row++) {
			if (row % 12 === 0) continue;
			const y = roll._rowScreenY(row);
			if (y < timelineHeight || y > h) continue;
			ctx.moveTo(pw, y);
			ctx.lineTo(w, y);
		}
		ctx.stroke();
	}
}

/** 静音/独奏轨道叠加半透明黑色蒙版; 任一条轨道独奏时, 未独奏的轨道全部按静音处理. */
function paintMutedOverlays(roll: Roll, ctx: CanvasRenderingContext2D, geo: GridGeometry): void {
	const { w, h, pw, cellH, timelineHeight } = geo;
	const rowStart = Math.floor(roll.scrollY / cellH);
	const rowEnd = Math.ceil((roll.scrollY + h - timelineHeight) / cellH);

	let hasSolo = false;
	for (let layer = 0; layer < roll.trackCount; layer++) {
		if (roll.getTrackInfo(layer).solo) {
			hasSolo = true;
			break;
		}
	}

	for (let layer = Math.max(0, rowStart); layer <= Math.min(roll.trackCount - 1, rowEnd); layer++) {
		const info = roll.getTrackInfo(layer);
		const shouldMute = hasSolo ? !info.solo : info.muted;
		if (!shouldMute) continue;
		const y = roll._layerToScreen(layer);
		if (y + cellH < timelineHeight || y > h) continue;
		ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
		ctx.fillRect(pw, y, w - pw, cellH);
	}
}

// ============ 时间轴标尺 ============
/** 时间轴标尺: 标尺底色、与进度条的分界线、左侧音轨区上方底色、三级刻度与 tick 数字. */
export function paintTimeline(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const w = roll.displayWidth;
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	const rb = roll._rulerRect();
	const rulerTop = rb.top;
	const rulerBottom = rb.bottom;
	// 时间栏与编辑区的分界线 (顶部布局在时间栏底边, 底部布局在时间栏顶边)
	const th = roll.timelineAtBottom ? roll._timelineRect().top : cfg.timelineHeight;

	// 背景 (标尺区域): 片段模式使用中性灰, 与片段视图统一
	ctx.fillStyle = roll.segmentsEditMode
		? 'rgba(24,24,24, ' + roll.panelAlpha + ')'
		: 'rgba(29,29,29, ' + roll.panelAlpha + ')';
	ctx.fillRect(0, rulerTop, w, Math.max(1, rb.height));

	// 标尺与进度条的分界线
	ctx.strokeStyle = 'rgba(255,255,255,0.1)';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(0, th - 0.5);
	ctx.lineTo(w, th - 0.5);
	ctx.stroke();

	// 左侧音轨区上方 (到标尺底边为止; 歌词轨道自己绘制左侧标签)
	ctx.fillStyle = roll.segmentsEditMode
		? 'rgba(17,17,17, ' + roll.panelAlpha + ')'
		: 'rgba(22,22,22, ' + roll.panelAlpha + ')';
	ctx.fillRect(0, rulerTop, pw, Math.max(1, rb.height));

	paintRulerTicks(roll, ctx, rulerTop, rulerBottom, cfg.cellW * roll._zoomX());
}

/**
 * 标尺刻度与 tick 数字: 按像素密度自适应稀疏化, 极小时不再逐 tick 绘制.
 *
 * 三级刻度类似刻度尺: 主刻度 (带数字) / 中刻度 (中等长度的线) / 次刻度 (短小线); 同一层级共用
 * 一条 path, 避免逐刻度 beginPath/stroke.
 */
function paintRulerTicks(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	rulerTop: number,
	rulerBottom: number,
	cellW: number,
): void {
	const w = roll.displayWidth;
	const pw = roll._currentPanelWidth;
	const tickStart = Math.floor(roll.scrollX / cellW);
	const tickEnd = Math.ceil((roll.scrollX + w - pw) / cellW);

	// 主刻度步长: 保证相邻标签间距不小于 ~80px, 优先选取"音乐友好"的值
	// (NBS 标准 4 tick = 1 拍, 故步长倾向于 4 的倍数: 4/8/16/32...)
	const MUSICAL_STEPS = [4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];
	let majorStep = MUSICAL_STEPS[MUSICAL_STEPS.length - 1];
	for (const step of MUSICAL_STEPS) {
		if (step * cellW >= 80) {
			majorStep = step;
			break;
		}
	}
	// 极大缩放 (每 tick 像素很多) 时允许更小的主刻度
	if (cellW >= 80) majorStep = 4;
	if (cellW >= 160) majorStep = 2;
	if (cellW >= 320) majorStep = 1;
	// 中刻度: 主刻度的 1/4 (主=16 时中=4, 主=32 时中=8)
	const midStep = Math.max(1, Math.floor(majorStep / 4));
	// 次刻度: 中刻度的 1/4, 但像素间距不小于 6px
	let minorStep = Math.max(1, Math.floor(midStep / 4));
	while (minorStep > 1 && minorStep * cellW < 6) minorStep = Math.max(1, Math.floor(minorStep / 2));

	// 次刻度 (最短小线, 最淡)
	ctx.strokeStyle = 'rgba(255,255,255,0.07)';
	ctx.lineWidth = 0.5;
	ctx.beginPath();
	for (let t = Math.ceil(tickStart / minorStep) * minorStep; t <= tickEnd; t += minorStep) {
		if (t % midStep === 0) continue;
		const x = roll._tickToScreen(t);
		if (x < pw || x > w) continue;
		ctx.moveTo(x, rulerBottom - 6);
		ctx.lineTo(x, rulerBottom - 3);
	}
	ctx.stroke();

	// 中刻度 (中等长度线, 中等亮度)
	ctx.strokeStyle = 'rgba(255,255,255,0.16)';
	ctx.lineWidth = 0.75;
	ctx.beginPath();
	for (let t = Math.ceil(tickStart / midStep) * midStep; t <= tickEnd; t += midStep) {
		if (t % majorStep === 0) continue;
		const x = roll._tickToScreen(t);
		if (x < pw || x > w) continue;
		ctx.moveTo(x, rulerBottom - 9);
		ctx.lineTo(x, rulerBottom - 3);
	}
	ctx.stroke();

	// 主刻度 + 标签 (最长线, 最亮)
	ctx.font = 'bold 9px "Segoe UI", sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'top';
	ctx.fillStyle = roll.segmentsEditMode ? SEG_THEME.textDim : '#b3b3b3';
	for (let tk = Math.floor(tickStart / majorStep) * majorStep; tk <= tickEnd; tk += majorStep) {
		const x = roll._tickToScreen(tk);
		if (x < pw || x > w) continue;
		ctx.strokeStyle = 'rgba(255,255,255,0.28)';
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.moveTo(x, rulerTop);
		ctx.lineTo(x, rulerBottom - 3);
		ctx.stroke();
		ctx.fillText(tk.toString(), x, rulerTop + 2);
	}
}

// ============ 顶部导航条 (左右翻页/滚动视图) ============
/** 导航条: 底色、音符缩略 map、区间色带、滚动窗口、装饰刻度与播放头标记. */
export function paintProgressBar(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const w = roll.displayWidth;
	const cfg = roll._cfg;
	const pb = roll._progressBarRect();
	if (!(pb.height > 0)) return;
	const barY = pb.top;
	const barHeight = pb.height;
	const pw = roll._currentPanelWidth;

	// 轨道背景: 背景图模式下使用 panelAlpha (半透明, 音符可透过)
	const pbAlpha = backgroundActive() ? roll.panelAlpha : 0.35;
	ctx.fillStyle = 'rgba(0, 0, 0, ' + pbAlpha + ')';
	ctx.fillRect(0, barY, w, barHeight);

	// 音符缩略 map (时间栏预览视图): 除显式 dirty 外, 总长或画布尺寸变化也必须重建,
	// 避免打开工程时按旧范围绘制导致缩略图范围错误
	const mapW = Math.floor(w);
	const mapH = Math.floor(cfg.progressBarHeight);
	const map = progressMiniMap(roll, mapW, mapH);
	if (map) {
		ctx.save();
		ctx.globalAlpha = 0.95;
		ctx.drawImage(map, 0, barY, w, barHeight);
		ctx.restore();
	}

	// 区间 (region): 半透明色带 + 左右边界
	if (roll.regionStart >= 0 && roll.regionEnd > roll.regionStart && roll.totalTicks > 0) {
		const rx0 = (roll.regionStart / Math.max(1, roll.totalTicks)) * w;
		const rx1 = (roll.regionEnd / Math.max(1, roll.totalTicks)) * w;
		ctx.save();
		ctx.fillStyle = 'rgba(111,169,230, 0.20)';
		ctx.fillRect(rx0, barY, Math.max(2, rx1 - rx0), barHeight);
		ctx.strokeStyle = 'rgba(111,169,230, 0.95)';
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(Math.round(rx0) + 0.5, barY);
		ctx.lineTo(Math.round(rx0) + 0.5, barY + barHeight);
		ctx.moveTo(Math.round(rx1) + 0.5, barY);
		ctx.lineTo(Math.round(rx1) + 0.5, barY + barHeight);
		ctx.stroke();
		ctx.restore();
	}

	// 滚动窗口 (thumb): 表示当前可视区域在全部内容中的位置
	const maxScroll = roll._getMaxScrollX();
	const contentWidth = Math.max(1, roll.totalTicks * (cfg.cellW * roll._zoomX()));
	const visibleWidth = Math.max(1, w - pw);
	const ratio = maxScroll > 0 ? Math.min(1, roll.scrollX / maxScroll) : 0;
	const thumbW = Math.max(30, Math.min(w, (visibleWidth / contentWidth) * w));
	const thumbX = ratio * (w - thumbW);

	// 滚动窗口填充 (降低不透明度, 让下方音符缩略 map 可见)
	ctx.fillStyle = 'rgba(111,169,230, 0.16)';
	ctx.fillRect(thumbX, barY, thumbW, barHeight);
	// 高亮线: 顶部模式在上沿, 底部模式镜像到下沿
	ctx.fillStyle = 'rgba(111,169,230, 0.85)';
	ctx.fillRect(thumbX, roll.timelineAtBottom ? barY + barHeight - 2 : barY, thumbW, 2);

	// 装饰刻度 (底部模式镜像到上沿)
	ctx.strokeStyle = 'rgba(255,255,255,0.08)';
	ctx.lineWidth = 0.5;
	const tickStep = Math.max(1, Math.floor(roll.totalTicks / 16));
	if (roll.totalTicks > 0) {
		for (let t = 0; t <= roll.totalTicks; t += tickStep) {
			const x = (t / roll.totalTicks) * w;
			ctx.beginPath();
			if (roll.timelineAtBottom) {
				ctx.moveTo(x, barY);
				ctx.lineTo(x, barY + 4);
			} else {
				ctx.moveTo(x, barY + barHeight - 4);
				ctx.lineTo(x, barY + barHeight);
			}
			ctx.stroke();
		}
	}

	// 播放头标记 (细红线, 仅显示, 不可拖动)
	paintProgressPlayheadMark(roll, ctx, roll._getDisplayTick(), roll.totalTicks);
}

/** 仅重绘时间栏的进度条区域 (轻量, 可在播放循环高频调用). */
export function paintProgressBarOnly(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const pb = roll._progressBarRect();
	// 先铺回时间栏底色再重绘进度条, 不整层清空
	ctx.fillStyle = 'rgba(48,48,48, ' + roll.panelAlpha + ')';
	ctx.fillRect(0, pb.top, roll.displayWidth, pb.height);
	paintProgressBar(roll, ctx);
}

/** 进度条上的播放头标记 (细红线, 仅显示). */
export function paintProgressPlayheadMark(
	roll: Roll,
	ctx: CanvasRenderingContext2D,
	tick: number,
	totalTicks: number,
): void {
	if (!(totalTicks > 0) || !Number.isFinite(tick)) return;
	const pb = roll._progressBarRect();
	const x = (tick / totalTicks) * roll.displayWidth;
	ctx.fillStyle = 'rgba(237,87,0, 0.85)';
	ctx.fillRect(x - 1, pb.top + 2, 2, Math.max(1, pb.height - 4));
}

// ============ 时间栏音符缩略 map ============
/** 缩略图离屏缓存; `Roll` 没有对应字段, 因此按 roll 记在本模块. */
interface MiniMapCache {
	canvas: HTMLCanvasElement;
	/** 构建时依据的歌曲总长与画布尺寸, 任一变化即重建. */
	ticks: number;
	width: number;
	height: number;
}

const miniMaps = new WeakMap<Roll, MiniMapCache>();

/** 取当前可用的缩略图, 缓存过期时重建. */
function progressMiniMap(roll: Roll, w: number, h: number): HTMLCanvasElement | null {
	const cache = miniMaps.get(roll);
	const fresh = !!cache && !roll._miniMapDirty && cache.ticks === roll.totalTicks
		&& cache.width === w && cache.height === h;
	if (fresh) return cache.canvas;
	const rebuilt = rebuildMiniMap(roll, w, h);
	return rebuilt ? rebuilt.canvas : null;
}

/**
 * 重建缩略 map: 颜色 = 音色, 透明度 = 音量, 横向按 tick 分布.
 *
 * 纵向按音高 (低音在下, 高音在上) 或按轨道位置 (layer 0 在最上方), 取决于 `timelineMapMode`;
 * 尺寸不可用时保持 dirty, 等布局就绪后再重建.
 */
function rebuildMiniMap(roll: Roll, w: number, h: number): MiniMapCache | null {
	if (!(w > 0) || !(h > 0)) {
		miniMaps.delete(roll);
		return null;
	}
	let cache = miniMaps.get(roll);
	if (!cache) {
		cache = { canvas: document.createElement('canvas'), ticks: -1, width: -1, height: -1 };
		miniMaps.set(roll, cache);
	}
	const canvas = cache.canvas;
	if (canvas.width !== w || canvas.height !== h) {
		canvas.width = w;
		canvas.height = h;
	}
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	ctx.clearRect(0, 0, w, h);
	// 记录本次构建依据的范围/尺寸, 后续任何变化都会触发重建
	cache.ticks = roll.totalTicks;
	cache.width = w;
	cache.height = h;
	const notes = roll.notes;
	const totalTicks = roll.totalTicks;
	if (!notes || !notes.length || !(totalTicks > 0)) {
		roll._miniMapDirty = false;
		return cache;
	}

	let minKey = 127;
	let maxKey = -1;
	for (const note of notes) {
		const key = note.key;
		if (!Number.isFinite(key)) continue;
		if (key < minKey) minKey = key;
		if (key > maxKey) maxKey = key;
	}
	if (maxKey < 0) {
		roll._miniMapDirty = false;
		return cache;
	}

	const span = Math.max(1, maxKey - minKey);
	const padTop = 2;
	const availH = Math.max(1, h - padTop - 2);
	const blockH = Math.max(1, Math.min(4, availH * 0.08));
	const pxPerTick = w / totalTicks;

	// 轨道模式: 用 layer 分布 (layer 0 在最上方)
	const useTrack = roll.timelineMapMode === 'track';
	let minLayer = Infinity;
	let maxLayer = -Infinity;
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

	for (const note of notes) {
		if (!Number.isFinite(note.tick)) continue;
		const x = (note.tick / totalTicks) * w;
		const frac = useTrack
			? ((Number.isFinite(note.layer) ? note.layer : 0) - minLayer) / spanLayer
			: ((Number.isFinite(note.key) ? note.key : minKey) - minKey) / span;
		// 轨道模式下 layer 越小越靠上; 音高模式保持高音在上
		const y = useTrack ? padTop + frac * (availH - blockH) : padTop + (1 - frac) * (availH - blockH);
		const velocity = Number.isFinite(note.velocity) ? note.velocity : 100;
		ctx.globalAlpha = 0.2 + 0.8 * Math.max(0, Math.min(1, velocity / 100));
		ctx.fillStyle = instrumentColor(note.instrument);
		ctx.fillRect(x, y, Math.max(1, pxPerTick * 0.9), blockH);
	}
	ctx.globalAlpha = 1;
	roll._miniMapDirty = false;
	return cache;
}

// ============ 框选矩形 ============
/** legacy 框选矩形: 只保存网格坐标 (tick/layer), 滚动/翻页后框选不会漂移. */
interface SelectionGridRect {
	tick1: number;
	tick2: number;
	layer1: number;
	layer2: number;
}

function isGridSelectionRect(rect: unknown): rect is SelectionGridRect {
	if (!rect || typeof rect !== 'object') return false;
	const value = rect as Partial<SelectionGridRect>;
	return Number.isFinite(value.tick1) && Number.isFinite(value.tick2)
		&& Number.isFinite(value.layer1) && Number.isFinite(value.layer2);
}

/**
 * 框选矩形 (marquee), 由网格坐标换算屏幕坐标, 因此滚动/翻页后不漂移.
 *
 * `Roll._selectionRect` 现声明为屏幕坐标 `{ x0, y0, x1, y1 }`, 与 legacy 的网格坐标形状不符;
 * 字段改为 `{ tick1, tick2, layer1, layer2 }` 之前这里不绘制 (见交付说明).
 */
export function paintSelectionRect(roll: Roll, ctx: CanvasRenderingContext2D): void {
	if (!roll._isSelecting || !roll._selectionRect) return;
	const rect = roll._selectionRect;
	if (!isGridSelectionRect(rect)) return;
	// 尚未拖出第一格时不绘制, 避免单击空白时闪出一格红框
	if (rect.tick1 === rect.tick2 && rect.layer1 === rect.layer2) return;
	const cellH = roll._cfg.cellH * roll._zoomY();
	const x1 = roll._tickToScreen(rect.tick1);
	const y1 = roll._layerToScreen(rect.layer1);
	const x2 = roll._tickToScreen(rect.tick2 + 1);
	const y2 = roll._layerToScreen(rect.layer2) + cellH;
	const sx = Math.min(x1, x2);
	const sy = Math.min(y1, y2);
	const sw = Math.abs(x2 - x1);
	const sh = Math.abs(y2 - y1);
	if (sw <= 2 && sh <= 2) return;
	ctx.fillStyle = roll._cfg.selectionColor;
	ctx.fillRect(sx, sy, sw, sh);
	ctx.strokeStyle = roll._cfg.selectionBorder;
	ctx.lineWidth = 1.5;
	ctx.strokeRect(sx, sy, sw, sh);
}

// ============ 小工具 ============
/** 背景图模式: legacy 读 body 的 `bg-active`, 画布保持透明, 由容器透出网页背景. */
function backgroundActive(): boolean {
	return typeof document !== 'undefined' && document.body.classList.contains('bg-active');
}

/**
 * 乐器颜色: 自定义音色 (>= 20) 用设置里的用户色, 其余用内置色板.
 *
 * legacy 从 `window.WebNBS` 的设置读自定义色表; `Roll` 没有该字段, 所以自定义音色暂按内置色板
 * 取模回退 (与 legacy 在无用户色时的分支一致).
 */
function instrumentColor(instrument: number): string {
	const palette = INSTRUMENT_COLORS;
	const index = Number.isFinite(instrument) ? Math.abs(Math.trunc(instrument)) % palette.length : 0;
	return palette[index];
}

/**
 * 某条 NBS 轨道所属片段轨道的标注色; 无归属时返回 null.
 *
 * legacy 由应用层 `WebNBS.buildNbsLayerColorMap()` (或片段轨道自身颜色) 生成; `Roll` 只有缓存
 * 字段 `_annColorCache`, 且 `SegmentLane` 没有 color, 因此这里读缓存, 未填充时不叠加标注色.
 */
function segmentLaneColorForLayer(roll: Roll, layer: number): string | null {
	const map = roll._annColorCache;
	return (map && map[layer]) || null;
}
