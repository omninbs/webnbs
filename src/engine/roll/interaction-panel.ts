/**
 * The track panel: its geometry, what a pointer hits there, and every action a hit commits — the
 * more menu, the inline name editor, the volume knob and its pointer lock, and the drag that
 * reorders rows.
 *
 * Rows are measured from the panel's right edge, desktop and touch widths alike, and a hit test uses
 * the same layout the painter used: a row's own band is tested before its controls, so empty space
 * below the last track never lands on the last track's buttons. Menus are drawn into the overlays
 * the shell owns and positioned through its flyout hook; without the overlay element a menu does not
 * open, the same contract the note context menu has.
 *
 * A reorder never commits while the pointer is down: the rows ease aside, the dragged row follows
 * the pointer, and one reorder leaves on the frame the animation settles.
 */

import {
	closeOverlay,
	closeOverlayOnOutsidePress,
	escapeHTML,
	isTouchLike,
	pointOf,
	positionFlyout,
	ROLL_OVERLAY_IDS,
	selectNotesInLayer,
	translate,
	type TrackPanelHit,
} from './interaction-notes';
import type { Roll, TrackInfo } from './roll';

// ============ 常量 ============
/** 音量旋钮的拖动灵敏度: 0.4%/px, 与片段模式侧栏一致. */
export const VOLUME_PER_PX = 0.4;
/** 指针锁定期间隐藏光标的 body class. */
const KNOB_LOCK_CLASS = 'knob-pointer-locked';

// ============ 形状 ============
type VolumeKnobDrag = {
	layer: number;
	startY: number;
	startVal: number;
	lockAccum: number;
	lastVal?: number;
};

type TrackButtonLayout = {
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
};

type LaneButtonLayout = {
	btnSize: number;
	dragX: number;
	dragW: number;
	deleteX: number;
	deleteW: number;
	nameStart: number;
	nameEnd: number;
};

// ============ 按钮布局 ============
/** 桌面端按钮布局: 从右到左 拖动柄/删除/全选/静音, 音量区紧贴静音左侧, 名称区吃掉剩余宽度. */
export function trackButtonLayout(roll: Roll, cellH: number): TrackButtonLayout {
	const pw = roll._currentPanelWidth;
	// 触控端按钮放大到 >=16px, 手指才点得中 (桌面保持紧凑)
	const btnSize = roll._isDesktop
		? Math.min(14, cellH * 0.55)
		: Math.max(16, Math.min(22, cellH * 0.66));

	if (roll._isDesktop && pw >= 220) {
		const rightMargin = 4;
		const btnGap = 1;
		const btnW = 16;
		const btnH = Math.min(20, cellH * 0.7);
		const dragW = 14;
		const volAreaW = 48;

		let x = pw - rightMargin;
		const dragX = x - dragW;
		x -= dragW + btnGap;
		const deleteX = x - btnW;
		x -= btnW + btnGap;
		const selectX = x - btnW;
		x -= btnW + btnGap;
		const muteX = x - btnW;
		const volEnd = muteX - 2;
		// 名称区至少留 44px, 窄面板下也不让音量区把名称挤没
		const volStart = Math.max(8 + 44, volEnd - volAreaW);
		return {
			btnSize: btnH,
			isDesktop: true,
			nameStart: 8,
			nameEnd: volStart - 4,
			volStart: volStart,
			volEnd: volEnd,
			muteX: muteX,
			muteW: btnW,
			selX: selectX,
			selW: btnW,
			deleteX: deleteX,
			deleteW: btnW,
			dragX: dragX,
			dragW: dragW,
			moreX: -1,
			moreW: 0,
			crowded: false,
		};
	}

	const gap = 3;
	let x = pw - 2;
	const moreX = x - btnSize;
	x -= btnSize + gap;
	let dragX = x - btnSize;
	x -= btnSize + gap;
	let selX = x - btnSize;
	x -= btnSize + gap;
	let nameEnd = x;
	const nameStart = 6;
	let crowded = nameEnd - nameStart < 30;
	let selW = btnSize;
	// 仍然拥挤时隐藏全选按钮, 保留更多与拖动手柄
	if (crowded) {
		x = pw - 2;
		x -= btnSize + gap;
		dragX = x - btnSize;
		x -= btnSize + gap;
		selX = -1;
		selW = 0;
		nameEnd = x;
		crowded = true;
	}
	return {
		btnSize: btnSize,
		isDesktop: false,
		nameStart: nameStart,
		nameEnd: nameEnd,
		volStart: 0,
		volEnd: 0,
		muteX: -1,
		muteW: 0,
		selX: selX,
		selW: selW,
		deleteX: -1,
		deleteW: 0,
		dragX: dragX,
		dragW: btnSize,
		moreX: moreX,
		moreW: btnSize,
		crowded: crowded,
	};
}

/** 歌词/音频行的按钮布局: 只有删除 + 拖动柄, 尺寸与 NBS 行一致. */
export function laneButtonLayout(roll: Roll, cellH: number): LaneButtonLayout {
	const pw = roll._currentPanelWidth;
	const btnH = roll._isDesktop ? Math.min(20, cellH * 0.7) : Math.min(14, cellH * 0.55);
	const btnW = 16;
	const dragW = roll._isDesktop ? 14 : Math.min(14, cellH * 0.55);
	const rightMargin = roll._isDesktop ? 4 : 2;
	const gap = roll._isDesktop ? 1 : 3;
	let x = pw - rightMargin;
	const dragX = x - dragW;
	x -= dragW + gap;
	const deleteX = x - btnW;
	x -= btnW + gap;
	return {
		btnSize: btnH,
		dragX: dragX,
		dragW: dragW,
		deleteX: deleteX,
		deleteW: btnW,
		nameStart: 6,
		nameEnd: Math.max(42, x - 2),
	};
}

// ============ 命中 ============
/**
 * Which panel control is under the pointer, or null.
 *
 * Only rows the panel actually paints can be hit: each row's own screen band is tested first, so a
 * click in the empty space below the last track never lands on the last track's buttons.
 */
export function hitTestTrackPanel(roll: Roll, x: number, y: number): TrackPanelHit | null {
	if (roll.segmentsEditMode) return null;
	const cfg = roll._cfg;
	const pw = roll._currentPanelWidth;
	if (pw <= 0) return null;
	const cellH = cfg.cellH * roll._zoomY();
	const layerStart = Math.floor(roll.scrollY / cellH);
	const layerEnd = Math.ceil((roll.scrollY + roll.displayHeight - cfg.timelineHeight) / cellH);
	const layout = trackButtonLayout(roll, cellH);
	const btnSize = layout.btnSize;

	for (let layer = Math.max(0, layerStart); layer <= Math.min(roll.trackCount - 1, layerEnd); layer++) {
		const noteY = roll._rowY(roll._trackRowOrEdge(layer));
		if (!(y >= noteY && y < noteY + cellH)) continue;
		const btnCenterY = noteY + cellH / 2;
		const inButtons = y >= btnCenterY - btnSize / 2 && y <= btnCenterY + btnSize / 2;
		if (inButtons && layout.isDesktop) {
			if (x >= layout.deleteX && x <= layout.deleteX + layout.deleteW) return { layer, type: 'delete' };
			if (x >= layout.selX && x <= layout.selX + layout.selW) return { layer, type: 'selectall' };
			if (x >= layout.muteX && x <= layout.muteX + layout.muteW) return { layer, type: 'mute' };
			if (x >= layout.volStart && x <= layout.volEnd) return { layer, type: 'volume' };
			if (x >= layout.dragX && x <= layout.dragX + layout.dragW) return { layer, type: 'drag' };
		} else if (inButtons) {
			if (x >= layout.moreX && x <= layout.moreX + layout.moreW) return { layer, type: 'more' };
			if (x >= layout.dragX && x <= layout.dragX + layout.dragW) return { layer, type: 'drag' };
			if (layout.selX >= 0 && x >= layout.selX && x <= layout.selX + layout.selW) {
				return { layer, type: 'selectall' };
			}
		}
		if (x >= layout.nameStart && x <= layout.nameEnd) return { layer, type: 'name' };
		return null;
	}

	const lyricRows = hitTestLaneRows(roll, x, y, 'lyric');
	if (lyricRows !== undefined) return lyricRows;
	const audioRows = hitTestLaneRows(roll, x, y, 'audio');
	if (audioRows !== undefined) return audioRows;

	// 「添加」按钮 (由音轨栏绘制发布命中区; 未绘制时等于不存在)
	const rect = roll._addEntryBtnRect;
	if (rect && x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
		return { layer: -3, type: 'addentry' };
	}
	return null;
}

/** 歌词/音频行的命中; 返回 undefined 表示指针不在这一类的行上. */
function hitTestLaneRows(
	roll: Roll,
	x: number,
	y: number,
	kind: 'lyric' | 'audio',
): TrackPanelHit | null | undefined {
	const count = kind === 'lyric' ? roll._lyricLaneCount() : roll._audioLaneCount();
	if (count <= 0) return undefined;
	const cellH = roll._cfg.cellH * roll._zoomY();
	const layout = laneButtonLayout(roll, cellH);
	for (let lane = 0; lane < count; lane++) {
		const row = kind === 'lyric' ? roll._lyricRow(lane) : roll._rowIndexOfAudio(lane);
		const rowY = roll._rowScreenY(row);
		if (y < rowY || y >= rowY + cellH) continue;
		const mid = rowY + cellH / 2;
		const inButtons = y >= mid - layout.btnSize / 2 && y <= mid + layout.btnSize / 2;
		const layer = -(kind === 'lyric' ? 100 + lane : 200 + lane);
		if (inButtons) {
			if (x >= layout.deleteX && x <= layout.deleteX + layout.deleteW) {
				return { layer, lane, type: kind === 'lyric' ? 'lyric-delete' : 'audio-delete' };
			}
			if (x >= layout.dragX && x <= layout.dragX + layout.dragW) {
				return { layer, lane, type: kind === 'lyric' ? 'lyric-drag' : 'audio-drag' };
			}
		}
		if (x >= layout.nameStart && x <= layout.nameEnd) {
			return { layer, lane, type: kind === 'lyric' ? 'lyric-name' : 'audio-name' };
		}
		return null;
	}
	return undefined;
}

// ============ 面板动作 ============
/** 音轨信息栏上的点击落到具体按钮: 菜单、重命名、静音、全选、删除、添加轨道. */
export function handleTrackPanelHit(
	roll: Roll,
	hit: TrackPanelHit,
	e: { clientX: number; clientY: number },
): void {
	const intents = roll._intents;
	if (hit.type === 'addentry') {
		// 「添加」下拉: 菜单在按下瞬间打开, 菜单上的 mouseup 无法复位按下态, 这里主动清掉
		roll._addEntryReleaseAt = performance.now();
		intents?.onAddTrackMenu?.(e.clientX, e.clientY);
		window.setTimeout(() => {
			if (roll._trackPanelPressed?.type !== 'addentry') return;
			roll._trackPanelPressed = null;
			roll._addEntryReleaseAt = performance.now();
			roll._fullRedrawNeeded = true;
			roll.requestRender();
		}, 0);
		return;
	}
	if (hit.type === 'lyric-delete' && hit.lane !== undefined) {
		intents?.onDeleteLyricLane?.(hit.lane);
		return;
	}
	if (hit.type === 'audio-delete' && hit.lane !== undefined) {
		intents?.onDeleteAudioLane?.(hit.lane);
		return;
	}
	if (hit.type === 'name' || hit.type === 'lyric-name' || hit.type === 'audio-name') {
		openNameEditor(roll, hit);
		return;
	}
	if (hit.type === 'drag' || hit.type === 'lyric-drag' || hit.type === 'audio-drag') return;
	if (hit.type === 'selectall') {
		// 全选按钮: 追加到当前选择, 而不是替换
		selectNotesInLayer(roll, hit.layer, true);
		intents?.onSelectAllInLayer?.(hit.layer);
		return;
	}
	if (hit.type === 'more') {
		showTrackMoreMenu(roll, hit.layer, e.clientX, e.clientY);
		return;
	}
	if (hit.type === 'delete') {
		intents?.onDeleteTrack?.(hit.layer);
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}
	// 静音开关 (左键静音, 右键独奏在 contextmenu 里)
	const info = roll.getTrackInfo(hit.layer);
	const updated: TrackInfo = {
		name: info.name,
		muted: hit.type === 'mute' ? !info.muted : info.muted,
		solo: info.solo,
		volume: info.volume,
	};
	roll.setTrackInfo(hit.layer, updated);
	intents?.onTrackChanged?.(hit.layer, updated);
	roll._fullRedrawNeeded = true;
	roll.render();
}

/** 右键静音开关 = 独奏: 应用层有回调就交给它, 否则按独奏规则切换其他轨道. */
export function toggleTrackSolo(roll: Roll, layer: number): void {
	if (roll._intents?.onToggleSolo) {
		roll._intents.onToggleSolo(layer);
		return;
	}
	let targetOn = false;
	let onCount = 0;
	for (let n = 0; n < roll.trackCount; n++) {
		const info = roll.getTrackInfo(n);
		if (!info.muted) onCount++;
		if (n === layer) targetOn = !info.muted;
	}
	// 目标轨道还在响 = 本次要隔离它; 否则恢复全部
	const isolate = !targetOn || onCount >= 2;
	for (let i = 0; i < roll.trackCount; i++) {
		const info = roll.getTrackInfo(i);
		const muted = isolate ? i !== layer : false;
		roll.setTrackInfo(i, { name: info.name, muted: muted, solo: false, volume: info.volume });
		roll._intents?.onTrackChanged?.(i, roll.getTrackInfo(i));
	}
	roll._fullRedrawNeeded = true;
	roll.render();
}

// ============ 面板菜单 ============
/**
 * The "more" menu (M / S / volume knob / delete) on a touch-width panel.
 *
 * The overlay belongs to the shell: without `#track-more-menu` in the document nothing is drawn,
 * which is the same contract the note context menu has with `#context-menu`.
 */
export function showTrackMoreMenu(roll: Roll, layer: number, clientX: number, clientY: number): void {
	const menu = document.getElementById(ROLL_OVERLAY_IDS.trackMoreMenu);
	if (!menu) return;
	menu.textContent = '';
	const info = roll.getTrackInfo(layer);

	const addItem = (label: string, onClick: () => void, danger?: boolean): void => {
		const item = document.createElement('div');
		item.style.cssText = 'padding:8px 12px;border-radius:4px;cursor:pointer;white-space:nowrap;'
			+ (danger ? 'color:#ff8500;' : '');
		item.textContent = label;
		item.addEventListener('mouseenter', () => { item.style.background = 'rgba(255,255,255,0.08)'; });
		item.addEventListener('mouseleave', () => { item.style.background = 'transparent'; });
		item.addEventListener('click', (event) => {
			event.stopPropagation();
			onClick();
			closeOverlay(menu);
		});
		menu.appendChild(item);
	};

	addItem(translate(info.muted ? '取消静音' : '静音') + ' (M)', () => {
		const next = roll.getTrackInfo(layer);
		const updated: TrackInfo = { name: next.name, muted: !next.muted, solo: next.solo, volume: next.volume };
		roll.setTrackInfo(layer, updated);
		roll._intents?.onTrackChanged?.(layer, updated);
		roll._fullRedrawNeeded = true;
		roll.render();
	});
	addItem(translate(info.solo ? '取消独奏' : '独奏') + ' (S)', () => {
		const next = roll.getTrackInfo(layer);
		const updated: TrackInfo = { name: next.name, muted: next.muted, solo: !next.solo, volume: next.volume };
		roll.setTrackInfo(layer, updated);
		roll._intents?.onTrackChanged?.(layer, updated);
		roll._fullRedrawNeeded = true;
		roll.render();
	});
	menu.appendChild(buildVolumeKnobRow(roll, layer));
	addItem(translate('删除音轨'), () => {
		roll._intents?.onDeleteTrack?.(layer);
		roll._fullRedrawNeeded = true;
		roll.render();
	}, true);

	menu.style.display = 'block';
	positionFlyout(menu, clientX, clientY);
	closeOverlayOnOutsidePress(menu);
}

/** 菜单里的音量旋钮行: 拖动只改本地显示, 松手提交; 双击复位 100%. */
function buildVolumeKnobRow(roll: Roll, layer: number): HTMLElement {
	const info = roll.getTrackInfo(layer);
	const initial = info.volume !== undefined ? info.volume : 100;
	const row = document.createElement('div');
	row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 12px;';
	row.innerHTML = '<span style="flex:1;">' + escapeHTML(translate('音量')) + '</span>'
		+ '<div class="seg-lane-knob" style="width:24px;height:24px;--seg-v:' + initial + ';">'
		+ '<div class="seg-lane-knob-dial" style="transform:rotate(' + (initial * 2.7 - 135) + 'deg)"></div></div>'
		+ '<span class="seg-lane-knob-val" style="min-width:26px;text-align:right;">' + initial + '</span>';

	const knob = row.querySelector<HTMLElement>('.seg-lane-knob');
	const dial = row.querySelector<HTMLElement>('.seg-lane-knob-dial');
	const value = row.querySelector<HTMLElement>('.seg-lane-knob-val');
	if (!knob || !dial || !value) return row;

	let current = initial;
	let drag: { y: number; value: number } | null = null;
	const apply = (next: number): void => {
		current = Math.max(0, Math.min(100, Math.round(next)));
		knob.style.setProperty('--seg-v', String(current));
		knob.classList.toggle('zero', current <= 0);
		dial.style.transform = 'rotate(' + (current * 2.7 - 135) + 'deg)';
		value.textContent = String(current);
	};
	knob.addEventListener('pointerdown', (event) => {
		event.preventDefault();
		event.stopPropagation();
		drag = { y: event.clientY, value: current };
		roll._intents?.onVolumeChangeStart?.(layer);
		try {
			knob.setPointerCapture(event.pointerId);
		} catch {
			// 不支持捕获时仍靠 pointermove 继续
		}
	});
	knob.addEventListener('pointermove', (event) => {
		if (!drag) return;
		event.preventDefault();
		apply(drag.value + (drag.y - event.clientY) * VOLUME_PER_PX);
		previewTrackVolume(roll, layer, current);
	});
	const endDrag = (): void => {
		if (!drag) return;
		drag = null;
		commitTrackVolume(roll, layer, current);
	};
	knob.addEventListener('pointerup', endDrag);
	knob.addEventListener('pointercancel', endDrag);
	knob.addEventListener('dblclick', () => {
		apply(100);
		commitTrackVolume(roll, layer, 100);
	});
	return row;
}

// ============ 音量 ============
/** 音量旋钮拖动只更新本地显示 (每帧写回存储会重建轨道), 松手才提交. */
export function previewTrackVolume(roll: Roll, layer: number, value: number): number {
	const clamped = Math.max(0, Math.min(100, Math.round(value)));
	const info = roll.getTrackInfo(layer);
	if (info.volume === clamped) return clamped;
	roll.setTrackInfo(layer, { name: info.name, muted: info.muted, solo: info.solo, volume: clamped });
	roll._fullRedrawNeeded = true;
	roll.render();
	return clamped;
}

/** 提交最终音量 (持久化交给应用层). */
export function commitTrackVolume(roll: Roll, layer: number, value: number): void {
	const clamped = Math.max(0, Math.min(100, Math.round(value)));
	previewTrackVolume(roll, layer, clamped);
	roll._intents?.onSetTrackVolume?.(layer, clamped);
}

/** 双击音量旋钮复位 100%; 返回是否命中旋钮. */
export function tryVolumeKnobDoubleClick(roll: Roll, e: MouseEvent): boolean {
	if (roll.segmentsEditMode) return false;
	const { x, y } = pointOf(roll, e);
	if (x >= roll._currentPanelWidth || y < roll._cfg.timelineHeight) return false;
	const hit = hitTestTrackPanel(roll, x, y);
	if (!hit || hit.type !== 'volume') return false;
	roll._intents?.onVolumeChangeStart?.(hit.layer);
	commitTrackVolume(roll, hit.layer, 100);
	return true;
}

// ============ 名称编辑 ============
/**
 * The inline name editor: an input positioned over the row it renames.
 *
 * The input is created here rather than in the overlay set because it is not a menu — it is a
 * transient field anchored to a canvas row, and it removes itself on commit either way.
 */
export function openNameEditor(roll: Roll, hit: TrackPanelHit): void {
	roll._trackNameInput?.remove();
	roll._trackNameInput = null;

	const cellH = roll._cfg.cellH * roll._zoomY();
	let label: string;
	let left: number;
	let top: number;
	let rename: ((name: string) => void) | undefined;
	if (hit.type === 'name') {
		const layout = trackButtonLayout(roll, cellH);
		left = layout.nameStart;
		top = roll._layerBaseY(hit.layer);
		label = roll.getTrackInfo(hit.layer).name || 'Layer ' + (hit.layer + 1);
		rename = (name) => roll._intents?.onTrackRename?.(hit.layer, name);
	} else if (hit.lane !== undefined) {
		const layout = laneButtonLayout(roll, cellH);
		left = layout.nameStart;
		const lane = hit.lane;
		const isLyric = hit.type === 'lyric-name';
		top = isLyric ? roll._rowScreenY(roll._lyricRow(lane)) : roll._rowScreenY(roll._rowIndexOfAudio(lane));
		label = (isLyric ? roll.lyricLanes[lane]?.name : roll.audioLanes[lane]?.name) ?? '';
		rename = isLyric
			? (name) => roll._intents?.onRenameLyricLane?.(lane, name)
			: (name) => roll._intents?.onRenameAudioLane?.(lane, name);
	} else {
		return;
	}

	const input = document.createElement('input');
	input.type = 'text';
	input.value = label;
	// 触屏 16px: 避免 iOS 聚焦输入框时自动放大页面
	const fontSize = !roll._isDesktop || isTouchLike() ? 16 : 11;
	input.style.cssText = 'position:fixed;z-index:10000;background:#303030;color:#cccccc;border:1px solid #6fa9e6;'
		+ 'border-radius:3px;padding:2px 4px;font-family:inherit;box-sizing:border-box;outline:none;'
		+ '-webkit-user-select:text;user-select:text;font-size:' + fontSize + 'px;';
	const rect = roll.canvas.getBoundingClientRect();
	input.style.left = rect.left + left + 'px';
	input.style.top = rect.top + top + 'px';
	input.style.width = outputWidth(roll, hit, cellH) + 'px';
	document.body.appendChild(input);
	roll._trackNameInput = input;
	// 输入框内的按下不能冒泡回画布: 否则会再走一次面板命中并把刚聚焦的输入框 blur 掉
	const stop = (event: Event): void => { event.stopPropagation(); };
	input.addEventListener('mousedown', stop);
	input.addEventListener('touchstart', stop, { passive: true });
	requestAnimationFrame(() => {
		if (roll._trackNameInput !== input) return;
		input.focus();
		input.select();
	});

	const initial = label;
	let committed = false;
	const commit = (): void => {
		if (committed) return;
		committed = true;
		const next = input.value.trim();
		if (next && next !== initial) rename?.(next);
		input.remove();
		if (roll._trackNameInput === input) roll._trackNameInput = null;
	};
	input.addEventListener('blur', commit);
	input.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			input.blur();
		}
		if (event.key === 'Escape') {
			input.value = initial;
			input.blur();
		}
	});
}

/** 名称输入框宽度: 与面板里名称区同宽, 至少 60px. */
function outputWidth(roll: Roll, hit: TrackPanelHit, cellH: number): number {
	const layout = hit.type === 'name' ? trackButtonLayout(roll, cellH) : laneButtonLayout(roll, cellH);
	return Math.max(60, layout.nameEnd - layout.nameStart);
}

// ============ 轨道拖拽排序 ============
/** 拖动手柄命中 → 行号 + 轨道类型 (NBS/歌词/音频共用同一状态机). */
export function dragRowOfHit(roll: Roll, hit: TrackPanelHit): number {
	let row = -1;
	if (hit.type === 'lyric-drag' && hit.lane !== undefined) {
		roll._trackDragKind = 'lyric';
		row = roll._rowIndexOfLyric(hit.lane);
	} else if (hit.type === 'audio-drag' && hit.lane !== undefined) {
		roll._trackDragKind = 'audio';
		row = roll._rowIndexOfAudio(hit.lane);
	} else {
		roll._trackDragKind = 'track';
		row = roll._rowIndexOfTrack(hit.layer);
	}
	return row >= 0 ? row : 0;
}

/**
 * 拖动中: 更新落点行并让其余行让位.
 *
 * 被拖轨道跟手不缓动, 其余行按"让出一个格位"的位移缓动; 歌词/音频是插入式移动, 经过的每一行
 * 都要让位, NBS 轨道只在轨道行之间排序.
 */
export function updateTrackDrag(roll: Roll, screenY: number): void {
	if (!roll._isDraggingTrack || roll._draggedTrackLayer < 0) return;
	const cellH = roll._cfg.cellH * roll._zoomY();
	const dragged = roll._draggedTrackLayer;
	const shiftAllTypes = roll._trackDragKind === 'lyric' || roll._trackDragKind === 'audio';
	const layout = roll._rowLayout();
	const lastRow = roll._rowCount() - 1;
	let rangeTo = lastRow;
	if (!shiftAllTypes) {
		rangeTo = roll.trackCount > 0 ? roll._rowIndexOfTrack(roll.trackCount - 1) : -1;
	}
	if (rangeTo < 0) return;

	let target = Math.floor((screenY - roll._cfg.timelineHeight + roll.scrollY) / cellH);
	if (!Number.isFinite(target)) target = 0;
	target = Math.max(0, Math.min(rangeTo, target));
	// NBS 轨道排序时, 落在歌词/音频行的落点吸附到最近的轨道行
	if (!shiftAllTypes) {
		let up = target;
		let down = target;
		let found = -1;
		for (;;) {
			const ru = up >= 0 ? layout.rows[up] : null;
			if (ru && ru.type === 'track') {
				found = up;
				break;
			}
			const rd = down <= rangeTo ? layout.rows[down] : null;
			if (rd && rd.type === 'track') {
				found = down;
				break;
			}
			up--;
			down++;
			if (up < 0 && down > rangeTo) break;
		}
		if (found >= 0) target = found;
	}
	roll._dragTargetLayer = target;

	const off = roll._trackAnim.off;
	const anim = roll._trackAnim.target;
	off[dragged] = screenY - roll._trackDragGrabY;
	anim[dragged] = (target - dragged) * cellH;
	for (let row = 0; row <= rangeTo; row++) {
		if (row === dragged) continue;
		const item = layout.rows[row];
		if (!item) continue;
		if (!shiftAllTypes && item.type !== 'track') continue;
		if (off[row] === undefined) off[row] = 0;
		if (target > dragged && row > dragged && row <= target) anim[row] = -cellH;
		else if (target < dragged && row >= target && row < dragged) anim[row] = cellH;
		else anim[row] = 0;
	}
	startTrackAnim(roll);
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/** 松手: 让位行停在原处, 只把被拖轨道吸附到落点, 动画收敛后再提交重排. */
export function settleTrackDrag(roll: Roll): void {
	const from = roll._draggedTrackLayer;
	const to = roll._dragTargetLayer;
	const cellH = roll._cfg.cellH * roll._zoomY();
	roll._isDraggingTrack = false;
	if (from >= 0 && to >= 0 && from !== to) {
		roll._trackAnimPendingReorder = { from: from, to: to, kind: roll._trackDragKind };
		roll._trackAnim.target[from] = (to - from) * cellH;
	} else {
		roll._trackAnimPendingReorder = null;
		if (from >= 0) roll._trackAnim.target[from] = 0;
	}
	roll._draggedTrackLayer = -1;
	roll._dragTargetLayer = -1;
	roll._fullRedrawNeeded = true;
	startTrackAnim(roll);
}

/** 轨道排序动画: 位移向目标缓动, 收敛后 (非拖动中) 提交一次重排. */
export function startTrackAnim(roll: Roll): void {
	if (roll._trackAnim.raf) return;
	const step = (): void => {
		const off = roll._trackAnim.off;
		const target = roll._trackAnim.target;
		const dragging = roll._isDraggingTrack && roll._draggedTrackLayer >= 0;
		let done = true;
		for (const key of Object.keys(target)) {
			const row = Number(key);
			if (off[row] === undefined) off[row] = 0;
			// 被拖轨道由跟手逻辑直接控制, 不参与缓动
			if (dragging && row === roll._draggedTrackLayer) continue;
			off[row] += (target[row] - off[row]) * 0.28;
			if (Math.abs(target[row] - off[row]) < 0.5) off[row] = target[row];
			else done = false;
		}
		roll.requestRender();
		if (!done) {
			roll._trackAnim.raf = requestAnimationFrame(step);
			return;
		}
		roll._trackAnim.raf = null;
		// 拖动中收敛只说明让位到位, 松手后的收敛才提交
		if (!dragging) commitTrackReorderIfPending(roll);
	};
	roll._trackAnim.active = true;
	roll._trackAnim.raf = requestAnimationFrame(step);
}

/** 停止循环并清空位移 (取消拖拽时调用). */
export function stopTrackAnim(roll: Roll): void {
	if (roll._trackAnim.raf) {
		cancelAnimationFrame(roll._trackAnim.raf);
		roll._trackAnim.raf = null;
	}
	roll._trackAnim.off = {};
	roll._trackAnim.target = {};
	roll._trackAnim.active = false;
	roll._trackAnimPendingReorder = null;
}

/** 动画收敛: 清空位移并按需提交一次重排. */
export function commitTrackReorderIfPending(roll: Roll): void {
	if (roll._trackAnim.raf) {
		cancelAnimationFrame(roll._trackAnim.raf);
		roll._trackAnim.raf = null;
	}
	const pending = roll._trackAnimPendingReorder;
	roll._trackAnimPendingReorder = null;
	roll._trackAnim.off = {};
	roll._trackAnim.target = {};
	roll._trackAnim.active = false;
	if (pending) commitTrackReorder(roll, pending.from, pending.to, pending.kind);
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

/** 行号落点 → 目标: NBS 轨道交 layer, 歌词/音频交插入位置 after. */
function commitTrackReorder(roll: Roll, from: number, to: number, kind: string): void {
	const layout = roll._rowLayout();
	const fromRow = layout.rows[from];
	const toRow = layout.rows[to];
	if (!fromRow || !toRow) return;
	if (kind === 'lyric') {
		if (fromRow.type === 'lyric') roll._intents?.onReorderLyricLane?.(fromRow.lane, countTracksBefore(layout.rows, to));
		return;
	}
	if (kind === 'audio') {
		if (fromRow.type === 'audio') roll._intents?.onReorderAudioLane?.(fromRow.lane, countTracksBefore(layout.rows, to));
		return;
	}
	if (fromRow.type !== 'track' || toRow.type !== 'track') return;
	if (roll._intents?.onReorderTrack) {
		roll._intents.onReorderTrack(fromRow.layer, toRow.layer);
		return;
	}
	// 没有拖拽排序回调时退化为逐格移动
	const dir = toRow.layer > fromRow.layer ? 1 : -1;
	const steps = Math.abs(toRow.layer - fromRow.layer);
	for (let step = 0; step < steps; step++) {
		roll._intents?.onMoveTrack?.(fromRow.layer + step * dir, dir);
	}
}

/** 目标行 (含) 之前有多少条 NBS 轨道 → 插入位置 after (-1 = 最上方). */
function countTracksBefore(rows: ReadonlyArray<{ type: string }>, limit: number): number {
	let count = -1;
	for (let row = 0; row <= Math.min(limit, rows.length - 1); row++) {
		if (rows[row]?.type === 'track') count++;
	}
	return count;
}

// ============ 悬浮提示 ============
/** 音轨信息栏的悬浮提示 (canvas title). */
export function updateTrackPanelTooltip(roll: Roll, x: number, y: number): void {
	let title = '';
	if (x < roll._currentPanelWidth && y >= roll._cfg.timelineHeight) {
		title = trackPanelTooltipText(roll, hitTestTrackPanel(roll, x, y));
	}
	if (roll.canvas.title !== title) roll.canvas.title = title;
}

export function clearTrackPanelTooltip(roll: Roll): void {
	if (roll.canvas.title) roll.canvas.title = '';
}

function trackPanelTooltipText(roll: Roll, hit: TrackPanelHit | null): string {
	if (!hit) return '';
	const info = hit.layer >= 0 ? roll.getTrackInfo(hit.layer) : null;
	switch (hit.type) {
		case 'name':
			return translate('点击重命名音轨');
		case 'selectall':
			return translate('选择这一轨的全部音符');
		case 'drag':
			return translate('拖动调整音轨顺序');
		case 'delete':
			return translate('删除这一条音轨');
		case 'volume':
			return translate('拖动调节音量，双击复位')
				+ ' (' + (info?.volume !== undefined ? info.volume : 100) + '%)';
		case 'mute':
			return translate('左键静音，右键独奏');
		case 'addentry':
			return translate('添加新音轨');
		case 'more':
			return translate('更多音轨操作');
		default:
			return '';
	}
}

// ============ 指针锁定 (音量旋钮) ============
/** 锁定指针并隐藏光标: 旋钮拖动不再受光标位置限制, 与片段模式侧栏一致. */
export function lockKnobPointer(roll: Roll): void {
	if (typeof roll.canvas.requestPointerLock !== 'function') return;
	roll._knobPointerLocked = true;
	document.body.classList.add(KNOB_LOCK_CLASS);
	document.body.style.cursor = 'none';
	try {
		const pending = roll.canvas.requestPointerLock() as unknown as Promise<void> | void;
		if (pending && typeof pending.catch === 'function') pending.catch(() => undefined);
	} catch {
		// 权限/环境不支持: 退回普通拖动
	}
	if (roll._knobLockBindings) return;
	roll._knobLockBindings = true;
	const onChange = (): void => {
		// Esc 或浏览器解除锁定时收口, 避免光标恢复后继续用旧基准拖动
		if (document.pointerLockElement !== roll.canvas && roll._volumeKnobDrag) finishKnobDrag(roll);
		if (document.pointerLockElement !== roll.canvas) {
			document.body.classList.remove(KNOB_LOCK_CLASS);
			document.body.style.cursor = '';
			roll._knobPointerLocked = false;
		}
	};
	const onError = (): void => {
		document.body.classList.remove(KNOB_LOCK_CLASS);
		document.body.style.cursor = '';
		roll._knobPointerLocked = false;
	};
	document.addEventListener('pointerlockchange', onChange);
	document.addEventListener('pointerlockerror', onError);
	roll._eventsDisposers.push(() => {
		document.removeEventListener('pointerlockchange', onChange);
		document.removeEventListener('pointerlockerror', onError);
	});
}

export function unlockKnobPointer(roll: Roll): void {
	document.body.classList.remove(KNOB_LOCK_CLASS);
	document.body.style.cursor = '';
	roll._knobPointerLocked = false;
	if (document.pointerLockElement === roll.canvas && document.exitPointerLock) {
		try {
			document.exitPointerLock();
		} catch {
			// 已解除
		}
	}
}

/** 结束旋钮拖动并提交最终音量 (松手与指针解锁共用). */
export function finishKnobDrag(roll: Roll): void {
	const drag = knobDragOf(roll);
	if (!drag) return;
	roll._volumeKnobDrag = null;
	roll._mouseDown = false;
	unlockKnobPointer(roll);
	roll.canvas.style.cursor = '';
	const info = roll.getTrackInfo(drag.layer);
	const finalValue = drag.lastVal !== undefined ? drag.lastVal : info.volume !== undefined ? info.volume : 100;
	commitTrackVolume(roll, drag.layer, finalValue);
}

/** 音量旋钮拖动状态 (字段是 `Record<string, unknown>`, 这里给出形状). */
export function knobDragOf(roll: Roll): VolumeKnobDrag | null {
	return roll._volumeKnobDrag as VolumeKnobDrag | null;
}
