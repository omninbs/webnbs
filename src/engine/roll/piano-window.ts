/**
 * The piano view: a full-area keyboard roll of the whole song.
 *
 * The view is a full-area piano roll in the editor area: a header bar with the track and
 * instrument pickers, a toolbar, a measure ruler, a real piano keyboard gutter and a note-volume lane
 * under the grid. The rows are sounding pitches, not raw NBS keys: every note sits at
 * `key + instrumentOffset`, so instruments whose registers differ (double bass, bell, flute) occupy
 * different rows instead of stacking on one another. The stylesheet imported by the app styles that
 * chrome, so this module only wires the chrome, the painter and the gestures together.
 *
 * The module is browser-side and store-free. It reads the snapshot its caller pushes through the
 * handle and reports every edit or view request through the intents it was constructed with, so the
 * Preact shell stays the only writer of the document and the only place strings are translated. It
 * is also the only writer of the scene: the camera, the snapshot and the surface extents change
 * here, and the painter and the gestures only read what this module published.
 */

import type { Gain } from '@/core/music/gain';
import type { PanAngle } from '@/core/music/pan';
import type { ViewSong as Song } from '@/core/tracks/view';
import { KEY_MAX } from '@/core/song/types';
import type { HintSource, HintSpot, RollHint } from './hints';
import { KEY_WINDOW, keyOf, registerOf, rowOf } from '@/core/music/register';
import { timebaseOf } from '@/core/music';
import {
	createChoicePicker,
	createChromeElements,
	syncFilterButton,
	syncGridLabel,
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
	sizeCanvas,
} from './piano-layout';
import type { AxisSpan } from './piano-layout';
import { createPianoPainter, type PianoScene } from './piano-paint';
import { scopeOf } from './piano-scope';

/** Pointer tools the piano view exposes; they map onto the shell's wider tool set. */
export type PianoWindowTool = 'draw' | 'select' | 'erase';

/** The one band the view dims around: the window every vanilla note block can sound. */
const VANILLA_SPAN: AxisSpan = { low: rowOf(KEY_WINDOW.low), high: rowOf(KEY_WINDOW.high) };

/** One empty cell to fill; the caller supplies the layer and instrument. */
export interface PianoPlacement {
	tick: number;
	key: number;
}

/** The instrument the view listens to; `null` hears every instrument. */
export interface PianoListenFilter {
	/** The only instrument heard, or every instrument when `null`. */
	readonly instrument: number | null;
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
	track: string;
	instrument: string;
	onlyCurrent: string;
	allInstruments: string;
	noteVolume: string;
	measure: string;
	draw: string;
	erase: string;
	select: string;
	rowShorter: string;
	rowTaller: string;
	grid: readonly [string, string, string];
}

/** One note sound the view asks the shell to audition. */
export interface PianoAudition {
	instrument: number;
	key: number;
	gain: Gain;
	pan: PanAngle;
	detune: number;
}

/** Everything a gesture or chrome press asks the caller to do. */
export interface PianoWindowIntents {
	onPlaceNotes(notes: readonly PianoPlacement[]): void;
	onMoveNotes(ids: readonly number[], deltaTick: number, deltaKey: number): void;
	onDeleteNotes(ids: readonly number[]): void;
	onSelect(ids: readonly number[], additive: boolean): void;
	onSeek(tick: number): void;
	/** Structured feedback for the shell's hint bubble; the surface never names a word. */
	onHint?(hint: RollHint, source: HintSource, spot?: HintSpot | null): void;
	onPreview(sound: PianoAudition): void;
	onSetGain(ids: readonly number[], gain: Gain): void;
	onToolChange(tool: PianoWindowTool): void;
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
	onlyCurrent: boolean;
	readOnly?: boolean;
	tracks: readonly PianoWindowChoice[];
	instruments: readonly PianoWindowChoice[];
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
	setOnlyCurrent(onlyCurrent: boolean): void;
	setReadOnly(readOnly: boolean): void;
	setChoices(
		tracks: readonly PianoWindowChoice[],
		instruments: readonly PianoWindowChoice[],
	): void;
	/** Viewport rectangle of the selected notes, or `null` when nothing selected is on screen. */
	focusSpot(): HintSpot | null;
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

	const flashes = new Map<number, PianoLight>();
	const elements = createChromeElements(host, options.labels);
	const { root, stage, canvas, volumeCanvas } = elements;
	const scene: PianoScene = {
		song: options.song,
		timebase: timebaseOf(options.song.timeSignature),
		selection: options.selection,
		activeLayer: options.activeLayer,
		activeInstrument: options.activeInstrument,
		playhead: options.playhead,
		tool: options.tool,
		onlyCurrent: options.onlyCurrent,
		readOnly: options.readOnly === true,
		camera: { leftTick: 0, topKey: KEY_MAX, pxPerTick: 14, pxPerKey: DEFAULT_ROW_HEIGHT },
		size: { width: 0, height: 0 },
		volumeLaneSize: { width: 0, height: 0 },
		span: VANILLA_SPAN,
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
		volumePreview: new Map(),
	};

	const painter = createPianoPainter(canvas, volumeCanvas, scene);
	const gestures = createPianoGestures({
		scene,
		canvas,
		volumeCanvas,
		step: () => GRID_STEPS[gridIndex] ?? 1,
		setCamera(next) {
			scene.camera = next;
		},
		refresh: invalidate,
		refreshVolumeLane() {
			painter.invalidateVolumeLane();
			invalidate();
		},
		fit,
		focus: focusView,
		intents: options,
	});

	const trackPicker = createChoicePicker(elements.trackSlot, options.labels.track, (layer) => {
		options.onLayerChange(layer);
	});
	const instrumentPicker = createChoicePicker(elements.instrumentSlot, options.labels.instrument, (instrument) => {
		options.onInstrumentChange(instrument);
	});

	applyChoices(tracks, instruments);
	syncFilter();
	syncToolButtons(elements, scene.tool);
	syncGridLabel(elements, gridIndex, options.labels.grid);
	trackPicker.setValue(scene.activeLayer);
	instrumentPicker.setValue(scene.activeInstrument);
	scene.span = VANILLA_SPAN;

	const observer = new ResizeObserver(() => resizeCanvases());
	observer.observe(stage);
	observer.observe(elements.volumeLane);
	resizeCanvases();
	fit();
	requestAnimationFrame(() => invalidate());

	root.addEventListener('pointerdown', () => focusView(), true);
	canvas.addEventListener('pointerdown', gestures.pointerDown);
	canvas.addEventListener('pointermove', gestures.pointerMove);
	canvas.addEventListener('pointerup', gestures.pointerUp);
	canvas.addEventListener('pointercancel', gestures.pointerCancel);
	// A release outside the canvas, a lost capture or a window blur must end the gesture too, or the
	// next press is swallowed by a pointer id nobody cleared.
	canvas.addEventListener('lostpointercapture', gestures.abort);
	window.addEventListener('pointerup', gestures.pointerUp);
	window.addEventListener('pointercancel', gestures.pointerCancel);
	window.addEventListener('blur', gestures.abort);
	canvas.addEventListener('contextmenu', preventContextMenu);
	canvas.addEventListener('wheel', gestures.wheel, { passive: false });
	volumeCanvas.addEventListener('pointerdown', gestures.volumePointerDown);
	volumeCanvas.addEventListener('pointermove', gestures.volumePointerMove);
	volumeCanvas.addEventListener('pointerup', gestures.volumePointerUp);
	volumeCanvas.addEventListener('pointercancel', gestures.volumePointerCancel);
	root.addEventListener('keydown', gestures.keyDown);
	root.addEventListener('click', onRootClick);

	return {
		setSong(next) {
			if (next === scene.song) return;
			scene.song = next;
			scene.timebase = timebaseOf(next.timeSignature);
			scene.index = buildIndex(next);
			gestures.forgetVolumePreview();
			painter.invalidateVolumeLane();
			scene.span = VANILLA_SPAN;
			scene.camera = clampCamera(scene.camera, scene.size, scene.song);
			invalidate();
		},
		setSelection(ids) {
			scene.selection = ids;
			painter.invalidateVolumeLane();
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
			invalidate();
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
			const row = registerOf(options.song, instrument).row(keyOf(key));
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
		setOnlyCurrent(onlyCurrent) {
			if (onlyCurrent === scene.onlyCurrent) return;
			scene.onlyCurrent = onlyCurrent;
			syncFilter();
			invalidate();
		},
		setReadOnly(readOnly) {
			if (readOnly === scene.readOnly) return;
			scene.readOnly = readOnly;
			invalidate();
		},
		setChoices(nextTracks, nextInstruments) {
			applyChoices(nextTracks, nextInstruments);
		},
		focusSpot() {
			return gestures.focusSpot();
		},
		fit,
		dispose,
	};

	/** Wires the header pickers to the choices the shell pushed last. */
	function applyChoices(
		nextTracks: readonly PianoWindowChoice[],
		nextInstruments: readonly PianoWindowChoice[],
	): void {
		tracks = nextTracks;
		instruments = nextInstruments;
		trackPicker.setOptions(tracks);
		trackPicker.setValue(scene.activeLayer);
		instrumentPicker.setOptions(instruments);
		instrumentPicker.setValue(scene.activeInstrument);
	}

	/** Runs one titled press and does not let the shell's global shortcuts steal it. */
	function focusView(): void {
		try {
			root.focus({ preventScroll: true });
		} catch {
			// A detached view cannot take focus; the gesture itself still works.
		}
	}

	/**
	 * Reports the audible slice to the shell.
	 *
	 * It is the same value the painter and the hit tests use, so what the view shows is exactly what
	 * the transport sounds; the shell only forwards it to the mixer.
	 */
	function reportListen(): void {
		options.onListenChange({ instrument: scopeOf(scene).instrument });
	}

	/** Repaints the filter button from the only-current state. */
	function syncFilter(): void {
		syncFilterButton(elements, scene.onlyCurrent, options.labels.onlyCurrent, options.labels.allInstruments);
		reportListen();
	}

	/** Fits the song into the stage. */
	function fit(): void {
		if (scene.size.width <= 0 || scene.size.height <= 0) {
			needsFit = true;
			return;
		}
		needsFit = false;
		scene.camera = fitCamera(scene.size, scene.song, scene.span);
		invalidate();
	}

	/** Sizes both backbuffers to their hosts; the first real size triggers the initial fit. */
	function resizeCanvases(): void {
		if (disposed) return;
		const stageWidth = elements.stage.clientWidth;
		const stageHeight = elements.stage.clientHeight;
		if (stageWidth <= 0 || stageHeight <= 0) return;
		scene.size = { width: stageWidth, height: stageHeight };
		scene.volumeLaneSize = {
			width: Math.max(1, elements.volumeLane.clientWidth),
			height: Math.max(1, elements.volumeLane.clientHeight),
		};
		scene.dpr = Math.min(window.devicePixelRatio || 1, 2);
		sizeCanvas(canvas, scene.size, scene.dpr);
		sizeCanvas(volumeCanvas, scene.volumeLaneSize, scene.dpr);
		if (needsFit) {
			scene.camera = fitCamera(scene.size, scene.song, scene.span);
			needsFit = false;
		} else {
			scene.camera = clampCamera(scene.camera, scene.size, scene.song);
		}
		painter.invalidateVolumeLane();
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

	/** Chrome press: tools, grid snap, row height, filter, back and close. */
	function onRootClick(event: MouseEvent): void {
		const target = event.target instanceof Element ? event.target : null;
		if (!target) return;
		const button = target.closest<HTMLButtonElement>('button');
		if (!button) return;
		const action = button.dataset.act;
		if (action === 'back' || action === 'close') options.onClose();
		else if (action === 'only-current') {
			scene.onlyCurrent = !scene.onlyCurrent;
			syncFilter();
			invalidate();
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
		window.removeEventListener('pointerup', gestures.pointerUp);
		window.removeEventListener('pointercancel', gestures.pointerCancel);
		window.removeEventListener('blur', gestures.abort);
		if (frameHandle !== 0) cancelAnimationFrame(frameHandle);
		frameHandle = 0;
		trackPicker.dispose();
		instrumentPicker.dispose();
		root.remove();
	}
}

/** Keeps the browser menu off the grid, where the right button pans. */
function preventContextMenu(event: Event): void {
	event.preventDefault();
}
