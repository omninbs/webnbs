/**
 * The piano view: a full-area keyboard roll for the whole song or one tick window.
 *
 * The view is the previous editor's piano window, embedded in the editor area instead of floating:
 * a header bar with the scope tabs and the track/instrument pickers, a toolbar, a measure ruler, a
 * real piano keyboard gutter and a velocity lane under the grid. The rows are sounding pitches, not
 * raw NBS keys: every note sits at `key + instrumentOffset`, so instruments whose registers differ
 * (double bass, bell, flute) occupy different rows instead of stacking on one another. The
 * stylesheet that drew that chrome is still the one imported by the app, so this module only wires
 * the legacy chrome, the painter and the gestures together.
 *
 * The module is browser-side and store-free. It reads the snapshot its caller pushes through the
 * handle and reports every edit or view request through the intents it was constructed with, so the
 * Preact shell stays the only writer of the document and the only place strings are translated. It
 * is also the only writer of the scene: the camera, the snapshot and the surface extents change
 * here, and the painter and the gestures only read what this module published.
 */

import type { Song } from '@/core/song/types';
import { KEY_MAX, KEY_MIN } from '@/core/song/types';
import { instrumentBaseOffset } from './config';
import {
	createChoicePicker,
	createChromeElements,
	syncFilterButton,
	syncGridLabel,
	syncScopeTabs,
	syncToolButtons,
} from './piano-chrome';
import { createPianoGestures } from './piano-gestures';
import { envelope } from './piano-light';
import type { PianoLight } from './piano-light';
import {
	DEFAULT_ROW_HEIGHT,
	GRID_STEPS,
	RULER_HEIGHT,
	buildIndex,
	clampCamera,
	fitCamera,
	gridHeight,
	instrumentBand,
	sizeCanvas,
} from './piano-layout';
import type { AxisSpan } from './piano-layout';
import { createPianoPainter, type PianoScene } from './piano-paint';
import { contains, scopeOf } from './piano-scope';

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

/** The slice of the song the view listens to; a `null` field widens that axis back to the song. */
export interface PianoListenFilter {
	/** The only instrument heard, or every instrument when `null`. */
	readonly instrument: number | null;
	/** Song layers of the open clip heard, or every layer when `null`. */
	readonly layers: readonly number[] | null;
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
	onListenChange(filter: PianoListenFilter): void;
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
	/** Song layers the opened clip owns; `null` shows every layer of the song. */
	layers: readonly number[] | null;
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
	/** Lights the row of a note whose sound just started, and holds it for as long as it sounds. */
	flashNote(instrument: number, key: number, soundingMs: number): void;
	setTool(tool: PianoWindowTool): void;
	setScope(scope: PianoWindowScope, range: PianoWindowRange | null, layers: readonly number[] | null): void;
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

/** How short a key's light may be, whatever the sample says: shorter reads as a flicker. */
const MIN_SOUND_MS = 90;
/** A looping custom sample must not pin a key down for minutes. */
const MAX_SOUND_MS = 2400;

export function createPianoWindow(host: HTMLElement, options: PianoWindowOptions): PianoWindowHandle {
	let needsFit = true;
	let disposed = false;
	let frameHandle = 0;
	let gridIndex = 0;
	let playing = options.playing;

	let tracks: readonly PianoWindowChoice[] = options.tracks;
	let instruments: readonly PianoWindowChoice[] = options.instruments;
	let segmentChoices: readonly PianoWindowChoice[] = options.segments;
	let activeSegmentId = options.activeSegmentId;
	let canSegment = options.canSegment;

	const flashes = new Map<number, PianoLight>();
	const elements = createChromeElements(host, options.labels);
	const { root, stage, canvas, velCanvas } = elements;
	const scene: PianoScene = {
		song: options.song,
		selection: options.selection,
		activeLayer: options.activeLayer,
		activeInstrument: options.activeInstrument,
		playhead: options.playhead,
		tool: options.tool,
		scope: options.scope,
		range: options.range,
		layers: options.layers ? new Set(options.layers) : null,
		onlyCurrent: options.onlyCurrent,
		camera: { leftTick: 0, topKey: KEY_MAX, pxPerTick: 14, pxPerKey: DEFAULT_ROW_HEIGHT },
		size: { width: 0, height: 0 },
		velocitySize: { width: 0, height: 0 },
		span: { low: KEY_MIN, high: KEY_MAX },
		index: buildIndex(options.song),
		dpr: 1,
		labels: options.labels,
		flashes,
		preview: {
			pressKey: null,
			moveActive: false,
			dragTick: 0,
			dragKey: 0,
			marquee: null,
			pending: [],
			erased: new Set(),
		},
		velocity: new Map(),
	};

	const painter = createPianoPainter(canvas, velCanvas, scene);
	const gestures = createPianoGestures({
		scene,
		canvas,
		velocityCanvas: velCanvas,
		step: () => GRID_STEPS[gridIndex] ?? 1,
		setCamera(next) {
			scene.camera = next;
		},
		refresh: invalidate,
		refreshVelocity() {
			painter.invalidateVelocity();
			invalidate();
		},
		fit,
		focus: focusView,
		intents: options,
	});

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
	syncToolButtons(elements, scene.tool);
	syncGridLabel(elements, gridIndex, options.labels.grid);
	trackPicker.setValue(scene.activeLayer);
	instrumentPicker.setValue(scene.activeInstrument);
	segmentPicker.setValue(activeSegmentId ?? -1);
	scene.span = axisSpan();

	const observer = new ResizeObserver(() => resizeCanvases());
	observer.observe(stage);
	observer.observe(elements.vel);
	resizeCanvases();
	fit();
	requestAnimationFrame(() => invalidate());

	root.addEventListener('pointerdown', () => focusView(), true);
	canvas.addEventListener('pointerdown', gestures.pointerDown);
	canvas.addEventListener('pointermove', gestures.pointerMove);
	canvas.addEventListener('pointerup', gestures.pointerUp);
	canvas.addEventListener('pointercancel', gestures.pointerCancel);
	canvas.addEventListener('contextmenu', preventContextMenu);
	canvas.addEventListener('wheel', gestures.wheel, { passive: false });
	velCanvas.addEventListener('pointerdown', gestures.velocityPointerDown);
	velCanvas.addEventListener('pointermove', gestures.velocityPointerMove);
	velCanvas.addEventListener('pointerup', gestures.velocityPointerUp);
	velCanvas.addEventListener('pointercancel', gestures.velocityPointerCancel);
	root.addEventListener('keydown', gestures.keyDown);
	root.addEventListener('click', onRootClick);

	return {
		setSong(next) {
			if (next === scene.song) return;
			scene.song = next;
			scene.index = buildIndex(next);
			gestures.forgetVelocity();
			painter.invalidateVelocity();
			scene.span = axisSpan();
			scene.camera = clampCamera(scene.camera, scene.size, scene.song);
			invalidate();
		},
		setSelection(ids) {
			scene.selection = ids;
			painter.invalidateVelocity();
			invalidate();
		},
		setActiveLayer(layer) {
			scene.activeLayer = layer;
			trackPicker.setValue(layer);
		},
		setActiveInstrument(instrument) {
			scene.activeInstrument = instrument;
			instrumentPicker.setValue(instrument);
			reportListen();
			refreshSpan();
		},
		setPlayhead(tick) {
			if (tick === scene.playhead) return;
			scene.playhead = tick;
			invalidate();
		},
		setPlaying(next) {
			if (next === playing) return;
			playing = next;
			// The transport stops the sound, so every lit key goes dark with it.
			if (!next) flashes.clear();
			invalidate();
		},
		flashNote(instrument, key, soundingMs) {
			const row = key + Math.round(instrumentBaseOffset(instrument));
			const now = performance.now();
			const hold = Math.min(MAX_SOUND_MS, Math.max(MIN_SOUND_MS, soundingMs));
			const previous = flashes.get(row);
			// A repeat grows from the brightness the row already shows, so it pulses instead of blinking.
			const from = previous ? envelope(previous, now) : 0;
			flashes.set(row, { start: now, hold, from });
			invalidate();
		},
		setTool(next) {
			scene.tool = next;
			syncToolButtons(elements, scene.tool);
		},
		setScope(scope, range, layers) {
			// A segment tab without layers is a whole-song view wearing the wrong label: refuse it.
			const owned = layers && layers.length > 0 ? new Set<number>(layers) : null;
			scene.scope = scope === 'segment' && owned ? 'segment' : 'song';
			scene.layers = scene.scope === 'segment' ? owned : null;
			scene.range = scene.scope === 'segment' ? range : null;
			syncScope();
			painter.invalidateVelocity();
			fit();
		},
		setOnlyCurrent(onlyCurrent) {
			if (onlyCurrent === scene.onlyCurrent) return;
			scene.onlyCurrent = onlyCurrent;
			syncFilter();
			refreshSpan();
		},
		setChoices(nextTracks, nextInstruments, nextSegments, nextActiveSegmentId, nextCanSegment) {
			applyChoices(nextTracks, nextInstruments, nextSegments, nextActiveSegmentId, nextCanSegment);
		},
		fit,
		dispose,
	};

	/** Wires the header pickers to the choices the shell pushed last. */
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
		trackPicker.setValue(scene.activeLayer);
		instrumentPicker.setOptions(instruments);
		instrumentPicker.setValue(scene.activeInstrument);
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

	/** Writes the active scope tab and the segment picker's visibility. */
	function syncScope(): void {
		syncScopeTabs(elements, scene.scope, canSegment);
		segmentPicker.setVisible(scene.scope === 'segment' && segmentChoices.length > 0);
		reportListen();
	}

	/**
	 * Reports the audible slice to the shell.
	 *
	 * It is the same value the painter and the hit tests use, so what the view shows is exactly what
	 * the transport sounds; the shell only forwards it to the mixer.
	 */
	function reportListen(): void {
		const scope = scopeOf(scene);
		options.onListenChange({
			instrument: scope.instrument,
			layers: scope.layers ? [...scope.layers] : null,
		});
	}

	/** Repaints the filter button from the only-current state. */
	function syncFilter(): void {
		syncFilterButton(elements, scene.onlyCurrent, options.labels.onlyCurrent, options.labels.allInstruments);
		reportListen();
	}

	/** Recomputes the register band without touching the camera: the view is never constrained. */
	function refreshSpan(): void {
		scene.span = axisSpan();
		painter.invalidateVelocity();
		invalidate();
	}

	/** Fits the scoped content into the stage. */
	function fit(): void {
		if (scene.size.width <= 0 || scene.size.height <= 0) {
			needsFit = true;
			return;
		}
		needsFit = false;
		scene.span = axisSpan();
		scene.camera = fitCamera(scene.size, scene.song, scene.span, scene.scope, scene.range);
		invalidate();
	}

	/**
	 * The union of the register bands of the instruments in scope.
	 *
	 * Every vanilla instrument shares Minecraft's two-octave window and differs only in where that
	 * window sits, so several instruments show the sum of their windows and the filter narrows it to
	 * the active one. A note outside the band keeps its row: it is dimmed, never hidden.
	 */
	function axisSpan(): AxisSpan {
		const scope = scopeOf(scene);
		const instruments = new Set<number>();
		for (const note of scene.song.notes) {
			if (!contains(scope, note)) continue;
			if (scene.onlyCurrent && note.instrument !== scene.activeInstrument) continue;
			instruments.add(note.instrument);
		}
		if (scene.onlyCurrent) instruments.add(scene.activeInstrument);
		if (instruments.size === 0) return { low: KEY_MIN, high: KEY_MAX };
		let low = Infinity;
		let high = -Infinity;
		for (const instrument of instruments) {
			const band = instrumentBand(instrument);
			low = Math.min(low, band.low);
			high = Math.max(high, band.high);
		}
		return { low, high };
	}

	/** Sizes both backbuffers to their hosts; the first real size triggers the initial fit. */
	function resizeCanvases(): void {
		if (disposed) return;
		const stageWidth = elements.stage.clientWidth;
		const stageHeight = elements.stage.clientHeight;
		if (stageWidth <= 0 || stageHeight <= 0) return;
		scene.size = { width: stageWidth, height: stageHeight };
		scene.velocitySize = {
			width: Math.max(1, elements.vel.clientWidth),
			height: Math.max(1, elements.vel.clientHeight),
		};
		scene.dpr = Math.min(window.devicePixelRatio || 1, 2);
		sizeCanvas(canvas, scene.size, scene.dpr);
		sizeCanvas(velCanvas, scene.velocitySize, scene.dpr);
		if (needsFit) {
			scene.span = axisSpan();
			scene.camera = fitCamera(scene.size, scene.song, scene.span, scene.scope, scene.range);
			needsFit = false;
		} else {
			scene.camera = clampCamera(scene.camera, scene.size, scene.song);
		}
		painter.invalidateVelocity();
		invalidate();
	}

	/** Requests one frame; several signals changing in a tick still repaint once. */
	function invalidate(): void {
		if (disposed || frameHandle !== 0) return;
		frameHandle = requestAnimationFrame(paintFrame);
	}

	/** Draws the current scene and clears the pending frame flag. */
	function paintFrame(): void {
		frameHandle = 0;
		if (disposed || scene.size.width <= 0 || scene.size.height <= 0) return;
		const lit = painter.paint(performance.now());
		// A key still sounding is a running animation, so the frame after it stays scheduled.
		if (lit) invalidate();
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
			scene.onlyCurrent = !scene.onlyCurrent;
			syncFilter();
			refreshSpan();
		} else if (action === 'grid') {
			gridIndex = (gridIndex + 1) % GRID_STEPS.length;
			syncGridLabel(elements, gridIndex, options.labels.grid);
		} else if (action === 'rowh-out') {
			gestures.zoomRows(scene.camera.pxPerKey - 2, RULER_HEIGHT + gridHeight(scene.size) / 2);
		} else if (action === 'rowh-in') {
			gestures.zoomRows(scene.camera.pxPerKey + 2, RULER_HEIGHT + gridHeight(scene.size) / 2);
		} else if (action === 'tool-draw') chooseTool('draw');
		else if (action === 'tool-erase') chooseTool('erase');
		else if (action === 'tool-select') chooseTool('select');
	}

	/** Tab press: update locally, then let the shell retarget the range. */
	function chooseScope(scope: PianoWindowScope): void {
		if (scope === 'segment' && !canSegment) return;
		if (scope === scene.scope) return;
		scene.scope = scope;
		syncScope();
		options.onScopeChange(scope);
	}

	/** Toolbar press: update locally so the button lights before the store round-trip. */
	function chooseTool(tool: PianoWindowTool): void {
		scene.tool = tool;
		syncToolButtons(elements, scene.tool);
		options.onToolChange(tool);
	}

	/** Releases every listener and the canvas of a mounted view. */
	function dispose(): void {
		if (disposed) return;
		disposed = true;
		observer.disconnect();
		root.removeEventListener('keydown', gestures.keyDown);
		if (frameHandle !== 0) cancelAnimationFrame(frameHandle);
		frameHandle = 0;
		segmentPicker.dispose();
		trackPicker.dispose();
		instrumentPicker.dispose();
		root.remove();
	}
}

/** Keeps the browser menu off the grid, where the right button pans. */
function preventContextMenu(event: Event): void {
	event.preventDefault();
}
