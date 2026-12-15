/**
 * Track panel painter: the left chrome of the roll.
 *
 * Paints the panel backdrop and its right divider, then one panel per track group spanning its
 * derived layer rows — instrument colour bar, annotated name, volume knob, mute/solo circle,
 * select-all and delete chips, drag grip — followed by the lyric and audio lane rows, the add-track
 * drop button and the reorder indicators. It runs after the grid and the notes, so it covers
 * whatever scrolls under the panel.
 *
 * This is the legacy `_drawTrackPanel` and its helpers, with the same draw order, colours, font
 * strings and pixel arithmetic. The widened view, the row geometry, the button state and the
 * canvas primitives are `panel-draw`; this file is the pass that lays them out, row by row.
 *
 * Only the panel itself lives here: the lyric and audio *blocks* of the content area are painted by
 * `paint-notes`, which runs before this pass, exactly as the legacy render order separates them from
 * the lyric/audio *rows* this file draws.
 */

import { instrumentColor } from '@/core/song/palette';
import { translate } from './interaction-notes';
import {
	addEntryChevronAngle,
	addEntryScale,
	buttonGlow,
	buttonState,
	colorWithAlpha,
	drawTrackDragHandle,
	drawVolumeKnob,
	findAudioById,
	getLyricLaneButtonLayout,
	getTrackButtonLayout,
	highlightVolumeOf,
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

// ============ Entry point ============
/** Paints the left track panel over the notes: backdrop, NBS track rows, lyric/audio rows, the add button and the reorder indicators. */
export function paintTrackPanel(roll: Roll, ctx: CanvasRenderingContext2D): void {
	const panel = roll as PanelRoll;
	const pw = panel._currentPanelWidth;
	if (pw <= 0) return;  // nothing is painted while the panel is collapsed

	const cfg = panel._cfg;
	const h = panel.displayHeight;
	const top = cfg.timelineHeight;

	// Backdrop (the track panel has its own alpha, independent of the panel alpha)
	ctx.fillStyle = 'rgba(29,29,29, ' + panel.trackPanelAlpha + ')';
	ctx.fillRect(0, top, pw, h - top);

	// Right divider
	ctx.strokeStyle = 'rgba(255,255,255,0.1)';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(pw - 0.5, top);
	ctx.lineTo(pw - 0.5, h);
	ctx.stroke();

	const cellH = cfg.cellH * panel._zoomY();
	const firstLayer = Math.max(0, Math.floor(panel.scrollY / cellH));
	const lastLayer = Math.ceil((panel.scrollY + h - top) / cellH);

	const frame: PanelFrame = {
		roll: panel,
		ctx: ctx,
		pw: pw,
		h: h,
		top: top,
		cellH: cellH,
		layout: getTrackButtonLayout(panel, cellH),
	};

	// Ease the glow values left over from the previous frame toward their targets (so they fade after leaving a button)
	settleButtonGlows(panel);

	let first = firstLayer;
	while (first > 0 && panel.getTrackInfo(first).continuation) first--;
	for (let layer = first; layer <= Math.min(panel.trackCount - 1, lastLayer); layer++) {
		const info = panel.getTrackInfo(layer);
		if (info.continuation || info.readOnly) continue;
		paintTrackRow(frame, layer);
	}
	paintLyricRows(frame);
	paintAudioRows(frame);
	paintAddEntryButton(frame);
	paintTrackDragIndicators(frame);
}

// ============ NBS track rows ============
/** Paints one track group panel across its derived rows: backdrop, highlights, colour bar, name, buttons and divider. */
function paintTrackRow(frame: PanelFrame, layer: number): void {
	const { roll, ctx, pw, top, cellH, layout } = frame;
	const rowY = roll._layerToScreen(layer);
	const trackInfo = roll.getTrackInfo(layer);
	const height = cellH * Math.max(1, Math.floor(trackInfo.span ?? 1));
	if (rowY + height < top || rowY > frame.h) return;
	const centerY = rowY + height / 2;
	let color: string = instrumentColor(0); // default colour

	// Use the cached layer → instrument map (avoids walking every note each frame)
	if (roll._noteIndexDirty) roll._rebuildNoteIndex();
	const instrument = roll._layerInstrument[layer];
	if (instrument !== undefined) color = instrumentColor(instrument, { customColors: roll._customColorMap });

	// Group backdrop
	if (trackInfo.muted) {
		ctx.fillStyle = 'rgba(255,255,255,0.02)';
	} else {
		ctx.fillStyle = (roll._trackRowOrEdge(layer) % 2 === 0)
			? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.01)';
	}
	ctx.fillRect(0, rowY, pw, height);

	const span = Math.max(1, Math.floor(trackInfo.span ?? 1));
	paintTrackHighlights(frame, layer, rowY, height, span, trackInfo.muted);
	paintSelectedTrackBand(frame, layer, rowY, height);

	// Left colour bar
	ctx.fillStyle = color;
	ctx.globalAlpha = trackInfo.muted ? 0.3 : 0.7;
	ctx.fillRect(0, rowY, 3, height);
	ctx.globalAlpha = 1;

	paintTrackName(frame, layer, centerY, trackInfo.name);

	if (layout.isDesktop) {
		paintDesktopTrackButtons(frame, layer, centerY, trackInfo);
	} else {
		paintMobileTrackButtons(frame, layer, centerY);
	}

	paintRowDivider(ctx, pw, rowY + height);
}

/** Track glow band from playback: all derived rows of one group feed one panel animation. */
function paintTrackHighlights(frame: PanelFrame, layer: number, rowY: number, height: number, span: number, muted: boolean): void {
	const { roll, ctx, pw } = frame;
	// Muted tracks show no playback effect (so they are not mistaken for audible)
	if (muted) return;
	const highlights: TrackHighlightEntry[] = [];
	for (let offset = 0; offset < span; offset++) {
		const found = roll._trackHighlights[layer + offset] as TrackHighlightEntry[] | undefined;
		if (found) highlights.push(...found);
	}
	if (highlights.length === 0) return;

	const now = performance.now();
	for (const highlight of highlights) {
		const progress = (now - highlight.startTime) / highlight.duration;
		if (progress >= 1) continue;
		// Split alpha across concurrent triggers so stacked voices never blow out to white
		const alpha = (1 - progress) * 0.55 / Math.min(3, Math.sqrt(highlights.length));
		const glowColor = roll.trackHighlightColorEnabled ? (highlight.color || '#6fa9e6') : '#6fa9e6';
		// Centre: by volume or by pitch (Minecraft's F#3-F#5 range, mapped linearly)
		const centerX = roll.trackHighlightPositionMode === 'pitch'
			? pitchToPanelX(highlight.key, pw)
			: pw * (highlightVolumeOf(highlight) / 100);
		const radius = Math.max(20, pw * 0.45);
		const gradient = ctx.createLinearGradient(centerX - radius, 0, centerX + radius, 0);
		gradient.addColorStop(0, colorWithAlpha(glowColor, 0));
		gradient.addColorStop(0.5, colorWithAlpha(glowColor, alpha));
		gradient.addColorStop(1, colorWithAlpha(glowColor, 0));
		ctx.fillStyle = gradient;
		ctx.fillRect(0, rowY, pw, height);
	}
}

/** Highlights the selected tracks in track-select mode (performance / general). */
function paintSelectedTrackBand(frame: PanelFrame, layer: number, rowY: number, height: number): void {
	const { roll, ctx, pw } = frame;
	const selected = roll._trackSelectMode ? roll.compressionSelectedLayers
		: (roll.currentTool === 'performance' ? roll.performanceSelectedLayers : null);
	if (!selected || selected.indexOf(layer) < 0) return;
	ctx.fillStyle = 'rgba(111,169,230, 0.15)';
	ctx.fillRect(0, rowY, pw, height);
	// Left highlight bar
	ctx.fillStyle = '#6fa9e6';
	ctx.fillRect(0, rowY, 3, height);
}

/** Track name (one line, still white while muted). */
function paintTrackName(frame: PanelFrame, layer: number, centerY: number, rawName: string): void {
	const { roll, ctx, layout } = frame;
	const textY = centerY;
	ctx.fillStyle = '#cccccc';
	ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';

	const nameLeft = layout.nameStart;
	const maxTextW = layout.nameEnd - nameLeft;
	const displayName = truncateTrackName(roll, ctx, rawName || ('Track ' + (layer + 1)), maxTextW);
	ctx.fillText(displayName, nameLeft, textY);
}

/** One desktop panel: volume knob + percentage, the mute/solo circle switch, select-all (A), delete (✕) and the drag grip. */
function paintDesktopTrackButtons(frame: PanelFrame, layer: number, centerY: number, trackInfo: { muted: boolean; solo: boolean; volume: number }): void {
	const { roll, ctx, layout } = frame;
	const textY = centerY;
	const btnSize = layout.btnSize;

	// Volume knob (270° arc + pointer + value): press and drag vertically, wheel to fine-tune, double-click to reset
	const volW = layout.volEnd - layout.volStart;
	const volY = textY - btnSize / 2;
	const volH = btnSize;
	const volume = trackInfo.volume !== undefined ? trackInfo.volume : 100;
	ctx.fillStyle = 'rgba(255,255,255,0.04)';
	ctx.fillRect(layout.volStart, volY, volW, volH);
	paintButtonGlow(frame, layer, 'volume', layout.volStart, volY, volW, volH);
	// The knob hugs the left and is never taller than the row; the value only takes the space right of it, so it never crowds the M button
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

	// Select every note of this track (adds to the selection); the label must be centred or A / ✕ drift to the right half of the button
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
	// Drag grip (drawn by the shared grip-dot painter)
	drawTrackDragHandle(ctx, layout.dragX, layout.dragW, btnSize, textY, true);
}

/** Mute/solo circle switch: a green dot means audible, a hollow red ring means muted; solo adds a golden outer ring, and hover/press adds a round glow. */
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
	// Solo: highlighted outer ring
	if (trackInfo.solo) {
		ctx.beginPath();
		ctx.arc(swCx, textY, swR + 2, 0, Math.PI * 2);
		ctx.strokeStyle = '#ffaf23';
		ctx.lineWidth = 1.2;
		ctx.stroke();
	}
	// Hover/press: round glow (eased)
	const muteGlow = buttonGlow(roll, layer, 'mute');
	if (muteGlow > 0.01) {
		ctx.beginPath();
		ctx.arc(swCx, textY, swR + 2 + 2.5 * muteGlow, 0, Math.PI * 2);
		ctx.fillStyle = 'rgba(255,255,255,' + (0.18 * muteGlow).toFixed(3) + ')';
		ctx.fill();
	}
}

/** One mobile panel: select-all (double tick), drag grip (≡), more (⋮); M/S/volume/delete live in the more menu. */
function paintMobileTrackButtons(frame: PanelFrame, layer: number, centerY: number): void {
	const { ctx, layout } = frame;
	const textY = centerY;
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

	// Drag grip (drawn by the shared ≡ painter; long-press and drag to reorder)
	drawTrackDragHandle(ctx, layout.dragX, btnSize, btnSize, textY, false);

	// More button (⋮): opens the M/S/volume/delete menu
	ctx.fillStyle = 'rgba(255,255,255,0.08)';
	ctx.fillRect(layout.moreX, textY - btnSize / 2, btnSize, btnSize);
	paintButtonGlow(frame, layer, 'more', layout.moreX, textY - btnSize / 2, btnSize, btnSize);
	ctx.fillStyle = '#b3b3b3';
	ctx.font = 'bold ' + Math.max(8, btnSize) + 'px sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText('⋮', layout.moreX + btnSize / 2, textY + 1);
}

// ============ Lyric / audio rows ============
/** Paints the lyric rows: same height, backdrop and divider as an NBS row, keeping only name / delete / drag reorder. */
function paintLyricRows(frame: PanelFrame): void {
	const { roll, ctx, pw, top, cellH } = frame;
	const laneCount = roll._lyricLaneCount();
	if (laneCount <= 0) return;
	const layout = getLyricLaneButtonLayout(roll, cellH);
	const word = translate('roll.lyric');

	for (let lane = 0; lane < laneCount; lane++) {
		const row = roll._lyricRow(lane);
		const rowY = roll._lyricRowScreenY(lane);   // includes the reorder animation offset
		if (rowY + cellH < top || rowY > frame.h) continue;
		const info = roll.lyricLanes[lane] || ({} as LyricLane);

		// Row backdrop: the exact parity shading of the NBS rows (no extra lyric tint)
		ctx.fillStyle = (row % 2 === 0)
			? 'rgba(255, 255, 255, 0.03)'
			: 'rgba(255, 255, 255, 0.01)';
		ctx.fillRect(0, rowY, pw, cellH);

		const textY = rowY + cellH / 2;
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		// Note glyph + track name (neutral colours, matching the NBS rows)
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

/** Paints the audio rows: same layout as the lyric rows, 🔊 glyph + cyan accent, greyed out with an M marker while muted. */
function paintAudioRows(frame: PanelFrame): void {
	const { roll, ctx, pw, top, cellH } = frame;
	const laneCount = roll._audioLaneCount();
	if (laneCount <= 0) return;
	const layout = getLyricLaneButtonLayout(roll, cellH);
	const word = translate('roll.audio');

	for (let lane = 0; lane < laneCount; lane++) {
		const row = roll._rowIndexOfAudio(lane);
		const rowY = roll._audioRowScreenY(lane);   // includes the reorder animation offset
		if (rowY + cellH < top || rowY > frame.h) continue;
		const info = roll.audioLanes[lane] || ({} as AudioLane);

		// Row backdrop: the same parity shading as the NBS/lyric rows
		ctx.fillStyle = (row % 2 === 0)
			? 'rgba(255, 255, 255, 0.03)'
			: 'rgba(255, 255, 255, 0.01)';
		ctx.fillRect(0, rowY, pw, cellH);

		// The row holding the selected audio clip is highlighted (cyan)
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
		// 🔊 glyph + track name (cyan accent; greyed out while muted)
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
			// The name width is measured with the current (9px bold) font, matching the legacy evaluation order
			ctx.fillText('M', layout.nameStart + 14 + ctx.measureText(name).width + 6, textY);
		}

		paintDeleteChip(frame, -(200 + lane), 'audio-delete', layout.deleteX, textY, layout.deleteW, layout.btnSize);
		drawTrackDragHandle(ctx, layout.dragX, layout.dragW, layout.btnSize, textY, roll._isDesktop);

		paintRowDivider(ctx, pw, rowY + cellH);
	}
}

// ============ The "+ Add" drop button ============
/** Paints the add button under the last track: scales on press, flips the chevron while open and squares off the side it shares with the dropdown. */
function paintAddEntryButton(frame: PanelFrame): void {
	const { roll, ctx, pw, h, top, cellH } = frame;
	const addTrackY = roll._rowCount() * cellH - roll.scrollY + top;
	const addBtnH = 24;
	roll._addEntryBtnRect = null;

	if (!(addTrackY + addBtnH < h && roll.trackCount > 0)) return;

	// Fixed width (148 while the panel is wide enough) so the button never jitters as the panel resizes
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

	// Fill + stroke (the side shared with the menu stays square while open and is not stroked)
	roundRectCorners(ctx, addBtnX, btnY, addBtnW, addBtnH, addTl, addTr, addBr, addBl);
	ctx.fillStyle = 'rgba(111,169,230, ' + addFillAlpha + ')';
	ctx.fill();
	ctx.strokeStyle = 'rgba(111,169,230, ' + addStrokeAlpha + ')';
	ctx.lineWidth = 1;
	if (openDir === 'down') {
		// Draw only the top/left/right edges; the bottom edge belongs to the dropdown
		ctx.beginPath();
		ctx.moveTo(addBtnX + 0.5, btnY + addBtnH);
		ctx.lineTo(addBtnX + 0.5, btnY + addTl);
		ctx.arcTo(addBtnX + 0.5, btnY + 0.5, addBtnX + 0.5 + addTl, btnY + 0.5, addTl);
		ctx.lineTo(addBtnX + addBtnW - addTr, btnY + 0.5);
		ctx.arcTo(addBtnX + addBtnW - 0.5, btnY + 0.5, addBtnX + addBtnW - 0.5, btnY + 0.5 + addTr, addTr);
		ctx.lineTo(addBtnX + addBtnW - 0.5, btnY + addBtnH);
		ctx.stroke();
	} else if (openDir === 'up') {
		// Draw only the bottom/left/right edges; the top edge belongs to the dropdown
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

	// Label + chevron (the arrow points toward collapsing while open)
	const label = translate('roll.addButton');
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
	// End the press-scale transform
	ctx.restore();
}

// ============ Reorder indicators ============
/** Reorder visuals: the dragged row is highlighted along its animated offset, and the drop row gets a dashed frame at its base coordinates. */
function paintTrackDragIndicators(frame: PanelFrame): void {
	const { roll, ctx, pw, cellH } = frame;
	if (!roll._isDraggingTrack) return;
	const dragged = roll._draggedTrackLayer;
	if (dragged === undefined || dragged < 0) return;

	// Highlight the dragged track (following its animated offset so it hugs the moving row content)
	const dragY = roll._rowScreenY(dragged);
	ctx.fillStyle = 'rgba(111,169,230,0.2)';
	ctx.fillRect(0, dragY, pw, cellH);
	ctx.strokeStyle = '#6fa9e6';
	ctx.lineWidth = 2;
	ctx.strokeRect(0.5, dragY + 0.5, pw - 1, cellH - 1);

	// Drop hint: the target row gets a dashed frame at its base coordinates without the animation offset, marking where the track will land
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
