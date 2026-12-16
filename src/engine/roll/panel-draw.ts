/**
 * The track panel's drawing kit: the widened view, the row geometry, the button state and the
 * canvas primitives every row draws with.
 *
 * A row painter needs more of the roll than `Roll` declares — hover/press hits, the glow and name
 * caches, the add-button animation, the dragged layer — so the panel reads them through
 * `PanelStateFields`; all fields are optional, so an interaction writer can use the same names
 * without changing this module. The button geometry and the interaction state live here
 * rather than in the painter because the hit test and the draw pass must agree on the same numbers
 * and the same 0/1/2 button state.
 *
 * The primitives take a context and numbers (or a label and a width) and nothing else: the volume
 * knob, the drag grip, the delete chip, the row divider, the label truncation and the colour
 * helpers draw with fixed colours, radii and pixel arithmetic.
 */

import { clampVolumeLevel, VOLUME_LEVEL_MAX, type VolumeLevel } from '@/core/music/gain';
import { KEY_WINDOW } from '@/core/music/register';
import type { PlayHighlight, Roll } from './roll';
import type { AudioClip } from './view';

// ============ Panel state fields (not declared on Roll yet) ============
/** Button hit identity: the hover/press state of a panel button is recorded by layer + type. */
export interface PanelButtonHit {
	layer: number;
	type: string;
}

/**
 * Fields the track panel needs that `Roll` does not declare yet.
 *
 * All optional: when absent the panel draws with "no hover / no press, empty caches, dropdown collapsed".
 * A gesture module writes the same fields without changing this module.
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
	_draggedTrackLayer?: number;
	_dragTargetLayer?: number;
}

/** `Roll` plus the panel's private state. */
export type PanelRoll = Roll & PanelStateFields;

/** Playback highlight instance: carries the instrument colour, pitch and sensory level attached on trigger. */
export interface TrackHighlightEntry extends PlayHighlight {
	color?: string;
	key?: number;
	volumeLevel?: VolumeLevel;
}

// ============ Layout ============
/** Button geometry of one NBS track row (the draw pass and the hit test share these numbers). */
export interface TrackButtonLayout {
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
}

/** Button geometry of a lyric/audio lane row: delete and drag handle only, no mute/volume/select-all. */
export interface LyricLaneButtonLayout {
	btnSize: number;
	dragX: number;
	dragW: number;
	deleteX: number;
	deleteW: number;
	nameStart: number;
	nameEnd: number;
}

/** Draw parameters shared by every row in one frame. */
export interface PanelFrame {
	roll: PanelRoll;
	ctx: CanvasRenderingContext2D;
	/** Panel width. */
	pw: number;
	/** Canvas height. */
	h: number;
	/** Top edge of the edit area (the timeline height). */
	top: number;
	/** Row height (cellH × zoomY). */
	cellH: number;
	layout: TrackButtonLayout;
}

/** NBS row button positions: name/volume/M/select-all/delete/drag on desktop, select-all/drag/more on mobile. */
export function getTrackButtonLayout(roll: Roll, cellH: number): TrackButtonLayout {
	const pw = roll._currentPanelWidth;
	// Touch buttons grow to >=16px so a finger can hit them reliably (desktop keeps the compact styling)
	const btnSize = roll._isDesktop
		? Math.min(14, cellH * 0.55)
		: Math.max(16, Math.min(22, cellH * 0.66));

	if (roll._isDesktop && pw >= 220) {
		const rightMargin = 4;
		const btnGap = 1;
		const btnW = 16;
		const btnH = Math.min(20, cellH * 0.7);
		const dragW = 14;
		// Volume area: knob + value, fixed width, right up against the left of the M button (including a 2px gap)
		const volumeKnobAreaWidth = 48;

		let x = pw - rightMargin;
		const dragX = x - dragW; x -= dragW + btnGap;
		const deleteX = x - btnW; x -= btnW + btnGap;
		const selectX = x - btnW; x -= btnW + btnGap;
		// Mute/solo are merged into one round toggle: left click mutes, right click solos
		const muteX = x - btnW;
		const volumeKnobEnd = muteX - 2;
		// Keep at least 44px for the name, so the volume area cannot squeeze it out on a narrow panel
		const volumeKnobStart = Math.max(8 + 44, volumeKnobEnd - volumeKnobAreaWidth);

		const nameStart = 8;
		const nameEnd = volumeKnobStart - 4;

		return {
			btnSize: btnH,
			isDesktop: true,
			nameStart: nameStart,
			nameEnd: nameEnd,
			volumeKnobStart: volumeKnobStart, volumeKnobEnd: volumeKnobEnd,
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

	// Laid out right to left: more (⋮) → drag handle → select all
	// M/S/volume/delete collapse into the "more" menu so the buttons do not overflow a small screen
	let x = pw - 2;
	let moreX = x - moreW; x -= moreW + gap;
	let dragX = x - smallW; x -= smallW + gap;  // drag handle
	let selX = x - selW; x -= selW + gap;

	// Dynamic crowding test: the name area needs at least 30px to count as uncrowded
	let nameEnd = x;
	const nameStart = 6;
	const nameSpace = nameEnd - nameStart;
	const crowded = nameSpace < 30;

	// Still crowded: hide the select-all button, keeping more and the drag handle
	if (crowded) {
		x = pw - 2;
		moreX = x - moreW; x -= moreW + gap;
		dragX = x - smallW; x -= smallW + gap;
		selX = -1; selW = 0;  // mark as hidden
		nameEnd = x;
	}

	return {
		btnSize: btnSize,
		isDesktop: false,
		nameStart: nameStart,
		nameEnd: nameEnd,
		volumeKnobStart: 0, volumeKnobEnd: 0,
		muteX: 0, muteW: 0,
		selX: selX, selW: selW,
		deleteX: 0, deleteW: 0,
		dragX: dragX, dragW: smallW,
		moreX: moreX, moreW: moreW,
		crowded: crowded,
	};
}

/** Lyric/audio lane row button positions: delete + drag handle only, sized like an NBS track row. */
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

// ============ Button state / easing ============
/** Button interaction state: 0 = normal, 1 = hover, 2 = pressed. */
export function buttonState(roll: PanelRoll, layer: number, type: string): number {
	const pressed = roll._trackPanelPressed;
	if (pressed && pressed.layer === layer && pressed.type === type) return 2;
	const hover = roll._trackPanelHover;
	if (hover && hover.layer === layer && hover.type === type) return 1;
	return 0;
}

/** Button highlight easing, 0..1: about 0.62 on hover, 1 pressed, falling back on release; asks for another frame until settled. */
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

/** Pulls the previous frame's highlight values towards their target (so they fade even after leaving a button). */
export function settleButtonGlows(panel: PanelRoll): void {
	const glowMap = panel._btnGlowMap;
	if (!glowMap) return;
	for (const key of Object.keys(glowMap)) {
		const parts = key.split(':');
		buttonGlow(panel, parseInt(parts[0], 10), parts[1]);
	}
}

/** Button hover/press highlight helper (smoothly eased, laid over the button background without covering the text/icon). */
export function paintButtonGlow(frame: PanelFrame, layer: number, type: string, x: number, y: number, w: number, h: number): void {
	const glow = buttonGlow(frame.roll, layer, type);
	if (glow <= 0.01) return;
	frame.ctx.fillStyle = 'rgba(255,255,255,' + (0.28 * glow).toFixed(3) + ')';
	frame.ctx.fillRect(x, y, w, h);
}

/** Press-scale easing for the add button: shrinks to 0.94 while pressed and springs back on release; keeps its size while the menu is open. */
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

/** Chevron flip easing of the add button: turns to π (pointing up) while open, back to 0 when closed. */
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

// ============ Colour / data lookups ============
/** Sensory volume level of a playback highlight (0..1); a missing payload sits at unity level. */
export function highlightVolumeLevelOf(highlight: TrackHighlightEntry): VolumeLevel {
	return typeof highlight.volumeLevel === 'number' && Number.isFinite(highlight.volumeLevel)
		? clampVolumeLevel(highlight.volumeLevel)
		: (VOLUME_LEVEL_MAX as VolumeLevel);
}

/** Finds an audio clip by id; the panel only uses it to highlight the owning lane. */
export function findAudioById(roll: Roll, id: string | null): AudioClip | null {
	if (id == null) return null;
	for (const clip of roll.audioClips) {
		if (clip.id === id) return clip;
	}
	return null;
}

// ============ Drawing helpers ============
/** Volume knob (canvas version): a 270° arc + centre disc + pointer, driven by sensory level 0..1. */
export function drawVolumeKnob(ctx: CanvasRenderingContext2D, x: number, cy: number, d: number, volumeLevel: VolumeLevel, muted: boolean, hover: boolean): void {
	const r = Math.max(5, d / 2);
	const cx = x + r;
	const start = Math.PI * 0.75;          // lower left (matches CSS conic 225deg)
	const sweep = Math.PI * 1.5;           // 270° clockwise
	const ratio = clampVolumeLevel(volumeLevel);
	// Track arc
	ctx.beginPath();
	ctx.arc(cx, cy, r - 1, start, start + sweep);
	ctx.strokeStyle = muted ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.16)';
	ctx.lineWidth = 2;
	ctx.lineCap = 'round';
	ctx.stroke();
	// Value arc
	if (ratio > 0) {
		ctx.beginPath();
		ctx.arc(cx, cy, r - 1, start, start + sweep * ratio);
		ctx.strokeStyle = muted ? 'rgba(255,255,255,0.25)'
			: (ratio <= 0 ? '#c94a4a' : (hover ? '#5b86c9' : '#5b86c9'));
		ctx.lineWidth = 2;
		ctx.lineCap = 'round';
		ctx.stroke();
	}
	// Centre disc
	ctx.beginPath();
	ctx.arc(cx, cy, Math.max(2.5, r - 3.6), 0, Math.PI * 2);
	ctx.fillStyle = '#262626';
	ctx.fill();
	// Pointer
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

/** Track drag handle: faint six-dot grip on desktop; a light three-line grip pad on mobile. */
export function drawTrackDragHandle(ctx: CanvasRenderingContext2D, x: number, w: number, h: number, cy: number, isDesktop: boolean): void {
	const cx = x + w / 2;
	const gripInk = 'rgba(255, 255, 255, 0.26)';
	if (isDesktop) {
		// Multi-row grip dots suggest a grabbable surface; kept at background-level opacity so they do not compete with the buttons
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
	// Three-line grip, long press to drag into a new position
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

/** Delete button: faint fill, red outline and a vector cross, shared by NBS tracks / lyric lanes / audio lanes. */
export function paintDeleteChip(frame: PanelFrame, layer: number, type: string, x: number, textY: number, w: number, h: number): void {
	const { ctx } = frame;
	ctx.fillStyle = 'rgba(255,255,255,0.06)';
	ctx.fillRect(x, textY - h / 2, w, h);
	paintButtonGlow(frame, layer, type, x, textY - h / 2, w, h);
	ctx.strokeStyle = 'rgba(201,74,74,0.5)';
	ctx.lineWidth = 0.5;
	ctx.strokeRect(x, textY - h / 2, w, h);
	const cx = x + w / 2;
	const s = Math.max(2.5, Math.min(5, h * 0.22));
	ctx.strokeStyle = '#c94a4a';
	ctx.lineWidth = 1.4;
	ctx.lineCap = 'round';
	ctx.beginPath();
	ctx.moveTo(cx - s, textY - s);
	ctx.lineTo(cx + s, textY + s);
	ctx.moveTo(cx + s, textY - s);
	ctx.lineTo(cx - s, textY + s);
	ctx.stroke();
}

/** Row divider (shared by NBS / lyric / audio lane rows). */
export function paintRowDivider(ctx: CanvasRenderingContext2D, pw: number, bottom: number): void {
	ctx.strokeStyle = 'rgba(255,255,255,0.04)';
	ctx.lineWidth = 0.5;
	ctx.beginPath();
	ctx.moveTo(0, bottom - 0.5);
	ctx.lineTo(pw, bottom - 0.5);
	ctx.stroke();
}

/** Rect path with four independent corner radii; when the dropdown opens, the side touching the menu becomes square. */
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

/** Truncates a label to the available width, appending '..'; shared by lyric/audio lane rows and track names. */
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

/** Track name truncation: the result is cached by "name|available width|font", avoiding a per-character measureText for every visible row each frame. */
export function truncateTrackName(roll: PanelRoll, ctx: CanvasRenderingContext2D, name: string, maxTextW: number): string {
	let cache = roll._trackNameCache || (roll._trackNameCache = {});
	const key = name + '|' + maxTextW + '|' + ctx.font;
	const cached = cache[key];
	if (cached !== undefined) return cached;

	const displayName = truncateLabel(ctx, name, maxTextW);
	// About 512 entries at most, cleared wholesale beyond that (the same policy as the audio clip label cache)
	if (Object.keys(cache).length >= 512) cache = roll._trackNameCache = {};
	cache[key] = displayName;
	return displayName;
}

/** Maps the Minecraft pitch range F#3(33) ~ F#5(57) to a panel x position; outside it, to the left/right edge. */
export function pitchToPanelX(key: number | undefined, pw: number): number {
	const pitch = Number(key);
	if (!Number.isFinite(pitch)) return pw * 0.5;
	const span = KEY_WINDOW.high - KEY_WINDOW.low;
	let frac = (pitch - KEY_WINDOW.low) / span;
	if (frac < 0) frac = 0;
	if (frac > 1) frac = 1;
	return pw * frac;
}

/** hex colour + alpha → rgba string; used for the fade-out gradient. */
export function colorWithAlpha(color: string, alpha: number): string {
	const src = String(color || '#5b86c9').trim();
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
