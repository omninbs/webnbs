/**
 * The piano view: a full-area keyboard roll for the whole song or one tick window.
 *
 * The view is the previous editor's piano window, embedded in the editor area instead of floating:
 * a header bar with the scope tabs and the track/instrument pickers, a toolbar, a measure ruler, a
 * real piano keyboard gutter and a velocity lane under the grid. The stylesheet that drew that
 * chrome is still the one imported by the app, so this module only builds the legacy class names and
 * paints the canvas.
 *
 * The module is browser-side and store-free. It reads the snapshot its caller pushes through the
 * handle and reports every edit or view request through the intents it was constructed with, so the
 * Preact shell stays the only writer of the document and the only place strings are translated.
 */

import { instrumentColor } from '@/core/song/palette';
import { contentLength } from '@/core/song/song';
import { TICKS_PER_BEAT } from '@/core/song/time';
import { KEY_MAX, KEY_MIN, type Note, type Song } from '@/core/song/types';
import { MINECRAFT_PITCH_MAX, MINECRAFT_PITCH_MIN, pitchClassLabel } from './config';

/** Pointer tools the piano view exposes; they map onto the shell's wider tool set. */
export type PianoWindowTool = 'draw' | 'select' | 'erase';

/** Which tick window the view shows: the whole song or the scoped segment/clip. */
export type PianoWindowScope = 'song' | 'segment';

/** One empty cell to fill; the caller supplies the layer and instrument. */
export interface PianoPlacement {
	tick: number;
	key: number;
}

/** Tick window the view is scoped to; `null` means the whole song. */
export interface PianoWindowRange {
	startTick: number;
	endTick: number;
}

/** One row of a header picker; `icon` is a sprite URL for the instrument list. */
export interface PianoWindowChoice {
	value: number;
	label: string;
	icon?: string;
}

/** Chrome labels resolved by the shell, so the engine never imports the locale store. */
export interface PianoWindowLabels {
	back: string;
	close: string;
	title: string;
	songScope: string;
	segmentScope: string;
	segment: string;
	track: string;
	instrument: string;
	onlyCurrent: string;
	allInstruments: string;
	velocity: string;
	measure: string;
	draw: string;
	erase: string;
	select: string;
	rowShorter: string;
	rowTaller: string;
	grid: readonly [string, string, string];
}

/** Everything a gesture or chrome press asks the caller to do. */
export interface PianoWindowIntents {
	onPlaceNotes(notes: readonly PianoPlacement[]): void;
	onMoveNotes(ids: readonly number[], deltaTick: number, deltaKey: number): void;
	onDeleteNotes(ids: readonly number[]): void;
	onSelect(ids: readonly number[], additive: boolean): void;
	onSeek(tick: number): void;
	onPreview(instrument: number, key: number): void;
	onSetVelocity(ids: readonly number[], velocity: number): void;
	onToolChange(tool: PianoWindowTool): void;
	onScopeChange(scope: PianoWindowScope): void;
	onSegmentChange(id: number): void;
	onLayerChange(layer: number): void;
	onInstrumentChange(instrument: number): void;
	onClose(): void;
}

/** The snapshot and callbacks that mount one view. */
export interface PianoWindowOptions extends PianoWindowIntents {
	song: Song;
	selection: ReadonlySet<number>;
	activeLayer: number;
	activeInstrument: number;
	playhead: number;
	playing: boolean;
	tool: PianoWindowTool;
	scope: PianoWindowScope;
	range: PianoWindowRange | null;
	onlyCurrent: boolean;
	canSegment: boolean;
	activeSegmentId: number | null;
	tracks: readonly PianoWindowChoice[];
	instruments: readonly PianoWindowChoice[];
	segments: readonly PianoWindowChoice[];
	labels: PianoWindowLabels;
}

/** The handle the shell keeps for the life of a mounted view. */
export interface PianoWindowHandle {
	setSong(song: Song): void;
	setSelection(ids: ReadonlySet<number>): void;
	setActiveLayer(layer: number): void;
	setActiveInstrument(instrument: number): void;
	setPlayhead(tick: number): void;
	setPlaying(playing: boolean): void;
	setTool(tool: PianoWindowTool): void;
	setScope(scope: PianoWindowScope, range: PianoWindowRange | null): void;
	setOnlyCurrent(onlyCurrent: boolean): void;
	setChoices(
		tracks: readonly PianoWindowChoice[],
		instruments: readonly PianoWindowChoice[],
		segments: readonly PianoWindowChoice[],
		activeSegmentId: number | null,
		canSegment: boolean,
	): void;
	fit(): void;
	dispose(): void;
}

const KEYBOARD_WIDTH = 54;
const RULER_HEIGHT = 26;
const DEFAULT_ROW_HEIGHT = 16;
const MIN_ROW_HEIGHT = 8;
const MAX_ROW_HEIGHT = 40;
const MIN_TICK_WIDTH = 0.5;
const MAX_TICK_WIDTH = 48;
const WHEEL_ZOOM_RATE = 0.0015;
const GRID_STEPS = [1, 8, 16] as const;
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);
const WHITE_INDEX_PC = [0, -1, 1, -1, 2, 3, -1, 4, -1, 5, -1, 6] as const;
const BLACK_LOWER_WHITE: Readonly<Record<number, number | undefined>> = { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 };

const BG = '#1e292e';
const GRID_MINOR = 'rgba(255, 255, 255, 0.045)';
const GRID_BEAT = 'rgba(255, 255, 255, 0.12)';
const GRID_BAR = 'rgba(255, 255, 255, 0.14)';
const ROW_WHITE = '#26343a';
const ROW_BLACK = '#223036';
const ROW_LINE = 'rgba(255, 255, 255, 0.05)';
const RULER_BG = '#22313a';
const RULER_TEXT = 'rgba(235, 245, 250, 0.62)';
const RULER_TICK = 'rgba(255, 255, 255, 0.22)';
const MAP_TRACK = 'rgba(255, 255, 255, 0.12)';
const MAP_VIEW = 'rgba(76, 194, 255, 0.85)';
const KEY_WHITE = '#dde5ea';
const KEY_BLACK = '#1b262b';
const KEY_LINE = 'rgba(20, 30, 36, 0.35)';
const KEY_TEXT = '#28343a';
const KEY_TEXT_LIGHT = 'rgba(238, 247, 252, 0.85)';
const PLAYHEAD = '#e94560';
const ACCENT = '#4cc2ff';
const VEL_BG = '#1a2429';
const VEL_GRID = 'rgba(255, 255, 255, 0.055)';
const VEL_LINE = 'rgba(226, 238, 244, 0.85)';
const VEL_HANDLE = '#e2eef4';
const VEL_LINE_SELECTED = '#4cc2ff';
const VEL_HANDLE_SELECTED = '#9adcff';
const VEL_LABEL = 'rgba(235, 245, 250, 0.5)';

/** Camera of the keyboard grid: tick across, MIDI key down. */
interface PianoCamera {
	leftTick: number;
	topKey: number;
	pxPerTick: number;
	pxPerKey: number;
	/** Lowest and highest key of the drawn keyboard axis; outside it the stage is plain background. */
	axisLow: number;
	axisHigh: number;
}

/** Canvas extent in CSS pixels. */
interface SurfaceSize {
	width: number;
	height: number;
}

/** Notes bucketed by tick, plus the sorted ticks that hold any, for visible-range walks. */
interface NoteIndex {
	byTick: Map<number, readonly Note[]>;
	ticks: readonly number[];
}

/** Everything the painter and hit tests read; the view is the only writer. */
interface SurfaceState {
	song: Song;
	selection: ReadonlySet<number>;
	activeLayer: number;
	activeInstrument: number;
	playhead: number;
	playing: boolean;
	tool: PianoWindowTool;
	scope: PianoWindowScope;
	range: PianoWindowRange | null;
	onlyCurrent: boolean;
}

/** Chrome elements the controller writes to after construction. */
interface ViewElements {
	root: HTMLDivElement;
	title: HTMLElement;
	scopeButtons: readonly HTMLButtonElement[];
	segmentSlot: HTMLElement;
	trackSlot: HTMLElement;
	instrumentSlot: HTMLElement;
	filter: HTMLButtonElement;
	stage: HTMLDivElement;
	vel: HTMLDivElement;
	canvas: HTMLCanvasElement;
	velCanvas: HTMLCanvasElement;
	gridLabel: HTMLElement;
	toolButtons: readonly HTMLButtonElement[];
}

/** A custom header dropdown, matching the legacy `.cdd-*` chrome. */
interface ChoicePicker {
	setOptions(options: readonly PianoWindowChoice[]): void;
	setValue(value: number): void;
	setVisible(visible: boolean): void;
	dispose(): void;
}

/** One pointer gesture in progress. */
type GestureMode = 'idle' | 'pan' | 'move' | 'draw' | 'erase' | 'select' | 'seek' | 'preview';

/** Open pickers close each other; a set so a disposed view cannot leave a stray list behind. */
const pickerClosers = new Set<() => void>();

export function createPianoWindow(host: HTMLElement, options: PianoWindowOptions): PianoWindowHandle {
	const state: SurfaceState = {
		song: options.song,
		selection: options.selection,
		activeLayer: options.activeLayer,
		activeInstrument: options.activeInstrument,
		playhead: options.playhead,
		playing: options.playing,
		tool: options.tool,
		scope: options.scope,
		range: options.range,
		onlyCurrent: options.onlyCurrent,
	};
	let camera: PianoCamera = {
		leftTick: 0,
		topKey: KEY_MAX,
		pxPerTick: 14,
		pxPerKey: DEFAULT_ROW_HEIGHT,
		axisLow: KEY_MIN,
		axisHigh: KEY_MAX,
	};
	let size: SurfaceSize = { width: 0, height: 0 };
	let velocitySize: SurfaceSize = { width: 0, height: 0 };
	let index = buildIndex(state.song);
	let needsFit = true;
	let disposed = false;
	let frameHandle = 0;
	let dpr = 1;
	let gridIndex = 0;

	let tracks: readonly PianoWindowChoice[] = options.tracks;
	let instruments: readonly PianoWindowChoice[] = options.instruments;
	let segmentChoices: readonly PianoWindowChoice[] = options.segments;
	let activeSegmentId = options.activeSegmentId;
	let canSegment = options.canSegment;

	let activeWindowGesture: AbortController | null = null;
	let gesturePointer: number | null = null;
	let mode: GestureMode = 'idle';
	let startX = 0;
	let startY = 0;
	let dragged = false;
	let additive = false;
	let seekTick = -1;
	let movingIds: number[] = [];
	let moveActive = false;
	let dragDeltaTick = 0;
	let dragDeltaKey = 0;
	let marquee: { x: number; y: number; width: number; height: number } | null = null;
	let pending: PianoPlacement[] = [];
	let pendingKeys = new Set<string>();
	let erased: number[] = [];
	let erasedKeys = new Set<number>();

	let velocityDirty = true;
	let velPointer: number | null = null;
	let velValue = 100;
	let velTargets: number[] = [];
	const velocityOverride = new Map<number, number>();

	const elements = createElements(host, options.labels);
	const { root, stage, canvas, velCanvas } = elements;
	const context = canvas.getContext('2d');
	const velocityContext = velCanvas.getContext('2d');
	if (!context) throw new Error('piano view requires a 2d canvas context');
	if (!velocityContext) throw new Error('piano view requires a 2d velocity context');
	const ctx: CanvasRenderingContext2D = context;
	const velCtx: CanvasRenderingContext2D = velocityContext;

	const segmentPicker = createChoicePicker(elements.segmentSlot, options.labels.segment, (id) => {
		if (id !== activeSegmentId) options.onSegmentChange(id);
	});
	const trackPicker = createChoicePicker(elements.trackSlot, options.labels.track, (layer) => {
		options.onLayerChange(layer);
	});
	const instrumentPicker = createChoicePicker(elements.instrumentSlot, options.labels.instrument, (instrument) => {
		options.onInstrumentChange(instrument);
	});

	applyChoices(tracks, instruments, segmentChoices, activeSegmentId, canSegment);
	syncScope();
	syncFilter();
	syncToolButtons();
	syncGridLabel();
	trackPicker.setValue(state.activeLayer);
	instrumentPicker.setValue(state.activeInstrument);
	segmentPicker.setValue(activeSegmentId ?? -1);

	const observer = new ResizeObserver(() => resizeCanvases());
	observer.observe(stage);
	observer.observe(elements.vel);
	resizeCanvases();
	fit();
	requestAnimationFrame(() => invalidate());

	root.addEventListener('pointerdown', () => focusView(), true);
	canvas.addEventListener('pointerdown', onPointerDown);
	canvas.addEventListener('pointermove', onPointerMove);
	canvas.addEventListener('pointerup', (event) => finishPointer(event, true));
	canvas.addEventListener('pointercancel', (event) => finishPointer(event, false));
	canvas.addEventListener('contextmenu', (event) => event.preventDefault());
	canvas.addEventListener('wheel', onWheel, { passive: false });
	velCanvas.addEventListener('pointerdown', onVelPointerDown);
	velCanvas.addEventListener('pointermove', onVelPointerMove);
	velCanvas.addEventListener('pointerup', onVelPointerUp);
	velCanvas.addEventListener('pointercancel', (event) => finishVelocity(event, false));
	root.addEventListener('keydown', onKeyDown);
	root.addEventListener('click', onRootClick);

	return {
		setSong(next) {
			if (next === state.song) return;
			state.song = next;
			index = buildIndex(next);
			velocityOverride.clear();
			velocityDirty = true;
			camera = clampCamera(camera, size, state.song);
			invalidate();
		},
		setSelection(ids) {
			state.selection = ids;
			velocityDirty = true;
			invalidate();
		},
		setActiveLayer(layer) {
			state.activeLayer = layer;
			trackPicker.setValue(layer);
		},
		setActiveInstrument(instrument) {
			state.activeInstrument = instrument;
			instrumentPicker.setValue(instrument);
			velocityDirty = true;
			invalidate();
		},
		setPlayhead(tick) {
			if (tick === state.playhead) return;
			state.playhead = tick;
			invalidate();
		},
		setPlaying(playing) {
			if (playing === state.playing) return;
			state.playing = playing;
			invalidate();
		},
		setTool(next) {
			state.tool = next;
			syncToolButtons();
		},
		setScope(scope, range) {
			state.scope = scope;
			state.range = range;
			syncScope();
			velocityDirty = true;
			fit();
		},
		setOnlyCurrent(onlyCurrent) {
			if (onlyCurrent === state.onlyCurrent) return;
			state.onlyCurrent = onlyCurrent;
			syncFilter();
			velocityDirty = true;
			invalidate();
		},
		setChoices(nextTracks, nextInstruments, nextSegments, nextActiveSegmentId, nextCanSegment) {
			applyChoices(nextTracks, nextInstruments, nextSegments, nextActiveSegmentId, nextCanSegment);
		},
		fit,
		dispose,
	};

	/** Builds the legacy view chrome and appends it under the host. */
	function createElements(parent: HTMLElement, labels: PianoWindowLabels): ViewElements {
		const rootElement = document.createElement('div');
		rootElement.className = 'prv';
		rootElement.dataset.role = 'piano-view';
		rootElement.tabIndex = 0;
		rootElement.innerHTML =
			'<div class="prv-bar" data-role="bar">' +
				'<button type="button" class="prv-btn" data-act="back" tabindex="-1">' +
					'<i class="fa-solid fa-arrow-left"></i></button>' +
				'<span class="prv-name"><i class="fa-solid fa-piano-keyboard"></i>' +
					'<span data-role="title"></span></span>' +
				'<div class="prv-scope" role="tablist">' +
					'<button type="button" data-scope="song" class="active" role="tab"></button>' +
					'<button type="button" data-scope="segment" role="tab"></button>' +
				'</div>' +
				'<span data-role="segment-slot"></span>' +
				'<span data-role="track-slot"></span>' +
				'<span data-role="instrument-slot"></span>' +
				'<button type="button" class="prv-btn prv-filter active" data-act="only-current"' +
					' tabindex="-1" aria-pressed="true">' +
					'<i class="fa-solid fa-filter"></i></button>' +
				'<span class="prv-spacer"></span>' +
				'<button type="button" class="prv-btn prv-close" data-act="close" tabindex="-1">' +
					'<i class="fa-solid fa-xmark"></i></button>' +
			'</div>' +
			'<div class="prv-surface">' +
				'<div class="spw spw-embed" data-role="piano-window">' +
					'<div class="spw-body">' +
						'<div class="spw-toolbar">' +
							'<button class="spw-btn" type="button" data-act="tool-draw" data-tool="draw"' +
								' tabindex="-1"><i class="fa-solid fa-pencil"></i></button>' +
							'<button class="spw-btn" type="button" data-act="tool-erase" data-tool="erase"' +
								' tabindex="-1"><i class="fa-solid fa-eraser"></i></button>' +
							'<button class="spw-btn" type="button" data-act="tool-select" data-tool="select"' +
								' tabindex="-1"><i class="fa-solid fa-arrow-pointer"></i></button>' +
							'<span class="spw-sep"></span>' +
							'<button class="spw-btn spw-grid" type="button" data-act="grid" tabindex="-1">' +
								'<span data-role="grid-label"></span></button>' +
							'<span class="spw-sep"></span>' +
							'<button class="spw-btn" type="button" data-act="rowh-out" tabindex="-1">' +
								'<i class="fa-solid fa-minus"></i></button>' +
							'<button class="spw-btn" type="button" data-act="rowh-in" tabindex="-1">' +
								'<i class="fa-solid fa-plus"></i></button>' +
							'<span class="spw-spacer"></span>' +
						'</div>' +
						'<div class="spw-stage" data-role="stage">' +
							'<canvas data-role="canvas" tabindex="0"></canvas></div>' +
						'<div class="spw-vel" data-role="vel">' +
							'<canvas data-role="velcanvas"></canvas></div>' +
					'</div>' +
				'</div>' +
			'</div>';
		parent.appendChild(rootElement);
		const stageElement = requireElement<HTMLDivElement>(rootElement, '[data-role="stage"]');
		const velElement = requireElement<HTMLDivElement>(rootElement, '[data-role="vel"]');
		const view: ViewElements = {
			root: rootElement,
			title: requireElement<HTMLElement>(rootElement, '[data-role="title"]'),
			scopeButtons: [...rootElement.querySelectorAll<HTMLButtonElement>('[data-scope]')],
			segmentSlot: requireElement<HTMLElement>(rootElement, '[data-role="segment-slot"]'),
			trackSlot: requireElement<HTMLElement>(rootElement, '[data-role="track-slot"]'),
			instrumentSlot: requireElement<HTMLElement>(rootElement, '[data-role="instrument-slot"]'),
			filter: requireElement<HTMLButtonElement>(rootElement, '[data-act="only-current"]'),
			stage: stageElement,
			vel: velElement,
			canvas: requireElement<HTMLCanvasElement>(rootElement, '[data-role="canvas"]'),
			velCanvas: requireElement<HTMLCanvasElement>(rootElement, '[data-role="velcanvas"]'),
			gridLabel: requireElement<HTMLElement>(rootElement, '[data-role="grid-label"]'),
			toolButtons: [...rootElement.querySelectorAll<HTMLButtonElement>('[data-tool]')],
		};
		view.title.textContent = labels.title;
		const back = requireElement<HTMLButtonElement>(rootElement, '[data-act="back"]');
		const close = requireElement<HTMLButtonElement>(rootElement, '[data-act="close"]');
		const grid = requireElement<HTMLButtonElement>(rootElement, '[data-act="grid"]');
		const rowOut = requireElement<HTMLButtonElement>(rootElement, '[data-act="rowh-out"]');
		const rowIn = requireElement<HTMLButtonElement>(rootElement, '[data-act="rowh-in"]');
		labelButton(back, labels.back);
		labelButton(close, labels.close);
		labelButton(grid, labels.grid[0]);
		labelButton(rowOut, labels.rowShorter);
		labelButton(rowIn, labels.rowTaller);
		labelButton(view.filter, labels.onlyCurrent);
		const scopeLabels = [labels.songScope, labels.segmentScope];
		view.scopeButtons.forEach((button, index) => {
			button.textContent = scopeLabels[index] ?? '';
		});
		labelButton(requireElement<HTMLButtonElement>(rootElement, '[data-act="tool-draw"]'), labels.draw);
		labelButton(requireElement<HTMLButtonElement>(rootElement, '[data-act="tool-erase"]'), labels.erase);
		labelButton(requireElement<HTMLButtonElement>(rootElement, '[data-act="tool-select"]'), labels.select);
		return view;
	}

	function applyChoices(
		nextTracks: readonly PianoWindowChoice[],
		nextInstruments: readonly PianoWindowChoice[],
		nextSegments: readonly PianoWindowChoice[],
		nextActiveSegmentId: number | null,
		nextCanSegment: boolean,
	): void {
		tracks = nextTracks;
		instruments = nextInstruments;
		segmentChoices = nextSegments;
		activeSegmentId = nextActiveSegmentId;
		canSegment = nextCanSegment;
		trackPicker.setOptions(tracks);
		trackPicker.setValue(state.activeLayer);
		instrumentPicker.setOptions(instruments);
		instrumentPicker.setValue(state.activeInstrument);
		segmentPicker.setOptions(segmentChoices);
		segmentPicker.setValue(activeSegmentId ?? -1);
		syncScope();
	}

	/** Runs one titled press and does not let the shell's global shortcuts steal it. */
	function focusView(): void {
		try {
			root.focus({ preventScroll: true });
		} catch {
			// A detached view cannot take focus; the gesture itself still works.
		}
	}

	/** Highlights the toolbar button matching the active pointer tool. */
	function syncToolButtons(): void {
		for (const button of elements.toolButtons) button.classList.toggle('active', button.dataset.tool === state.tool);
	}

	/** Writes the active scope tab and the segment picker's visibility. */
	function syncScope(): void {
		for (const button of elements.scopeButtons) {
			const scope = button.dataset.scope === 'segment' ? 'segment' : 'song';
			button.classList.toggle('active', scope === state.scope);
			button.setAttribute('aria-selected', scope === state.scope ? 'true' : 'false');
			if (scope === 'segment') button.disabled = !canSegment;
		}
		segmentPicker.setVisible(state.scope === 'segment' && segmentChoices.length > 0);
	}

	/** Repaints the filter button from the only-current state. */
	function syncFilter(): void {
		elements.filter.classList.toggle('active', state.onlyCurrent);
		elements.filter.setAttribute('aria-pressed', state.onlyCurrent ? 'true' : 'false');
		const label = state.onlyCurrent ? options.labels.onlyCurrent : options.labels.allInstruments;
		elements.filter.title = label;
		elements.filter.setAttribute('aria-label', label);
	}

	/** Writes the grid snap label. */
	function syncGridLabel(): void {
		elements.gridLabel.textContent = options.labels.grid[gridIndex] ?? options.labels.grid[0];
	}

	/** Fits the scoped content into the stage. */
	function fit(): void {
		if (size.width <= 0 || size.height <= 0) {
			needsFit = true;
			return;
		}
		needsFit = false;
		camera = fitCamera(
			size,
			state.song,
			state.scope,
			state.range,
			state.onlyCurrent,
			state.activeInstrument,
		);
		invalidate();
	}

	/** Sizes both backbuffers to their hosts; the first real size triggers the initial fit. */
	function resizeCanvases(): void {
		if (disposed) return;
		const stageWidth = elements.stage.clientWidth;
		const stageHeight = elements.stage.clientHeight;
		if (stageWidth <= 0 || stageHeight <= 0) return;
		size = { width: stageWidth, height: stageHeight };
		velocitySize = {
			width: Math.max(1, elements.vel.clientWidth),
			height: Math.max(1, elements.vel.clientHeight),
		};
		dpr = Math.min(window.devicePixelRatio || 1, 2);
		sizeCanvas(canvas, size, dpr);
		sizeCanvas(velCanvas, velocitySize, dpr);
		if (needsFit) {
			camera = fitCamera(
				size,
				state.song,
				state.scope,
				state.range,
				state.onlyCurrent,
				state.activeInstrument,
			);
			needsFit = false;
		} else {
			camera = clampCamera(camera, size, state.song);
		}
		velocityDirty = true;
		invalidate();
	}

	/** Requests one frame; several signals changing in a tick still repaint once. */
	function invalidate(): void {
		if (disposed || frameHandle !== 0) return;
		frameHandle = requestAnimationFrame(paintFrame);
	}

	/** Draws the current snapshot and clears the pending frame flag. */
	function paintFrame(): void {
		frameHandle = 0;
		if (disposed || size.width <= 0 || size.height <= 0) return;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, size.width, size.height);
		ctx.fillStyle = BG;
		ctx.fillRect(0, 0, size.width, size.height);
		ctx.save();
		ctx.beginPath();
		ctx.rect(KEYBOARD_WIDTH, RULER_HEIGHT, size.width - KEYBOARD_WIDTH, gridHeight());
		ctx.clip();
		paintRows();
		paintScope();
		paintGrid();
		paintNotes();
		paintPending();
		paintMarquee();
		paintPlayhead();
		ctx.restore();
		paintKeyboard();
		paintRuler();
		paintVelocity();
	}

	/** Alternating key bands over the keyboard axis only; outside it the stage keeps its background. */
	function paintRows(): void {
		for (let key = camera.axisHigh; key >= camera.axisLow; key -= 1) {
			const y = keyToY(key);
			if (y > size.height || y + camera.pxPerKey < RULER_HEIGHT) continue;
			ctx.fillStyle = isBlackKey(key) ? ROW_BLACK : ROW_WHITE;
			ctx.fillRect(KEYBOARD_WIDTH, y, size.width - KEYBOARD_WIDTH, camera.pxPerKey);
			ctx.fillStyle = ROW_LINE;
			ctx.fillRect(KEYBOARD_WIDTH, y + camera.pxPerKey - 1, size.width - KEYBOARD_WIDTH, 1);
		}
	}

	/** Darkens everything outside the scoped segment while the 片段 tab is active. */
	function paintScope(): void {
		const range = state.range;
		if (state.scope !== 'segment' || !range) return;
		const start = Math.max(KEYBOARD_WIDTH, tickToX(range.startTick));
		const end = Math.max(KEYBOARD_WIDTH, tickToX(range.endTick));
		const top = RULER_HEIGHT;
		const height = gridHeight();
		ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
		if (start > KEYBOARD_WIDTH) ctx.fillRect(KEYBOARD_WIDTH, top, start - KEYBOARD_WIDTH, height);
		if (end < size.width) ctx.fillRect(end, top, size.width - end, height);
		ctx.strokeStyle = 'rgba(76, 194, 255, 0.55)';
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (const edge of [start, end]) {
			const x = Math.round(edge) + 0.5;
			if (x < KEYBOARD_WIDTH || x > size.width) continue;
			ctx.moveTo(x, top);
			ctx.lineTo(x, top + height);
		}
		ctx.stroke();
	}

	/** Three vertical weights, exactly the legacy widths: tick 1px, beat 2px, bar 3px. */
	function paintGrid(): void {
		const ticksPerBar = barTicks();
		const first = Math.max(0, Math.floor(camera.leftTick) - 1);
		const last = Math.ceil(camera.leftTick + gridWidth() / camera.pxPerTick) + 1;
		const line = (step: number, width: number, color: string, skip: number): void => {
			if (step * camera.pxPerTick < 2) return;
			ctx.strokeStyle = color;
			ctx.lineWidth = width;
			ctx.beginPath();
			for (let tick = Math.ceil(first / step) * step; tick <= last; tick += step) {
				if (skip > 0 && tick % skip === 0) continue;
				const x = Math.round(tickToX(tick)) + 0.5;
				if (x < KEYBOARD_WIDTH) continue;
				ctx.moveTo(x, RULER_HEIGHT);
				ctx.lineTo(x, size.height);
			}
			ctx.stroke();
		};
		line(1, 1, GRID_MINOR, TICKS_PER_BEAT);
		line(TICKS_PER_BEAT, 2, GRID_BEAT, ticksPerBar);
		line(ticksPerBar, 3, GRID_BAR, 0);
		ctx.lineWidth = 1;
	}

	/** The red playhead, two pixels wide like the legacy window. */
	function paintPlayhead(): void {
		const x = Math.round(tickToX(state.playhead)) + 0.5;
		if (x < KEYBOARD_WIDTH || x > size.width) return;
		ctx.fillStyle = PLAYHEAD;
		ctx.fillRect(x - 1, RULER_HEIGHT, 2, gridHeight());
	}

	/** Paints every visible note block; out-of-scope notes stay visible but dimmed. */
	function paintNotes(): void {
		const first = Math.max(0, Math.floor(camera.leftTick) - 1);
		const last = Math.ceil(camera.leftTick + gridWidth() / camera.pxPerTick) + 1;
		for (const tick of visibleTicks(index, first, last)) {
			const bucket = index.byTick.get(tick);
			if (!bucket) continue;
			for (const note of bucket) {
				if (erasedKeys.has(note.id)) continue;
				paintNote(note);
			}
		}
	}

	/** One textured note block, with the drag preview offset applied to selected notes. */
	function paintNote(note: Note): void {
		const moving = moveActive && state.selection.has(note.id);
		const tick = note.tick + (moving ? dragDeltaTick : 0);
		const key = note.key + (moving ? dragDeltaKey : 0);
		const x = tickToX(tick);
		const y = keyToY(key);
		if (x + Math.max(camera.pxPerTick, 4) < KEYBOARD_WIDTH || x > size.width) return;
		if (y + camera.pxPerKey < RULER_HEIGHT || y > size.height) return;
		const alpha = velocityAlpha(note.velocity) * (noteInScope(note) ? 1 : 0.24);
		paintBlock(
			x,
			y,
			Math.max(camera.pxPerTick, 4),
			camera.pxPerKey,
			note.instrument,
			note.key,
			state.selection.has(note.id),
			alpha,
		);
	}

	/** A note block: the legacy flat rounded square, its top highlight, edge and pitch label. */
	function paintBlock(
		x: number,
		y: number,
		width: number,
		height: number,
		instrument: number,
		key: number,
		isSelected: boolean,
		alpha: number,
	): void {
		const bx = x + 1;
		const by = y + 1;
		const bw = Math.max(3, width - 2);
		const bh = Math.max(4, height - 2);
		const radius = Math.min(3, bh / 3);
		ctx.save();
		ctx.globalAlpha = alpha;
		roundRect(bx, by, bw, bh, radius);
		ctx.fillStyle = instrumentColor(instrument);
		ctx.fill();
		ctx.strokeStyle = isSelected ? ACCENT : 'rgba(0, 0, 0, 0.55)';
		ctx.lineWidth = isSelected ? 2 : 1;
		ctx.stroke();
		// The one-pixel top highlight keeps a flat fill reading as a block.
		ctx.globalAlpha = alpha * 0.22;
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(bx + 1, by + 1, Math.max(0, bw - 2), 1);
		ctx.globalAlpha = alpha;
		if (bw >= 22 && bh >= 12) {
			const illegal = key < MINECRAFT_PITCH_MIN || key > MINECRAFT_PITCH_MAX;
			ctx.fillStyle = illegal ? '#ff8b8b' : 'rgba(255, 255, 255, 0.92)';
			ctx.font = 'bold 8px "Segoe UI", system-ui, sans-serif';
			ctx.textAlign = 'left';
			ctx.textBaseline = 'middle';
			ctx.fillText(pitchClassLabel(key, { octave: true }), bx + 3, by + bh / 2);
		}
		ctx.restore();
	}

	/** Rounded-rect path helper, the legacy `roundRectPath`. */
	function roundRect(x: number, y: number, w: number, h: number, r: number): void {
		const rr = Math.max(0, Math.min(r, w / 2, h / 2));
		ctx.beginPath();
		ctx.moveTo(x + rr, y);
		ctx.lineTo(x + w - rr, y);
		ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
		ctx.lineTo(x + w, y + h - rr);
		ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
		ctx.lineTo(x + rr, y + h);
		ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
		ctx.lineTo(x, y + rr);
		ctx.quadraticCurveTo(x, y, x + rr, y);
		ctx.closePath();
	}

	/** Ghost blocks for the cells the current draw gesture will commit on release. */
	function paintPending(): void {
		for (const placement of pending) {
			const x = tickToX(placement.tick);
			const y = keyToY(placement.key);
			const width = Math.max(camera.pxPerTick, 4);
			ctx.save();
			ctx.globalAlpha = 0.5;
			ctx.fillStyle = instrumentColor(state.activeInstrument);
			ctx.fillRect(x + 1, y + 1, Math.max(1, width - 2), Math.max(1, camera.pxPerKey - 2));
			ctx.globalAlpha = 1;
			ctx.strokeStyle = ACCENT;
			ctx.lineWidth = 1;
			ctx.setLineDash([3, 2]);
			ctx.strokeRect(x + 1.5, y + 1.5, Math.max(1, width - 3), Math.max(1, camera.pxPerKey - 3));
			ctx.restore();
		}
	}

	/** The additive selection rectangle. */
	function paintMarquee(): void {
		if (!marquee) return;
		ctx.save();
		ctx.fillStyle = 'rgba(76, 194, 255, 0.16)';
		ctx.strokeStyle = ACCENT;
		ctx.lineWidth = 1;
		ctx.setLineDash([4, 3]);
		ctx.fillRect(marquee.x, marquee.y, marquee.width, marquee.height);
		ctx.strokeRect(marquee.x + 0.5, marquee.y + 0.5, marquee.width, marquee.height);
		ctx.restore();
	}

	/** Draws the piano keyboard on the left as real white key faces with black keys on top. */
	function paintKeyboard(): void {
		const top = RULER_HEIGHT;
		const height = gridHeight();
		const whiteHeight = whiteKeyHeight();
		ctx.save();
		ctx.beginPath();
		ctx.rect(0, top, KEYBOARD_WIDTH, height);
		ctx.clip();

		const low = camera.axisLow;
		const high = camera.axisHigh;
		const blockTop = Math.max(top, keyToY(high));
		const blockBottom = Math.min(size.height, keyToY(low) + camera.pxPerKey);
		ctx.fillStyle = KEY_WHITE;
		if (blockBottom > blockTop) ctx.fillRect(0, blockTop, KEYBOARD_WIDTH, blockBottom - blockTop);

		const anchor = octaveBottomY(KEY_MAX - pitchClass(KEY_MAX));
		const firstLine = Math.ceil((top - anchor) / whiteHeight) - 1;
		const lastLine = Math.floor((size.height - anchor) / whiteHeight) + 1;
		ctx.fillStyle = KEY_LINE;
		for (let line = firstLine; line <= lastLine; line += 1) {
			const y = Math.round(anchor + line * whiteHeight);
			if (y <= blockTop || y > blockBottom) continue;
			ctx.fillRect(0, y - 1, KEYBOARD_WIDTH, 1);
		}

		ctx.textAlign = 'right';
		ctx.textBaseline = 'middle';
		for (let key = low; key <= high; key += 1) {
			if (isBlackKey(key)) continue;
			const face = keyFaceRect(key);
			if (face.y > size.height || face.y + face.h < top) continue;
			ctx.font = `${isCKey(key) ? 'bold ' : ''}9px "Segoe UI", system-ui, sans-serif`;
			ctx.fillStyle = KEY_TEXT;
			ctx.fillText(pitchClassLabel(key, { octave: true }), KEYBOARD_WIDTH - 5, Math.round(face.y + face.h / 2) + 0.5);
		}

		const blackWidth = Math.round(KEYBOARD_WIDTH * 0.62);
		for (let key = low; key <= high; key += 1) {
			if (!isBlackKey(key)) continue;
			const face = keyBlackRect(key);
			if (face.y > size.height || face.y + face.h < top) continue;
			ctx.fillStyle = KEY_BLACK;
			ctx.fillRect(0, face.y, blackWidth, face.h);
			ctx.fillStyle = KEY_LINE;
			ctx.fillRect(blackWidth - 1, face.y, 1, face.h);
			ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
			ctx.fillRect(0, face.y, Math.max(0, blackWidth - 1), 1);
			if (face.h >= 11) {
				ctx.font = '9px "Segoe UI", system-ui, sans-serif';
				ctx.fillStyle = KEY_TEXT_LIGHT;
				ctx.fillText(
					pitchClassLabel(key, { octave: true }),
					blackWidth - 4,
					Math.round(face.y + face.h / 2) + 0.5,
				);
			}
		}

		ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
		ctx.fillRect(KEYBOARD_WIDTH - 1, top, 1, height);
		ctx.restore();
	}

	/** Measure ruler with bar numbers, the view map and the playhead marker. */
	function paintRuler(): void {
		const ticksPerBar = barTicks();
		ctx.fillStyle = RULER_BG;
		ctx.fillRect(0, 0, size.width, RULER_HEIGHT);
		const mapHeight = 4;
		const mapY = RULER_HEIGHT - mapHeight - 4;
		const first = Math.max(0, Math.floor(camera.leftTick) - 1);
		const last = Math.ceil(camera.leftTick + gridWidth() / camera.pxPerTick) + 1;

		ctx.strokeStyle = RULER_TICK;
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (let tick = Math.ceil(first / ticksPerBar) * ticksPerBar; tick <= last; tick += ticksPerBar) {
			const x = Math.round(tickToX(tick)) + 0.5;
			if (x < KEYBOARD_WIDTH) continue;
			ctx.moveTo(x, 0);
			ctx.lineTo(x, mapY);
		}
		ctx.stroke();

		ctx.font = '10px "Segoe UI", system-ui, sans-serif';
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		ctx.fillStyle = RULER_TEXT;
		const step = rulerBarStep(ticksPerBar);
		const lastBar = Math.floor(last / ticksPerBar);
		for (let bar = Math.ceil(first / ticksPerBar / step) * step; bar <= lastBar; bar += step) {
			const x = Math.round(tickToX(bar * ticksPerBar)) + 0.5;
			if (x < KEYBOARD_WIDTH) continue;
			ctx.fillText(String(bar + 1), x + 3, 10);
		}

		const mapStart = state.scope === 'segment' && state.range ? state.range.startTick : 0;
		const mapEnd = Math.max(
			mapStart + 1,
			state.scope === 'segment' && state.range ? state.range.endTick : contentLength(state.song),
		);
		const mapWidth = Math.max(1, size.width - KEYBOARD_WIDTH);
		ctx.fillStyle = MAP_TRACK;
		ctx.fillRect(KEYBOARD_WIDTH, mapY, mapWidth, mapHeight);
		const visibleStart = xToTick(KEYBOARD_WIDTH);
		const visibleEnd = xToTick(size.width);
		const from = clamp((visibleStart - mapStart) / (mapEnd - mapStart), 0, 1);
		const to = clamp((visibleEnd - mapStart) / (mapEnd - mapStart), 0, 1);
		ctx.fillStyle = MAP_VIEW;
		ctx.fillRect(KEYBOARD_WIDTH + from * mapWidth, mapY, Math.max(2, (to - from) * mapWidth), mapHeight);
		ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
		ctx.fillRect(KEYBOARD_WIDTH, mapY, 1, mapHeight);
		ctx.fillRect(KEYBOARD_WIDTH + mapWidth - 1, mapY, 1, mapHeight);

		ctx.fillStyle = RULER_BG;
		ctx.fillRect(0, 0, KEYBOARD_WIDTH, RULER_HEIGHT);
		ctx.fillStyle = RULER_TEXT;
		ctx.font = '9px "Segoe UI", system-ui, sans-serif';
		ctx.textAlign = 'center';
		ctx.fillText(options.labels.measure, KEYBOARD_WIDTH / 2, 10);

		const playheadX = Math.round(tickToX(state.playhead)) + 0.5;
		if (playheadX >= KEYBOARD_WIDTH && playheadX <= size.width) {
			ctx.fillStyle = PLAYHEAD;
			ctx.beginPath();
			ctx.moveTo(playheadX - 4, 0);
			ctx.lineTo(playheadX + 4, 0);
			ctx.lineTo(playheadX, 7);
			ctx.closePath();
			ctx.fill();
		}
		ctx.textAlign = 'left';
	}

	/** Widest bar number decides how many bars a label may skip. */
	function rulerBarStep(ticksPerBar: number): number {
		const barWidth = ticksPerBar * camera.pxPerTick;
		if (barWidth >= 40) return 1;
		if (barWidth >= 20) return 2;
		if (barWidth >= 10) return 4;
		return 8;
	}

	/** Velocity lane: the legacy fine stem with a square handle per note. */
	function paintVelocity(): void {
		if (!velocityDirty) return;
		velocityDirty = false;
		if (velocitySize.width <= 0 || velocitySize.height <= 0) return;
		velCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
		velCtx.clearRect(0, 0, velocitySize.width, velocitySize.height);
		velCtx.fillStyle = VEL_BG;
		velCtx.fillRect(0, 0, velocitySize.width, velocitySize.height);

		velCtx.fillStyle = VEL_LABEL;
		velCtx.font = '9px "Segoe UI", system-ui, sans-serif';
		velCtx.textAlign = 'left';
		velCtx.textBaseline = 'middle';
		velCtx.fillText(options.labels.velocity, 6, 12);

		const top = 18;
		const bottom = Math.max(top + 4, velocitySize.height - 6);
		velCtx.strokeStyle = VEL_GRID;
		velCtx.beginPath();
		velCtx.moveTo(KEYBOARD_WIDTH, bottom - (bottom - top) * 0.5 + 0.5);
		velCtx.lineTo(velocitySize.width, bottom - (bottom - top) * 0.5 + 0.5);
		velCtx.stroke();

		for (const note of state.song.notes) {
			if (!noteInScope(note)) continue;
			const x = Math.round(tickToX(note.tick)) + 0.5;
			if (x < KEYBOARD_WIDTH || x > velocitySize.width) continue;
			const velocity = velocityOverride.get(note.id) ?? note.velocity;
			const y = bottom - (bottom - top) * clamp(velocity, 0, 200) / 200;
			const selected = state.selection.has(note.id);
			velCtx.strokeStyle = selected ? VEL_LINE_SELECTED : VEL_LINE;
			velCtx.lineWidth = 1;
			velCtx.beginPath();
			velCtx.moveTo(x, bottom);
			velCtx.lineTo(x, y);
			velCtx.stroke();
			velCtx.fillStyle = selected ? VEL_HANDLE_SELECTED : VEL_HANDLE;
			velCtx.fillRect(x - 2.5, y - 3, 5, 6);
		}

		velCtx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
		velCtx.beginPath();
		velCtx.moveTo(KEYBOARD_WIDTH + 0.5, 0);
		velCtx.lineTo(KEYBOARD_WIDTH + 0.5, velocitySize.height);
		velCtx.stroke();
	}

	/** One pointer press: decide the gesture once, then only report on move and release. */
	function onPointerDown(event: PointerEvent): void {
		if (gesturePointer !== null) return;
		if (event.button === 1) {
			event.preventDefault();
			startPan(event);
			return;
		}
		if (event.button !== 0) return;
		event.preventDefault();
		const point = pointOf(event);
		focusView();
		gesturePointer = event.pointerId;
		canvas.setPointerCapture(event.pointerId);
		startX = point.x;
		startY = point.y;
		additive = event.shiftKey;
		if (point.y < RULER_HEIGHT) {
			mode = 'seek';
			seekTick = tickAt(point.x);
			options.onSeek(seekTick);
			return;
		}
		if (point.x < KEYBOARD_WIDTH) {
			mode = 'preview';
			const key = keyAtKeyboard(point.x, point.y);
			if (key >= KEY_MIN && key <= KEY_MAX) options.onPreview(state.activeInstrument, key);
			return;
		}
		const cell = cellAt(point.x, point.y);
		if (!cell) {
			mode = 'idle';
			return;
		}
		const hit = hitNoteAtCell(cell.tick, cell.key);
		if (state.tool === 'erase') {
			mode = 'erase';
			if (hit) rememberErased(hit);
			return;
		}
		if (hit) {
			options.onPreview(hit.instrument, hit.key);
			movingIds = state.selection.has(hit.id) ? [...state.selection] : [hit.id];
			if (!state.selection.has(hit.id)) options.onSelect([hit.id], additive);
			mode = 'move';
			return;
		}
		if (state.tool === 'select') {
			mode = 'select';
			return;
		}
		mode = 'draw';
		rememberPlacement(cell);
	}

	/** Middle-button pan. */
	function startPan(event: PointerEvent): void {
		const point = pointOf(event);
		focusView();
		gesturePointer = event.pointerId;
		canvas.setPointerCapture(event.pointerId);
		startX = point.x;
		startY = point.y;
		mode = 'pan';
	}

	/** One pointer move; distances are measured from the press, so a drag is one final delta. */
	function onPointerMove(event: PointerEvent): void {
		if (gesturePointer !== event.pointerId) return;
		const point = pointOf(event);
		if (mode === 'pan') {
			const stepX = point.x - startX;
			const stepY = point.y - startY;
			startX = point.x;
			startY = point.y;
			camera = clampCamera(
				{
					...camera,
					leftTick: camera.leftTick - stepX / camera.pxPerTick,
					topKey: camera.topKey + stepY / camera.pxPerKey,
				},
				size,
				state.song,
			);
			invalidate();
			return;
		}
		if (mode === 'seek') {
			const tick = tickAt(point.x);
			if (tick === seekTick) return;
			seekTick = tick;
			options.onSeek(tick);
			return;
		}
		if (mode === 'draw') {
			const cell = cellAt(point.x, point.y);
			if (cell) rememberPlacement(cell);
			return;
		}
		if (mode === 'erase') {
			const cell = cellAt(point.x, point.y);
			const hit = cell ? hitNoteAtCell(cell.tick, cell.key) : null;
			if (hit) rememberErased(hit);
			return;
		}
		if (!dragged) {
			if (Math.abs(point.x - startX) < 3 && Math.abs(point.y - startY) < 3) return;
			dragged = true;
		}
		if (mode === 'move') {
			moveActive = true;
			dragDeltaTick = Math.round((point.x - startX) / camera.pxPerTick);
			dragDeltaKey = -Math.round((point.y - startY) / camera.pxPerKey);
			invalidate();
			return;
		}
		if (mode === 'select') {
			marquee = rectBetween(startX, startY, point.x, point.y);
			invalidate();
		}
	}

	/** Ends a pointer sequence, committing only when the caller did not cancel it. */
	function finishPointer(event: PointerEvent, commit: boolean): void {
		if (gesturePointer !== event.pointerId) return;
		if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
		gesturePointer = null;
		if (commit) commitGesture();
		resetGesture();
		invalidate();
	}

	/** Turns the finished gesture into intents; one gesture is one caller-side undo step. */
	function commitGesture(): void {
		if (mode === 'draw' && pending.length > 0) options.onPlaceNotes(pending);
		else if (mode === 'erase' && erased.length > 0) options.onDeleteNotes(erased);
		else if (mode === 'move' && (dragDeltaTick !== 0 || dragDeltaKey !== 0)) {
			options.onMoveNotes(movingIds, dragDeltaTick, dragDeltaKey);
		} else if (mode === 'select' && dragged && marquee) {
			options.onSelect(idsInRect(marquee), additive);
		} else if (mode === 'select' && !dragged && !additive) {
			options.onSelect([], false);
		}
	}

	/** Drops every transient field a gesture may have written. */
	function resetGesture(): void {
		mode = 'idle';
		dragged = false;
		moveActive = false;
		dragDeltaTick = 0;
		dragDeltaKey = 0;
		marquee = null;
		movingIds = [];
		pending = [];
		pendingKeys = new Set<string>();
		erased = [];
		erasedKeys = new Set<number>();
	}

	/** Adds one empty cell to the draw preview, skipping a repeated cell and an occupied slot. */
	function rememberPlacement(cell: PianoPlacement): void {
		if (noteAtSlot(cell.tick, cell.key, state.activeLayer)) return;
		const key = `${cell.tick}:${cell.key}`;
		if (pendingKeys.has(key)) return;
		pendingKeys.add(key);
		pending.push(cell);
		invalidate();
	}

	/** Adds one note id to the erase preview. */
	function rememberErased(note: Note): void {
		if (erasedKeys.has(note.id)) return;
		erasedKeys.add(note.id);
		erased.push(note.id);
		invalidate();
	}

	/** Velocity press: pick the nearest in-scope note and preview its velocity while dragging. */
	function onVelPointerDown(event: PointerEvent): void {
		if (velPointer !== null || event.button !== 0) return;
		const point = pointOfElement(event, velCanvas);
		const targets = velocityTargetsAt(point.x);
		if (targets.length === 0) return;
		event.preventDefault();
		velPointer = event.pointerId;
		velCanvas.setPointerCapture(event.pointerId);
		velTargets = targets.map((note) => note.id);
		applyVelocityPoint(point.y);
	}

	function onVelPointerMove(event: PointerEvent): void {
		if (velPointer !== event.pointerId) return;
		const point = pointOfElement(event, velCanvas);
		applyVelocityPoint(point.y);
	}

	function onVelPointerUp(event: PointerEvent): void {
		if (velPointer !== event.pointerId) return;
		finishVelocity(event, true);
	}

	/** Ends a velocity gesture, reporting one edit for the whole drag. */
	function finishVelocity(event: PointerEvent, commit: boolean): void {
		if (velPointer !== event.pointerId) return;
		if (velCanvas.hasPointerCapture(event.pointerId)) velCanvas.releasePointerCapture(event.pointerId);
		velPointer = null;
		if (commit && velTargets.length > 0) {
			for (const id of velTargets) velocityOverride.set(id, velValue);
			options.onSetVelocity([...velTargets], velValue);
		}
		velTargets = [];
		velocityDirty = true;
		invalidate();
	}

	/** Converts the lane Y into a velocity and previews it on the target notes. */
	function applyVelocityPoint(y: number): void {
		const top = 18;
		const bottom = Math.max(top + 4, velocitySize.height - 6);
		velValue = Math.round(clamp((bottom - y) / (bottom - top) * 100, 0, 100));
		for (const id of velTargets) velocityOverride.set(id, velValue);
		velocityDirty = true;
		invalidate();
	}

	/** Notes at the tick nearest to a lane X, within the legacy tolerance. */
	function velocityTargetsAt(x: number): Note[] {
		const tolerance = Math.max(6, camera.pxPerTick * 2);
		let bestTick = -1;
		let bestDistance = Infinity;
		for (const note of state.song.notes) {
			if (!noteInScope(note)) continue;
			const distance = Math.abs(tickToX(note.tick) - x);
			if (distance < bestDistance) {
				bestDistance = distance;
				bestTick = note.tick;
			}
		}
		if (bestTick < 0 || bestDistance > tolerance) return [];
		return state.song.notes.filter((note) => note.tick === bestTick && noteInScope(note));
	}

	/** Wheel: ctrl zooms rows at the pointer, shift zooms ticks, plain scroll pages the axes. */
	function onWheel(event: WheelEvent): void {
		event.preventDefault();
		const point = pointOf(event);
		const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
		if (event.ctrlKey || event.metaKey) {
			setRowHeightAt(camera.pxPerKey * Math.exp(-event.deltaY * unit * WHEEL_ZOOM_RATE), point.y);
			return;
		}
		if (event.shiftKey) {
			// Shift-pan: a plain wheel already zooms the tick axis, so the modifier moves the view.
			camera = clampCamera(
				{
					...camera,
					leftTick: camera.leftTick + ((event.deltaX + event.deltaY) * unit) / camera.pxPerTick,
				},
				size,
				state.song,
			);
			invalidate();
			return;
		}
		// Plain wheel = horizontal zoom on the tick axis, anchored under the pointer.
		zoomTicksAt(Math.exp(-event.deltaY * unit * WHEEL_ZOOM_RATE), point.x);
		if (event.deltaX) {
			camera = clampCamera(
				{ ...camera, leftTick: camera.leftTick + (event.deltaX * unit) / camera.pxPerTick },
				size,
				state.song,
			);
			invalidate();
		}
	}

	/** Row-height zoom around a screen Y, keeping the pitch under the pointer fixed. */
	function setRowHeightAt(next: number, anchorY: number): void {
		const pxPerKey = clamp(next, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT);
		if (Math.abs(pxPerKey - camera.pxPerKey) < 0.0001) return;
		const key = yToKey(anchorY);
		camera = clampCamera(
			{ ...camera, pxPerKey, topKey: key + (anchorY - RULER_HEIGHT) / pxPerKey },
			size,
			state.song,
		);
		velocityDirty = true;
		invalidate();
	}

	/** Tick-density zoom around a screen X. */
	function zoomTicksAt(factor: number, anchorX: number): void {
		const pxPerTick = clamp(camera.pxPerTick * factor, MIN_TICK_WIDTH, MAX_TICK_WIDTH);
		if (Math.abs(pxPerTick - camera.pxPerTick) < 0.0001) return;
		const tick = xToTick(anchorX);
		camera = clampCamera(
			{ ...camera, pxPerTick, leftTick: tick - (anchorX - KEYBOARD_WIDTH) / pxPerTick },
			size,
			state.song,
		);
		velocityDirty = true;
		invalidate();
	}

	/** Keyboard editing while the view has focus; consumed keys never reach the global map. */
	function onKeyDown(event: KeyboardEvent): void {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === 'Home') {
			fit();
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		const ids = [...state.selection];
		if (event.key === 'Delete' || event.key === 'Backspace') {
			if (ids.length === 0) return;
			options.onDeleteNotes(ids);
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		const tickStep = event.shiftKey ? TICKS_PER_BEAT * 4 : 1;
		const keyStep = event.shiftKey ? 12 : 1;
		if (event.key === 'ArrowLeft') moveSelection(-tickStep, 0, event);
		else if (event.key === 'ArrowRight') moveSelection(tickStep, 0, event);
		else if (event.key === 'ArrowUp') moveSelection(0, keyStep, event);
		else if (event.key === 'ArrowDown') moveSelection(0, -keyStep, event);
	}

	/** Reports one keyboard nudge as a move, consumed only when there is a selection. */
	function moveSelection(deltaTick: number, deltaKey: number, event: KeyboardEvent): void {
		const ids = [...state.selection];
		if (ids.length === 0) return;
		options.onMoveNotes(ids, deltaTick, deltaKey);
		event.preventDefault();
		event.stopPropagation();
	}

	/** Chrome press: scope tabs, tools, grid snap, row height, filter, back and close. */
	function onRootClick(event: MouseEvent): void {
		const target = event.target instanceof Element ? event.target : null;
		if (!target) return;
		const scopeButton = target.closest<HTMLButtonElement>('[data-scope]');
		if (scopeButton) {
			chooseScope(scopeButton.dataset.scope === 'segment' ? 'segment' : 'song');
			return;
		}
		const button = target.closest<HTMLButtonElement>('button');
		if (!button) return;
		const action = button.dataset.act;
		if (action === 'back' || action === 'close') options.onClose();
		else if (action === 'only-current') {
			state.onlyCurrent = !state.onlyCurrent;
			syncFilter();
			velocityDirty = true;
			invalidate();
		} else if (action === 'grid') {
			gridIndex = (gridIndex + 1) % GRID_STEPS.length;
			syncGridLabel();
		} else if (action === 'rowh-out') setRowHeightAt(camera.pxPerKey - 2, RULER_HEIGHT + gridHeight() / 2);
		else if (action === 'rowh-in') setRowHeightAt(camera.pxPerKey + 2, RULER_HEIGHT + gridHeight() / 2);
		else if (action === 'tool-draw') chooseTool('draw');
		else if (action === 'tool-erase') chooseTool('erase');
		else if (action === 'tool-select') chooseTool('select');
	}

	/** Tab press: update locally, then let the shell retarget the range. */
	function chooseScope(scope: PianoWindowScope): void {
		if (scope === 'segment' && !canSegment) return;
		if (scope === state.scope) return;
		state.scope = scope;
		syncScope();
		options.onScopeChange(scope);
	}

	/** Toolbar press: update locally so the button lights before the store round-trip. */
	function chooseTool(tool: PianoWindowTool): void {
		state.tool = tool;
		syncToolButtons();
		options.onToolChange(tool);
	}

	/** Releases every listener and the canvas of a mounted view. */
	function dispose(): void {
		if (disposed) return;
		disposed = true;
		activeWindowGesture?.abort();
		activeWindowGesture = null;
		observer.disconnect();
		if (frameHandle !== 0) cancelAnimationFrame(frameHandle);
		frameHandle = 0;
		segmentPicker.dispose();
		trackPicker.dispose();
		instrumentPicker.dispose();
		root.remove();
	}

	function pointOf(event: { clientX: number; clientY: number }): { x: number; y: number } {
		return pointOfElement(event, canvas);
	}

	function cellAt(x: number, y: number): PianoPlacement | null {
		if (x < KEYBOARD_WIDTH || y < RULER_HEIGHT) return null;
		const key = keyAt(y);
		if (key < KEY_MIN || key > KEY_MAX) return null;
		return { tick: snapTick(tickAt(x)), key };
	}

	function snapTick(tick: number): number {
		const step = GRID_STEPS[gridIndex];
		return Math.floor(tick / step) * step;
	}

	function tickAt(x: number): number {
		return Math.max(0, Math.floor(xToTick(Math.max(KEYBOARD_WIDTH, x))));
	}

	function keyAt(y: number): number {
		return Math.ceil(yToKey(y));
	}

	/** Clicking the key gutter should pick the key the drawn face shows, black bars included. */
	function keyAtKeyboard(x: number, y: number): number {
		const guess = keyAt(y);
		const blackWidth = Math.round(KEYBOARD_WIDTH * 0.62);
		if (x < blackWidth) {
			for (let key = guess - 4; key <= guess + 4; key += 1) {
				if (key < KEY_MIN || key > KEY_MAX || !isBlackKey(key)) continue;
				const face = keyBlackRect(key);
				if (y >= face.y && y < face.y + face.h) return key;
			}
		}
		return guess;
	}

	/** The note on a slot of the active layer, for placement collision checks. */
	function noteAtSlot(tick: number, key: number, layer: number): Note | null {
		const bucket = index.byTick.get(tick);
		if (!bucket) return null;
		for (const note of bucket) {
			if (note.key === key && note.layer === layer) return note;
		}
		return null;
	}

	/** The editable note under a cell, preferring the active layer when several share it. */
	function hitNoteAtCell(tick: number, key: number): Note | null {
		const bucket = index.byTick.get(tick);
		if (!bucket) return null;
		let fallback: Note | null = null;
		for (const note of bucket) {
			if (note.key !== key || !noteInScope(note)) continue;
			if (note.layer === state.activeLayer) return note;
			fallback ??= note;
		}
		return fallback;
	}

	/** Note ids whose cells fall inside the marquee rectangle. */
	function idsInRect(area: { x: number; y: number; width: number; height: number }): number[] {
		const first = Math.max(0, Math.floor(xToTick(Math.max(KEYBOARD_WIDTH, area.x))));
		const last = Math.max(first, Math.ceil(xToTick(area.x + area.width)));
		const top = keyAt(area.y);
		const bottom = keyAt(area.y + area.height);
		const ids: number[] = [];
		for (const tick of visibleTicks(index, first, last)) {
			const bucket = index.byTick.get(tick);
			if (!bucket) continue;
			for (const note of bucket) {
				if (note.key >= bottom && note.key <= top && noteInScope(note)) ids.push(note.id);
			}
		}
		return ids;
	}

	/** Whether a note belongs to the instrument the header filter is focused on. */
	function noteInScope(note: Note): boolean {
		return !state.onlyCurrent || note.instrument === state.activeInstrument;
	}

	function tickToX(tick: number): number {
		return KEYBOARD_WIDTH + (tick - camera.leftTick) * camera.pxPerTick;
	}

	function xToTick(x: number): number {
		return camera.leftTick + (x - KEYBOARD_WIDTH) / camera.pxPerTick;
	}

	function keyToY(key: number): number {
		return RULER_HEIGHT + (camera.topKey - key) * camera.pxPerKey;
	}

	function yToKey(y: number): number {
		return camera.topKey - (y - RULER_HEIGHT) / camera.pxPerKey;
	}

	/** One octave's seven white keys share a height, so the faces line up across octaves. */
	function whiteKeyHeight(): number {
		return (12 * camera.pxPerKey) / 7;
	}

	/** Y of the C key's lower edge in the octave that contains `key`. */
	function octaveBottomY(key: number): number {
		return keyToY(key - pitchClass(key)) + camera.pxPerKey;
	}

	/** The white key face containing `key`; black keys return their narrow bar. */
	function keyFaceRect(key: number): { y: number; h: number } {
		const index = WHITE_INDEX_PC[pitchClass(key)];
		const height = whiteKeyHeight();
		if (index < 0) return keyBlackRect(key);
		return { y: octaveBottomY(key) - (index + 1) * height, h: height };
	}

	/** The black key bar straddling the boundary between two white keys. */
	function keyBlackRect(key: number): { y: number; h: number } {
		const height = whiteKeyHeight() * 0.62;
		const lower = BLACK_LOWER_WHITE[pitchClass(key)];
		if (lower === undefined) {
			const center = keyToY(key) + camera.pxPerKey / 2;
			return { y: center - height / 2, h: height };
		}
		const center = octaveBottomY(key) - (lower + 1) * whiteKeyHeight();
		return { y: center - height / 2, h: height };
	}

	function barTicks(): number {
		return Math.max(1, Math.floor(state.song.timeSignature) || 1) * TICKS_PER_BEAT;
	}

	function gridWidth(): number {
		return Math.max(1, size.width - KEYBOARD_WIDTH);
	}

	function gridHeight(): number {
		return Math.max(1, size.height - RULER_HEIGHT);
	}
}

/** Builds the note buckets the painter and hit test share. */
function buildIndex(song: Song): NoteIndex {
	const byTick = new Map<number, Note[]>();
	for (const note of song.notes) {
		const bucket = byTick.get(note.tick);
		if (bucket) bucket.push(note);
		else byTick.set(note.tick, [note]);
	}
	return { byTick, ticks: [...byTick.keys()].sort((a, b) => a - b) };
}

/** Walks only the indexed ticks inside a range, in ascending order. */
function* visibleTicks(index: NoteIndex, first: number, last: number): Generator<number> {
	for (const tick of index.ticks) {
		if (tick < first) continue;
		if (tick > last) return;
		yield tick;
	}
}

/** A camera that frames the scoped content with the legacy 5% padding on each side. */
function fitCamera(
	size: SurfaceSize,
	song: Song,
	scope: PianoWindowScope,
	range: PianoWindowRange | null,
	onlyCurrent: boolean,
	activeInstrument: number,
): PianoCamera {
	const width = Math.max(1, size.width - KEYBOARD_WIDTH);
	const height = Math.max(1, size.height - RULER_HEIGHT);
	const startTick = scope === 'segment' && range ? range.startTick : 0;
	const endTick = Math.max(
		startTick + 1,
		scope === 'segment' && range ? range.endTick : contentLength(song),
	);
	// Vanilla instruments share the 33..57 home band, so the axis is at least that tall whether the
	// instrument filter is on or off; notes outside it expand the axis instead of being clipped.
	let bottom = 33;
	let top = 57;
	for (const note of song.notes) {
		if (note.tick < startTick || note.tick >= endTick) continue;
		if (onlyCurrent && note.instrument !== activeInstrument) continue;
		bottom = Math.min(bottom, note.key);
		top = Math.max(top, note.key);
	}
	// The legacy window opens at the default row height around the instrument's home band, not
	// zoomed to fill the stage: the empty margins above and below are part of the piano look.
	bottom = Math.max(KEY_MIN, bottom - 2);
	top = Math.min(KEY_MAX, top + 2);
	const rows = Math.max(1, top - bottom + 1);
	const pxPerKey = DEFAULT_ROW_HEIGHT;
	const topKey = top + (height - rows * pxPerKey) / (2 * pxPerKey);
	const span = Math.max(1, endTick - startTick);
	const padX = Math.max(8, width * 0.05);
	const pxPerTick = clamp((width - 2 * padX) / span, MIN_TICK_WIDTH, MAX_TICK_WIDTH);
	const leftTick = startTick - padX / pxPerTick;
	return clampCamera({ leftTick, topKey, pxPerTick, pxPerKey, axisLow: bottom, axisHigh: top }, size, song);
}

/** Holds the camera inside the document and inside the scales the painter can draw. */
function clampCamera(camera: PianoCamera, size: SurfaceSize, song: Song): PianoCamera {
	const contentEnd = Math.max(1, contentLength(song));
	const width = Math.max(1, size.width - KEYBOARD_WIDTH);
	const height = Math.max(1, size.height - RULER_HEIGHT);
	const pxPerTick = clamp(camera.pxPerTick, MIN_TICK_WIDTH, MAX_TICK_WIDTH);
	const pxPerKey = clamp(camera.pxPerKey, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT);
	const keySpan = height / pxPerKey;
	const minLeftTick = -width / pxPerTick;
	const rightPadTicks = (width * 0.05) / pxPerTick;
	const lastLeftTick = Math.max(minLeftTick, contentEnd + rightPadTicks - width / pxPerTick);
	return {
		pxPerTick,
		pxPerKey,
		leftTick: clamp(camera.leftTick, minLeftTick, lastLeftTick),
		topKey: clamp(camera.topKey, keySpan / 2, KEY_MAX + keySpan / 2),
		axisLow: camera.axisLow,
		axisHigh: camera.axisHigh,
	};
}

/** Alpha a note block is filled at, read as three velocity bands. */
function velocityAlpha(velocity: number): number {
	if (velocity < 50) return 0.55;
	if (velocity < 85) return 0.78;
	return 1;
}

/** Legacy pitch spelling: key 0 is MIDI A0, so the pitch class comes from key + 9. */
function pitchClass(key: number): number {
	return (((key + 9) % 12) + 12) % 12;
}

function isBlackKey(key: number): boolean {
	return BLACK_PITCH_CLASSES.has(pitchClass(key));
}

function isCKey(key: number): boolean {
	return pitchClass(key) === 0;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

function rectBetween(
	x0: number,
	y0: number,
	x1: number,
	y1: number,
): { x: number; y: number; width: number; height: number } {
	return {
		x: Math.min(x0, x1),
		y: Math.min(y0, y1),
		width: Math.abs(x1 - x0),
		height: Math.abs(y1 - y0),
	};
}

/** Sets a canvas backbuffer to a CSS-pixel size at the current device ratio. */
function sizeCanvas(canvas: HTMLCanvasElement, size: SurfaceSize, dpr: number): void {
	const pixelWidth = Math.max(1, Math.round(size.width * dpr));
	const pixelHeight = Math.max(1, Math.round(size.height * dpr));
	if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
	if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
	canvas.style.width = `${size.width}px`;
	canvas.style.height = `${size.height}px`;
}

/** Pointer position relative to one element's border box. */
function pointOfElement(
	event: { clientX: number; clientY: number },
	element: HTMLElement,
): { x: number; y: number } {
	const bounds = element.getBoundingClientRect();
	return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

/** Writes a label into a chrome button's tooltip and accessible name. */
function labelButton(button: HTMLButtonElement, label: string): void {
	button.title = label;
	button.setAttribute('aria-label', label);
}

/** Queries an element the chrome cannot work without. */
function requireElement<T extends Element>(root: ParentNode, selector: string): T {
	const node = root.querySelector<T>(selector);
	if (!node) throw new Error(`piano view is missing ${selector}`);
	return node;
}

/** A `.cdd-*` dropdown: the legacy visual language without importing its DOM helper. */
function createChoicePicker(
	parent: HTMLElement,
	title: string,
	onSelect: (value: number) => void,
): ChoicePicker {
	const wrap = document.createElement('div');
	wrap.className = 'cdd-wrap';
	const trigger = document.createElement('div');
	trigger.className = 'cdd-trigger';
	trigger.tabIndex = -1;
	trigger.title = title;
	trigger.setAttribute('role', 'button');
	trigger.innerHTML = '<span class="cdd-label"></span><span class="cdd-arrow"></span>';
	wrap.appendChild(trigger);
	parent.appendChild(wrap);
	const label = requireElement<HTMLElement>(trigger, '.cdd-label');

	let choices: readonly PianoWindowChoice[] = [];
	let value = 0;
	let list: HTMLDivElement | null = null;
	let open = false;

	function currentChoice(): PianoWindowChoice | null {
		return choices.find((choice) => choice.value === value) ?? null;
	}

	function updateLabel(): void {
		const choice = currentChoice();
		label.textContent = choice ? choice.label : '';
		trigger.dataset.value = String(value);
	}

	function rebuild(): void {
		if (!list) return;
		list.innerHTML = '';
		for (const choice of choices) {
			const item = document.createElement('div');
			item.className = 'cdd-option';
			if (choice.value === value) item.classList.add('cdd-selected');
			if (choice.icon) {
				const icon = document.createElement('img');
				icon.className = 'pw-picker-icon';
				icon.src = choice.icon;
				icon.alt = '';
				item.appendChild(icon);
			}
			const text = document.createElement('span');
			text.textContent = choice.label;
			item.appendChild(text);
			item.addEventListener('click', (event) => {
				event.stopPropagation();
				setValue(choice.value);
				close();
				onSelect(choice.value);
			});
			list.appendChild(item);
		}
	}

	function positionList(): void {
		if (!list) return;
		const bounds = trigger.getBoundingClientRect();
		list.style.minWidth = `${Math.min(240, Math.max(60, bounds.width))}px`;
		list.style.left = `${bounds.left}px`;
		list.style.top = `${bounds.bottom + 2}px`;
		const height = list.offsetHeight;
		if (bounds.bottom + height + 4 > window.innerHeight) {
			list.style.top = `${Math.max(4, bounds.top - height - 2)}px`;
		}
		if (bounds.left + list.offsetWidth > window.innerWidth - 4) {
			list.style.left = `${Math.max(4, window.innerWidth - list.offsetWidth - 4)}px`;
		}
	}

	function openList(): void {
		if (open) return;
		for (const closer of [...pickerClosers]) closer();
		list = document.createElement('div');
		list.className = 'cdd-list cdd-visible';
		list.style.position = 'fixed';
		list.style.zIndex = '100420';
		document.body.appendChild(list);
		open = true;
		trigger.classList.add('cdd-open');
		rebuild();
		positionList();
		pickerClosers.add(close);
	}

	function close(): void {
		if (!open) return;
		open = false;
		trigger.classList.remove('cdd-open');
		list?.remove();
		list = null;
		pickerClosers.delete(close);
	}

	function setValue(next: number): void {
		value = next;
		updateLabel();
	}

	function onDocumentClick(event: MouseEvent): void {
		if (!open) return;
		const target = event.target instanceof Node ? event.target : null;
		if (!target) return;
		if (wrap.contains(target) || (list && list.contains(target))) return;
		close();
	}

	trigger.addEventListener('click', (event) => {
		event.stopPropagation();
		if (open) close();
		else openList();
	});
	document.addEventListener('click', onDocumentClick, true);

	updateLabel();

	return {
		setOptions(next) {
			choices = next;
			if (open) rebuild();
			updateLabel();
		},
		setValue,
		setVisible(visible) {
			wrap.style.display = visible ? '' : 'none';
		},
		dispose() {
			close();
			document.removeEventListener('click', onDocumentClick, true);
			wrap.remove();
		},
	};
}
