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
import { clampVolumeLevel, gainFromVolumeLevel, volumeLevelFromGain, GAIN_UNITY, type VolumeLevel } from '@/core/music/gain';
import type { Roll, TrackInfo } from './roll';
import { panelLabelAt, type PanelLabelGeometry } from './panel-labels';
import { reportReject } from './hints';

// ============ Constants ============
/** Volume-knob drag sensitivity in sensory level per pixel (0.4 percentage points). */
export const VOLUME_LEVEL_PER_PX = 0.004;
/** Body class that hides the cursor while the pointer is locked. */
const KNOB_LOCK_CLASS = 'knob-pointer-locked';

// ============ Shapes ============
type TrackVolumeKnobDrag = {
	layer: number;
	startY: number;
	/** Sensory level at press, 0..1. */
	startVolumeLevel: VolumeLevel;
	lockAccum: number;
	lastVolumeLevel?: VolumeLevel;
};

type TrackButtonLayout = {
	btnSize: number;
	isDesktop: boolean;
	nameStart: number;
	nameEnd: number;
	volumeKnobStart: number;
	volumeKnobEnd: number;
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

// ============ Button layout ============
/** Desktop button layout: drag grip / delete / select-all / mute from right to left, the volume area just left of mute, and the name area taking the remaining width. */
export function trackButtonLayout(roll: Roll, cellH: number): TrackButtonLayout {
	const pw = roll._currentPanelWidth;
	// Touch buttons grow to >=16px so a finger can hit them (desktop stays compact)
	const btnSize = roll._isDesktop
		? Math.min(14, cellH * 0.55)
		: Math.max(16, Math.min(22, cellH * 0.66));

	if (roll._isDesktop && pw >= 220) {
		const rightMargin = 4;
		const btnGap = 1;
		const btnW = 16;
		const btnH = Math.min(20, cellH * 0.7);
		const dragW = 14;
		const volumeKnobAreaWidth = 48;

		let x = pw - rightMargin;
		const dragX = x - dragW;
		x -= dragW + btnGap;
		const deleteX = x - btnW;
		x -= btnW + btnGap;
		const selectX = x - btnW;
		x -= btnW + btnGap;
		const muteX = x - btnW;
		const volumeKnobEnd = muteX - 2;
		// Keep at least 44px for the name so a narrow panel never squeezes it out
		const volumeKnobStart = Math.max(8 + 44, volumeKnobEnd - volumeKnobAreaWidth);
		return {
			btnSize: btnH,
			isDesktop: true,
			nameStart: 8,
			nameEnd: volumeKnobStart - 4,
			volumeKnobStart: volumeKnobStart,
			volumeKnobEnd: volumeKnobEnd,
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
	// Still crowded: hide select-all and keep more and the drag grip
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
		volumeKnobStart: 0,
		volumeKnobEnd: 0,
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

/** Lyric/audio row buttons: only delete + drag grip, sized like the NBS rows. */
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

// ============ Hit testing ============
/**
 * Which panel label is under the pointer, or null.
 *
 * The panel shows labels only; clicking anywhere in a track's sidebar span (its layer rows and
 * growth row) opens that track, while the trailing new-track row creates one. The hit test reads
 * the same group layout the painter reads, so a click never lands on a removed control.
 */
export function hitTestTrackPanel(roll: Roll, x: number, y: number): TrackPanelHit | null {
	const pw = roll._currentPanelWidth;
	if (pw <= 0) return null;
	const cellH = roll._cfg.cellH * roll._zoomY();
	const geometry: PanelLabelGeometry = {
		rowTop: (row) => roll._layerToScreen(row),
		rowHeight: cellH,
		viewportTop: roll._cfg.timelineHeight,
		viewportBottom: roll.displayHeight,
	};
	const hit = panelLabelAt(roll.panelLabels, geometry, x, y, pw);
	if (hit) return { layer: hit.label.row, type: 'label' };
	if (roll.newTrackStart < 0) return null;
	const rawRow = roll._rowAt(y);
	if (!Number.isFinite(rawRow) || rawRow < 0) return null;
	const layout = roll._rowLayout();
	if (rawRow >= layout.rows.length) return { layer: roll.newTrackStart, type: 'newtrack' };
	const item = layout.rows[rawRow];
	if (!item || item.type !== 'track') return null;
	const covering = roll.panelLabels.find((label) => item.layer >= label.row && item.layer < label.row + label.rows);
	if (covering) return { layer: covering.row, type: 'label' };
	return { layer: item.layer, type: 'newtrack' };
}

// ============ Panel actions ============
/** A click on the track panel resolves to one control: menu, rename, mute, select-all, delete, add track. */
export function handleTrackPanelHit(
	roll: Roll,
	hit: TrackPanelHit,
	e: { clientX: number; clientY: number },
): void {
	const intents = roll._intents;
	if (hit.type === 'newtrack') {
		intents?.onNewTrack?.(hit.layer);
		return;
	}
	if (hit.type === 'label') {
		intents?.onOpenTrack?.(hit.layer);
		return;
	}
	if (hit.type === 'addentry') {
		// "Add" dropdown: the menu opens on press and its mouseup cannot reset the pressed state, so clear it here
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
		// Select-all button: appends to the current selection instead of replacing it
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
	// Mute switch (left button mutes; right button solos through contextmenu)
	const info = roll.getTrackInfo(hit.layer);
	const updated: TrackInfo = {
		name: info.name,
		muted: hit.type === 'mute' ? !info.muted : info.muted,
		solo: info.solo,
		gain: info.gain,
	};
	roll.setTrackInfo(hit.layer, updated);
	intents?.onTrackChanged?.(hit.layer, updated);
	if (hit.type === 'mute') intents?.onHint?.({ kind: 'toggle', target: 'mute', on: updated.muted }, 'pointer');
	roll._fullRedrawNeeded = true;
	roll.render();
}

/**
 * Right-click on the mute switch = solo: the intent is the only door, because solo belongs to the app.
 *
 * The set is session state, so the surface asks for the toggle and repaints when the app pushes the
 * resulting rows back through `setSoloedLayers`; nothing here keeps a solo of its own.
 */
export function toggleTrackSolo(roll: Roll, layer: number): void {
	const on = !roll.getTrackInfo(layer).solo;
	roll._intents?.onToggleSolo?.(layer);
	roll._intents?.onHint?.({ kind: 'toggle', target: 'solo', on }, 'pointer');
}

// ============ Panel menus ============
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

	addItem(translate(info.muted ? 'roll.unmute' : 'roll.mute') + ' (M)', () => {
		const next = roll.getTrackInfo(layer);
		const updated: TrackInfo = { name: next.name, muted: !next.muted, solo: next.solo, gain: next.gain };
		roll.setTrackInfo(layer, updated);
		roll._intents?.onTrackChanged?.(layer, updated);
		roll._intents?.onHint?.({ kind: 'toggle', target: 'mute', on: updated.muted }, 'pointer');
		roll._fullRedrawNeeded = true;
		roll.render();
	});
	addItem(translate(info.solo ? 'roll.unsolo' : 'roll.solo') + ' (S)', () => {
		toggleTrackSolo(roll, layer);
	});
	menu.appendChild(buildVolumeKnobRow(roll, layer));
	addItem(translate('roll.deleteTrack'), () => {
		roll._intents?.onDeleteTrack?.(layer);
		roll._fullRedrawNeeded = true;
		roll.render();
	}, true);

	menu.style.display = 'block';
	positionFlyout(menu, clientX, clientY);
	closeOverlayOnOutsidePress(menu);
}

/** The volume-knob row inside a menu: dragging only changes the local display, release commits; double-click resets to unity. */
function buildVolumeKnobRow(roll: Roll, layer: number): HTMLElement {
	const info = roll.getTrackInfo(layer);
	const initial = volumeLevelFromGain(info.gain ?? GAIN_UNITY);
	const initialPercent = Math.round(initial * 100);
	const row = document.createElement('div');
	row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 12px;';
	row.innerHTML = '<span style="flex:1;">' + escapeHTML(translate('roll.volume')) + '</span>'
		+ '<div class="seg-lane-knob" style="width:24px;height:24px;--seg-v:' + initialPercent + ';">'
		+ '<div class="seg-lane-knob-dial" style="transform:rotate(' + (initial * 270 - 135) + 'deg)"></div></div>'
		+ '<span class="seg-lane-knob-val" style="min-width:26px;text-align:right;">' + initialPercent + '</span>';

	const knob = row.querySelector<HTMLElement>('.seg-lane-knob');
	const dial = row.querySelector<HTMLElement>('.seg-lane-knob-dial');
	const value = row.querySelector<HTMLElement>('.seg-lane-knob-val');
	if (!knob || !dial || !value) return row;

	let currentVolumeLevel = initial;
	let drag: { y: number; volumeLevel: VolumeLevel } | null = null;
	const apply = (next: number): void => {
		currentVolumeLevel = clampVolumeLevel(next);
		const percent = Math.round(currentVolumeLevel * 100);
		knob.style.setProperty('--seg-v', String(percent));
		knob.classList.toggle('zero', currentVolumeLevel <= 0);
		dial.style.transform = 'rotate(' + (currentVolumeLevel * 270 - 135) + 'deg)';
		value.textContent = String(percent);
	};
	knob.addEventListener('pointerdown', (event) => {
		event.preventDefault();
		event.stopPropagation();
		drag = { y: event.clientY, volumeLevel: currentVolumeLevel };
		roll._intents?.onTrackGainChangeStart?.(layer);
		try {
			knob.setPointerCapture(event.pointerId);
		} catch {
			// Without capture the drag still continues through pointermove
		}
	});
	knob.addEventListener('pointermove', (event) => {
		if (!drag) return;
		event.preventDefault();
		apply(drag.volumeLevel + (drag.y - event.clientY) * VOLUME_LEVEL_PER_PX);
		previewTrackVolumeLevel(roll, layer, currentVolumeLevel);
	});
	const endDrag = (): void => {
		if (!drag) return;
		drag = null;
		commitTrackVolumeLevel(roll, layer, currentVolumeLevel);
	};
	knob.addEventListener('pointerup', endDrag);
	knob.addEventListener('pointercancel', endDrag);
	knob.addEventListener('dblclick', () => {
		apply(1);
		commitTrackVolumeLevel(roll, layer, 1);
	});
	return row;
}

// ============ Volume ============
/** A knob drag only updates the local display in sensory level (writing the store every frame rebuilds tracks), release commits. */
export function previewTrackVolumeLevel(roll: Roll, layer: number, volumeLevel: number): VolumeLevel {
	const clamped = clampVolumeLevel(volumeLevel);
	const gain = gainFromVolumeLevel(clamped);
	const info = roll.getTrackInfo(layer);
	if (clamped !== volumeLevel) reportReject(roll._intents, 'limit');
	const previous = volumeLevelFromGain(info.gain ?? GAIN_UNITY);
	if (info.gain === gain) return clamped;
	roll.setTrackInfo(layer, { name: info.name, muted: info.muted, solo: info.solo, gain });
	roll._intents?.onHint?.({ kind: 'volume', target: 'track', volumeLevel: clamped, deltaVolumeLevel: clamped - previous }, 'pointer');
	roll._fullRedrawNeeded = true;
	roll.render();
	return clamped;
}

/** Commits the final sensory level as linear gain (persistence is the app's job). */
export function commitTrackVolumeLevel(roll: Roll, layer: number, volumeLevel: number): void {
	const clamped = previewTrackVolumeLevel(roll, layer, volumeLevel);
	roll._intents?.onSetTrackGain?.(layer, gainFromVolumeLevel(clamped));
}

/** Double-click on the volume knob resets it to unity; returns whether the knob was hit. */
export function tryTrackVolumeKnobDoubleClick(roll: Roll, e: MouseEvent): boolean {
	const { x, y } = pointOf(roll, e);
	if (x >= roll._currentPanelWidth || y < roll._cfg.timelineHeight) return false;
	const hit = hitTestTrackPanel(roll, x, y);
	if (!hit || hit.type !== 'volumeKnob') return false;
	const info = roll.getTrackInfo(hit.layer);
	if (volumeLevelFromGain(info.gain ?? GAIN_UNITY) === 1) {
		reportReject(roll._intents, 'noChange');
		return true;
	}
	roll._intents?.onTrackGainChangeStart?.(hit.layer);
	commitTrackVolumeLevel(roll, hit.layer, 1);
	return true;
}

// ============ Name editing ============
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
		const span = Math.max(1, Math.floor(roll.getTrackInfo(hit.layer).span ?? 1));
		top = roll._layerBaseY(hit.layer) + cellH * (span - 1) / 2;
		label = roll.getTrackInfo(hit.layer).name || 'Track ' + (hit.layer + 1);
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
	// 16px on touch: keeps iOS from zooming the page when the input takes focus
	const fontSize = !roll._isDesktop || isTouchLike() ? 16 : 11;
	input.style.cssText = 'position:fixed;z-index:10000;background:#1d1d1d;color:#cccccc;border:1px solid #4772b3;'
		+ 'border-radius:3px;padding:2px 4px;font-family:inherit;box-sizing:border-box;outline:none;'
		+ '-webkit-user-select:text;user-select:text;font-size:' + fontSize + 'px;';
	const rect = roll.canvas.getBoundingClientRect();
	input.style.left = rect.left + left + 'px';
	input.style.top = rect.top + top + 'px';
	input.style.width = outputWidth(roll, hit, cellH) + 'px';
	document.body.appendChild(input);
	roll._trackNameInput = input;
	// A press inside the input must not bubble to the canvas, or the panel hit test runs again and blurs the just-focused input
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

/** Name input width: as wide as the panel's name area, at least 60px. */
function outputWidth(roll: Roll, hit: TrackPanelHit, cellH: number): number {
	const layout = hit.type === 'name' ? trackButtonLayout(roll, cellH) : laneButtonLayout(roll, cellH);
	return Math.max(60, layout.nameEnd - layout.nameStart);
}

// ============ Track drag reordering ============
/** Drag-grip hit → row index + track kind (NBS/lyric/audio share one state machine). */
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
 * While dragging: update the drop row and make the other rows give way.
 *
 * The dragged track follows the pointer without easing while the other rows ease by "one slot";
 * lyric/audio rows move by insertion, so every row they pass must give way, while NBS tracks only
 * sort among track rows.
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
	// When sorting NBS tracks, a drop on a lyric/audio row snaps to the nearest track row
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

/** Release: the rows that gave way stay put, only the dragged track snaps to the drop row, and the reorder commits once the animation settles. */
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

/** Track reorder animation: offsets ease toward their targets and one reorder commits on settling (when not dragging). */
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
			// The dragged track is driven by the pointer-follow logic and does not ease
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
		// Settling while dragging only means the rows gave way; only the settle after release commits
		if (!dragging) commitTrackReorderIfPending(roll);
	};
	roll._trackAnim.active = true;
	roll._trackAnim.raf = requestAnimationFrame(step);
}

/** Stops the loop and clears the offsets (called when a drag is cancelled). */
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

/** Animation settled: clear the offsets and commit one reorder when pending. */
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

/** Drop row → target: NBS tracks hand over a layer, lyric/audio hand over an insertion position (after). */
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
		if (fromRow.layer !== toRow.layer) {
			roll._intents.onHint?.(
				{ kind: 'move', deltaTick: 0, deltaRow: toRow.layer - fromRow.layer, rowKind: 'track' },
				'pointer',
			);
		}
		return;
	}
	// Without a reorder callback, fall back to moving one row at a time
	const dir = toRow.layer > fromRow.layer ? 1 : -1;
	const steps = Math.abs(toRow.layer - fromRow.layer);
	for (let step = 0; step < steps; step++) {
		roll._intents?.onMoveTrack?.(fromRow.layer + step * dir, dir);
	}
}

/** How many NBS tracks sit at or before the target row → insertion position after (-1 = above everything). */
function countTracksBefore(rows: ReadonlyArray<{ type: string }>, limit: number): number {
	let count = -1;
	for (let row = 0; row <= Math.min(limit, rows.length - 1); row++) {
		if (rows[row]?.type === 'track') count++;
	}
	return count;
}

// ============ Tooltips ============
/** Track panel tooltips (the canvas title). */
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
		case 'label':
			return info?.name || '';
		case 'newtrack':
			return translate('roll.addTrackHint');
		case 'name':
			return translate('roll.trackRenameHint');
		case 'selectall':
			return translate('roll.trackSelectAllHint');
		case 'drag':
			return translate('roll.trackReorderHint');
		case 'delete':
			return translate('roll.trackDeleteHint');
		case 'volumeKnob':
			return translate('roll.trackVolumeHint')
				+ ' (' + Math.round(volumeLevelFromGain(info?.gain ?? GAIN_UNITY) * 100) + '%)';
		case 'mute':
			return translate('roll.trackMuteHint');
		case 'addentry':
			return translate('roll.addTrackHint');
		case 'more':
			return translate('roll.trackMoreHint');
		default:
			return '';
	}
}

// ============ Pointer lock (volume knob) ============
/** Locks the pointer and hides the cursor so a knob drag no longer depends on where the cursor is. */
export function lockKnobPointer(roll: Roll): void {
	if (typeof roll.canvas.requestPointerLock !== 'function') return;
	roll._knobPointerLocked = true;
	document.body.classList.add(KNOB_LOCK_CLASS);
	document.body.style.cursor = 'none';
	try {
		const pending = roll.canvas.requestPointerLock() as unknown as Promise<void> | void;
		if (pending && typeof pending.catch === 'function') pending.catch(() => undefined);
	} catch {
		// Unsupported permission or environment: fall back to a plain drag
	}
	if (roll._knobLockBindings) return;
	roll._knobLockBindings = true;
	const onChange = (): void => {
		// Finish when Esc or the browser releases the lock, so the cursor coming back never continues from a stale base
		if (document.pointerLockElement !== roll.canvas && roll._trackVolumeKnobDrag) finishTrackVolumeKnobDrag(roll);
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
			// Already released
		}
	}
}

/** Ends a knob drag and commits the final level (shared by release and pointer unlock). */
export function finishTrackVolumeKnobDrag(roll: Roll): void {
	const drag = volumeKnobDragOf(roll);
	if (!drag) return;
	roll._trackVolumeKnobDrag = null;
	roll._mouseDown = false;
	unlockKnobPointer(roll);
	roll.canvas.style.cursor = '';
	const info = roll.getTrackInfo(drag.layer);
	const finalVolumeLevel = drag.lastVolumeLevel !== undefined ? drag.lastVolumeLevel : volumeLevelFromGain(info.gain ?? GAIN_UNITY);
	commitTrackVolumeLevel(roll, drag.layer, finalVolumeLevel);
}

/** Volume-knob drag state in sensory level (the field is a `Record<string, unknown>`; this gives it a shape). */
export function volumeKnobDragOf(roll: Roll): TrackVolumeKnobDrag | null {
	return roll._trackVolumeKnobDrag as TrackVolumeKnobDrag | null;
}
