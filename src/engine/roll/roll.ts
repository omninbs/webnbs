/**
 * The roll canvas: one canvas, its state, and the mixins that paint it.
 *
 * A roll owns exactly one 2D canvas and one overlay canvas. All document and view state lives on
 * the instance — the legacy editor read the same values from window globals and signals — so a
 * caller drives it by writing fields through methods and asking for a frame.
 *
 * This module declares the state and the data entry points; the behaviour is mixed on afterwards:
 * `view.ts` (camera and layout), `notes.ts` (notes, selection, clipboard) and `render.ts` (the
 * canvas backing store, the adaptive render scale, the static layer cache, the animation loops and
 * `render()`), which paints through `paint-grid`, `paint-notes` and `paint-panel` in the order the
 * legacy `render()` used.
 */

import type { Timebase } from '@/core/music';
import { RULER_BAR_HEIGHT, getConfig, getTimelineBarHeight, type RollConfig } from './config';
import { type Register, vanillaRegisters } from '@/core/music/register';
import type { MarqueeRect, SelectionMode } from './marquee';
import type { PanelLabel } from './panel-labels';
import { bindRollEvents } from './interactions';
import { bindTouchEvents } from './touch';
import { bindWheelEvents } from './wheel';
import { installNotesMethods } from './notes';
import { detectDesktop, installRenderMethods } from './render';
import { rollSurfaceMethods, type RollSurfaceMethods } from './surface';
import {
	rollViewMethods,
	type AudioBufferMap,
	type AudioClip,
	type AudioLane,
	type LyricClip,
	type LyricLane,
	type RollViewMethods,
	type RowLayout,
	type TimelineMapMode,
	type TrackAnimState,
} from './view';

// ============ Data model ============
/** One note on the canvas: `layer` is its current display row, not a persisted layer; `id` ties it to the document. */
export interface RollNote {
	id?: string;
	tick: number;
	layer: number;
	instrument: number;
	key: number;
	velocity: number;
	pan: number;
	pitch: number;
	/** Detune in cents; optional so a surface that has no detune keeps the default voice. */
	detune?: number;
}

/**
 * One display row as the app last pushed it.
 *
 * A track group's first row carries the track's identity and spans all its derived rows;
 * continuation rows only carry shared mix state for masks and soloing. Names, mute and volume are
 * document state; `solo` is the session's solo set mirrored onto rows, and only the app writes it,
 * so the roll never owns a solo of its own.
 */
export interface TrackInfo {
	name: string;
	muted: boolean;
	solo: boolean;
	volume: number;
	/** A separator or non-editable row: painted blank and never hit-tested. */
	readOnly?: boolean;
	/** Number of consecutive rows covered by this track group's panel; one by default. */
	span?: number;
	/** Row continues the previous group's panel and draws no controls of its own. */
	continuation?: boolean;
}

/** Tool mode, with the same values as the legacy currentTool. */
export type RollTool = 'default' | 'select' | 'eraser' | 'brush' | 'performance';

/**
 * What the canvas's vertical axis means to editing.
 *
 * Global view addresses tracks on the vertical axis; Track view has one track and its derived rows
 * are display-only, so vertical movement addresses pitch while placement ignores row boundaries and
 * lets the formatter grow rows.
 */
export type VerticalAxis = 'track' | 'pitch';

/** One entry of the place/delete animation queue. */
export interface NoteAnim {
	tick: number;
	layer: number;
	startTime: number;
	duration: number;
	type: string;
}

/** Playback highlight window (the note lights up while it plays). */
export interface PlayHighlight {
	startTime: number;
	duration: number;
}

/** Follow mode: by page / by tick / by frame. */
export type FollowMode = 'page' | 'tick' | 'frame';

/** Follow state: whether it is on, the mode, and whether the playhead is centre-locked. */
export interface FollowState {
	enabled: boolean;
	mode: FollowMode;
	centered: boolean;
}

// ============ Construction ============
/** The piano roll canvas. */
export class Roll {
	readonly canvas: HTMLCanvasElement;

	ctx: CanvasRenderingContext2D;

	// ---- Data ----
	notes: RollNote[] = [];
	/** Registers of the song's instruments, pushed by the app with the notes, so paint asks the note's own instrument. */
	registers: ReadonlyMap<number, Register> = vanillaRegisters();
	selectedNotes: Record<string, boolean> = {};
	clipboard: RollNote[] = [];
	_noteIdCounter = 1;

	// ---- View ----
	scrollX = 0;
	scrollY = 0;
	zoom: number;
	zoomX = 1;   // extra horizontal zoom (always 1, overall zoom only)
	zoomY = 1;   // extra vertical zoom
	displayWidth = 0;
	displayHeight = 0;
	/** Note inset (left/right padding in px; 0-16; not persisted, current session only). */
	notePadding = 0;

	// ---- Performance: RAF throttling + note spatial index ----
	_renderRAF: number | null = null;
	_notesByTick: Record<number, number[]> = {};
	_noteIndexDirty = true;
	/** layer -> instrument, so panel colouring does not have to walk every note each frame. */
	_layerInstrument: Record<number, number> = {};

	// ---- Adaptive render scale ----
	_renderScale = 0;
	_maxRenderScale = 1;
	_lastFrameSampleAt = 0;
	_frameSamples: number[] = [];
	_fastFrameSince = 0;
	_lastScaleChangeAt = 0;
	_overlayHidden = false;
	_scaleAnchor: { w: number; h: number; dpr: number } | null = null;
	/** Frame-rate cap set by the user; it sets the per-frame budget of the self-tuning. */
	renderFpsLimit = 60;

	// ---- Offscreen canvas: static layer cache (background/grid/mute mask) ----
	_staticLayerCanvas: HTMLCanvasElement | null = null;
	_staticLayerCtx: CanvasRenderingContext2D | null = null;
	_staticLayerDirty = true;
	_staticLayerScrollX = -1;
	_staticLayerScrollY = -1;
	_staticLayerZoom = -1;
	_staticLayerZoomY = -1;
	_staticLayerTrackCount = -1;
	_staticLayerTotalTicks = -1;
	_staticLayerWidth = -1;
	_staticLayerHeight = -1;
	/** Cache signature of the edit area origin (side panel width + timeline height). */
	_staticLayerOriginSig = '';

	// ---- Overlay canvas (playhead / progress marker) ----
	_overlayCanvas: HTMLCanvasElement | null = null;
	_overlayCtx: CanvasRenderingContext2D | null = null;

	// ---- Marquee: anchored in grid coordinates (so scrolling cannot shift it) ----
	_selectStartTick = 0;
	_selectStartLayer = 0;
	/** Selection rule of the active marquee gesture, captured at press. */
	_selectMode: SelectionMode = 'replace';
	/** Selection at the moment the marquee started; add/subtract are applied against this snapshot. */
	_selectBase: Record<string, boolean> = {};
	/** Template voice captured when an empty click clears the selection, so the click still places with the selected note's voice. */
	_pendingTemplate: { key: number; instrument: number } | null = null;

	// ---- Mouse/touch gesture state (read by the drag tests) ----
	_mouseDown = false;
	_mouseButton = -1;
	_dragStartX = 0;
	_dragStartY = 0;
	_dragNoteStart: Record<string, unknown> = {};
	_dragPreview: Record<string, unknown> | null = null;
	_hasMoved = false;
	_isSelecting = false;
	_selectionRect: MarqueeRect | null = null;
	/** Desktop click/drag threshold (px). */
	_dragThreshold = 6;
	_pendingPlace = false;
	_isPanning = false;
	_panButton = -1;
	_spaceHeld = false;
	_isDraggingNote = false;
	_isDraggingPlayhead = false;
	_isDraggingProgressBar = false;
	_isTimelineDrag = false;
	_isDraggingTrack = false;
	_volumeKnobDrag: Record<string, unknown> | null = null;
	_lyricDrag: Record<string, unknown> | null = null;
	_audioDrag: Record<string, unknown> | null = null;
	_segDrag: Record<string, unknown> | null = null;
	_segLyricDrag: Record<string, unknown> | null = null;
	_segSeekDrag = false;
	_scrollAnimRAF: number | null = null;

	// ---- Long-press / animation state ----
	_noteAnims: NoteAnim[] = [];
	_playHighlights: Record<string, PlayHighlight> = {};
	_trackHighlights: Record<string, PlayHighlight[]> = {};
	_animLoopRunning = false;
	_animLoopRAF: number | null = null;
	/** Playback render loop: repaints every frame while playing, driving the playhead and the follow scroll at the display rate. */
	_playLoopRunning = false;
	_playLoopRAF: number | null = null;
	_btnGlowDirty = false;
	/** System "reduce motion": skip the small in-canvas animations and show the final state at once. */
	_reduceMotion = false;

	// ---- Current instrument / current tool mode ----
	/** Editing semantics of the vertical axis; set by the host from the NBS view scope. */
	verticalAxis: VerticalAxis = 'track';
	currentInstrument = 0;
	currentTool: RollTool = 'default';
	performanceSelectedLayers: number[] = [];
	_highlightLayer = -1;
	/** Generic track-select mode (reused by song compression and others): null | 'compression'. */
	_trackSelectMode: 'compression' | null = null;
	compressionSelectedLayers: number[] = [];
	_showKeyLabels = false;

	// ---- Track info (layer -> track info) ----
	trackInfo: Record<number, TrackInfo> = {};
	/** Global view panel labels: one pure label row per track group. */
	panelLabels: PanelLabel[] = [];

	// ---- Authoring aids / hover preview ----
	assistConfig: unknown = null;
	_hoverSustainCells: { tick: number; layer: number; velocity: number }[] | null = null;
	_findHighlightId: string | null = null;

	// ---- Playhead / region ----
	/** The single time value: a float tick written by the store and only read by paints and hit tests. */
	playheadTick: number | null = 0;
	/** Document length: the content spans `[startTick, totalTicks)` in ticks. */
	totalTicks = 0;
	/**
	 * First tick the document occupies: zero, or the earliest negative tick a note or the loop uses.
	 *
	 * `totalTicks` is a length above this floor, so a camera shows the negative region by scrolling
	 * left of zero; the mount pushes the value, exactly like the length.
	 */
	startTick = 0;
	/** The document's bar grid, pushed with the song; null until one arrives, so no default is invented. */
	timebase: Timebase | null = null;
	isPlaying = false;
	smoothScrollEnabled = false;
	_playbackViewHold = false;
	_playbackReturnRAF: number | null = null;
	regionStart = -1;
	regionEnd = -1;

	// ---- Playback follow (set by the app layer) ----
	followProgress = true;
	followMode: FollowMode = 'frame';

	// ---- Lyric annotations ----
	lyricTicks: LyricClip[] = [];
	lyricLanes: LyricLane[] = [];
	lyricSelectedId: string | null = null;
	lyricSelectedIds: string[] = [];
	DEFAULT_LYRIC_DURATION = 4;

	// ---- Timeline bar / track group annotations ----
	/** Note minimap vertical mapping: 'pitch' by pitch / 'track' by track position. */
	timelineMapMode: TimelineMapMode = 'track';
	/** Timeline bar position: false = top (default) / true = bottom. */
	timelineAtBottom = false;
	_tlHeight: number;
	/** Bottom reserve height (px): with the piano keyboard expanded, the bottom timeline bar gives way to the area above the keyboard. */
	_kbReserve = 0;
	_baseTimelineHeight: number;
	_lyricLaneBase: number | null = null;
	_miniMapDirty = true;

	// ---- Audio lanes ----
	audioLanes: AudioLane[] = [];
	audioClips: AudioClip[] = [];
	audioSelectedId: string | null = null;
	audioBuffers: AudioBufferMap | null = null;
	_audioPeaks: Record<string, unknown> = {};
	_wavePeaks: Record<string, unknown> = {};
	_audioHover: Record<string, unknown> | null = null;
	DEFAULT_AUDIOCLIP_DURATION = 4;

	// ---- Row layout cache ----
	_rowLayoutSig: string | null = null;
	_rowLayoutCache: RowLayout | null = null;

	// ---- Track reorder animation ----
	_trackAnim: TrackAnimState = { off: {}, target: {}, raf: null, active: false };
	_trackAnimPendingReorder: { from: number; to: number; kind: string } | null = null;

	// ---- Collapsible panel ----
	/** Whether the left track panel column is shown; Track view hides it because the track is the page. */
	panelVisible = true;
	_isDesktop: boolean;
	_panelAnimating = false;
	_panelTargetWidth: number;
	_panelAnimStart = 0;
	_panelAnimStartWidth: number;
	_currentPanelWidth: number;
	_trackNameInput: { remove(): void } | null = null;

	// ---- Panel opacity (0-1, 1 = opaque) ----
	panelAlpha = 1;
	trackPanelAlpha = 1;
	/** Grid opacity (0 = opaque, 1 = fully transparent). */
	gridOpacity = 0;
	volumeOpacityEnabled = false;
	trackHighlightEnabled = false;
	trackHighlightColorEnabled = true;
	trackHighlightPositionMode: 'pitch' | 'volume' = 'pitch';

	// ---- Dynamic row count (derived layers + separators) / full-redraw flag ----
	trackCount = 1;

	/** Currently selected pitch (piano keyboard); -1 means none. */
	_selectedKey = -1;

	_fullRedrawNeeded = true;
	_lastRenderAt = 0;

	_cfg: RollConfig;

	constructor(canvas: HTMLCanvasElement) {
		this.canvas = canvas;
		const ctx = canvas.getContext('2d', { alpha: true });
		if (!ctx) throw new Error('Roll: 2D context unavailable');
		this.ctx = ctx;
		this._cfg = getConfig();
		this.zoom = this._cfg.defaultZoom;

		this._tlHeight = getTimelineBarHeight() + RULER_BAR_HEIGHT;
		this._baseTimelineHeight = this._cfg.timelineHeight;

		const isDesktop = detectDesktop();
		const defaultPanelW = this._cfg.sidePanelWidth;
		this._isDesktop = isDesktop;
		this._panelTargetWidth = defaultPanelW;
		this._panelAnimStartWidth = defaultPanelW;
		this._currentPanelWidth = defaultPanelW;

		this._reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
	}

	// ============ Lifecycle ============
	/** Sizes the canvas, installs the events and paints the first frame; called once by `createRoll`. */
	init(): void {
		this._setupCanvas();
		this.bindEvents();
		this.render();
	}

	/**
	 * Event mount point.
	 *
	 * Dispatching mouse, touch and keyboard is not this module's job: the gesture modules bind here and
	 * read the same state fields.
	 */
	bindEvents(): void {
		bindRollEvents(this);
		bindWheelEvents(this);
		bindTouchEvents(this);
	}

	// ============ Playhead position ============
	/**
	 * Tick used for rendering.
	 *
	 * Time itself is already a float, so there is no interpolation here: any tween would become a second clock.
	 */
	_getDisplayTick(): number {
		return this.playheadTick != null ? this.playheadTick : 0;
	}

	/**
	 * Follow state: whether it is on, which mode follows, and whether the playhead is centre-locked.
	 *
	 * The app layer writes the fields; the engine does not read app state.
	 */
	_followState(): FollowState {
		const enabled = this.followProgress !== false;
		const mode = this.followMode;
		return { enabled: enabled, mode: mode, centered: enabled && mode !== 'page' };
	}

	/** Centred follow target scrollX: the playhead is pinned at the left third of the visible area. */
	_followScrollTarget(tick: number, w: number, pw: number, cellW: number, mode: FollowMode): number {
		const visible = w - pw;
		const playheadX = pw + visible / 3;
		// Tick mode quantises to whole ticks, frame mode stays continuous
		const t = mode === 'tick' ? Math.floor(tick) : tick;
		const target = t * cellW + pw - playheadX;
		return Math.max(this._getMinScrollX(), Math.min(target, this._getMaxScrollX()));
	}

	/** Page follow target scrollX: the visible content width is one page, aligned page-wise (like turning pages). */
	_pageScrollTarget(tick: number, w: number, pw: number, cellW: number): number {
		const pageW = Math.max(1, w - pw);
		const x = tick * cellW;
		const target = pageW * Math.floor(x / pageW);
		return Math.max(this._getMinScrollX(), Math.min(target, this._getMaxScrollX()));
	}

	/** Called every frame: sets scrollX from the follow switch and follow mode. */
	_applyPlaybackAutoScroll(): void {
		if (!this.isPlaying) return;
		// The user is dragging to look around during playback (pan / progress bar): pause the auto-scroll
		if (this._playbackViewHold || this._playbackReturnRAF) return;
		const w = this.displayWidth;
		const pw = this._editOriginX();
		const cellW = this._cfg.cellW * this._zoomX();
		if (!(w > 0) || !(cellW > 0)) return;
		const fs = this._followState();
		const tick = this._getDisplayTick();
		if (!Number.isFinite(tick)) return;
		// Follow off: turn a page only when the playhead leaves the visible area, bringing it back into view
		if (!fs.enabled) {
			const screenX = tick * cellW - this.scrollX + pw;
			if (screenX < pw || screenX > w) {
				this.scrollX = this._pageScrollTarget(tick, w, pw, cellW);
				this._fullRedrawNeeded = true;
			}
			return;
		}
		// Follow on: centred follow pins the playhead, page follow turns pages like a book
		const target = fs.centered
			? this._followScrollTarget(tick, w, pw, cellW, fs.mode)
			: this._pageScrollTarget(tick, w, pw, cellW);
		if (Math.abs(target - this.scrollX) > 0.01) {
			this.scrollX = target;
			this._fullRedrawNeeded = true;
		}
	}

	/** Drops playback highlights that have finished. */
	_processPlayHighlights(): void {
		const now = performance.now();
		for (const key of Object.keys(this._playHighlights)) {
			const highlight = this._playHighlights[key];
			if (now - highlight.startTime >= highlight.duration) delete this._playHighlights[key];
		}
	}

	// ============ Note index ============
	/** Rebuilds the note spatial index (bucketed by tick) + the layer→instrument colour cache. */
	_rebuildNoteIndex(): void {
		this._notesByTick = {};
		this._layerInstrument = {};
		for (let i = 0; i < this.notes.length; i++) {
			const note = this.notes[i];
			const tick = note.tick;
			if (!this._notesByTick[tick]) this._notesByTick[tick] = [];
			this._notesByTick[tick].push(i);
			// Record the instrument of the first note on each layer (used for the panel colour)
			if (this._layerInstrument[note.layer] === undefined) {
				this._layerInstrument[note.layer] = note.instrument;
			}
		}
		this._noteIndexDirty = false;
	}

	/** Marks the index dirty (called on addNote/removeNote/paste/moveNote). */
	_markNoteIndexDirty(): void {
		this._noteIndexDirty = true;
		this._miniMapDirty = true;
	}

	/** Whether a note id is already taken. */
	_noteIdExists(id: string): boolean {
		for (const note of this.notes) {
			if (note.id === id) return true;
		}
		return false;
	}

	/**
	 * Generates a globally unique note id.
	 *
	 * Defensive: if `_noteIdCounter` lands on an existing id after a reset or a gap, keep incrementing
	 * until it is unique; the id keys every state that is indexed by note (selection, moves, playback
	 * highlights), so a duplicate would make two notes share state.
	 */
	_nextId(): string {
		let id: string;
		do {
			id = 'note_' + this._noteIdCounter++;
		} while (this._noteIdExists(id));
		return id;
	}

	/** Scans the highest number among the existing note ids and resets the counter to it + 1. */
	_recalcNoteIdCounter(): void {
		let maxNum = 0;
		for (const note of this.notes) {
			const id = note.id;
			if (!id) continue;
			const m = /^note_(\d+)$/.exec(id);
			if (m) {
				const num = parseInt(m[1], 10);
				if (num > maxNum) maxNum = num;
			}
		}
		this._noteIdCounter = maxNum + 1;
	}

	// ============ Data entry points ============
	/**
	 * Replaces the whole note list.
	 *
	 * Overlap defence at the bottom: a (tick, layer) keeps only its first note; missing ids are filled
	 * in and the id counter is reset past the highest number.
	 */
	setNotesData(notes: RollNote[] | null | undefined): void {
		const src = notes || [];
		const seen: Record<string, boolean> = {};
		const cleaned: RollNote[] = [];
		for (const note of src) {
			const key = note.tick + '_' + note.layer;
			if (seen[key]) continue;
			seen[key] = true;
			cleaned.push(note);
		}
		this.notes = cleaned;
		for (const note of this.notes) {
			if (!note.id) note.id = this._nextId();
		}
		this._recalcNoteIdCounter();
		this._markNoteIndexDirty();
		this.selectedNotes = {};
		this._fullRedrawNeeded = true;
		this.render();
	}

	/** Current note list (callers copy it if they need a read-only view). */
	getNotes(): RollNote[] {
		return this.notes;
	}

	/** Sets track info (mute/solo changes affect the static layer's mask). */
	setTrackInfo(layer: number, info: TrackInfo): void {
		this.trackInfo[layer] = info;
		this._staticLayerDirty = true;
	}

	/** Replaces the panel labels; the panel width and hit test follow this one list. */
	setPanelLabels(labels: readonly PanelLabel[]): void {
		this.panelLabels = labels.map((label) => ({ ...label }));
		this._fullRedrawNeeded = true;
	}

	/** Gets track info, falling back to default row info when unset. */
	getTrackInfo(layer: number): TrackInfo {
		return this.trackInfo[layer]
			|| { name: 'Track ' + (layer + 1), muted: false, solo: false, volume: 100 };
	}

	/** Switches the tool mode; leaving performance mode clears the performance track selection. */
	setTool(tool: RollTool): void {
		this.currentTool = tool;
		this._hoverSustainCells = null;
		if (tool !== 'performance') {
			this.performanceSelectedLayers = [];
			this._highlightLayer = -1;
		}
		this._fullRedrawNeeded = true;
		this.render();
	}

	/** Whether the given cell holds a note (the obstacle test for touch/mouse placement). */
	_noteAtCell(tick: number, layer: number): boolean {
		for (const note of this.notes) {
			if (note.tick === tick && note.layer === layer) return true;
		}
		return false;
	}
}

/** `Roll` once the camera/layout and surface methods are mixed in. */
export interface Roll extends RollViewMethods, RollSurfaceMethods {}

Object.assign(Roll.prototype, rollViewMethods, rollSurfaceMethods);
installNotesMethods(Roll);
installRenderMethods(Roll);

/** Creates an initialised roll; the caller feeds it data and calls `_setupCanvas` when the size changes. */
export function createRoll(canvas: HTMLCanvasElement): Roll {
	const roll = new Roll(canvas);
	roll.init();
	return roll;
}
