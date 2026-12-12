/**
 * The roll surface: a canvas element that paints a frame on demand and reports what the user did.
 *
 * The surface owns exactly three things — the backbuffer, the playhead tick and the transient
 * gesture state — and writes all of them through the small API below. Document state and the
 * camera arrive as callbacks and leave as intents, so the surface never imports a store and the
 * song it paints is never modified here.
 *
 * Nothing is painted without a reason: a `requestAnimationFrame` pass runs while a frame is
 * invalidated or the transport is playing, and the backbuffer is scaled to the device pixel budget
 * so a large display stays at interactive frame rates.
 *
 * A key the focused canvas acts on is consumed before the global keymap sees it, so Delete or Space
 * inside the roll never also runs a shortcut bound to the same key.
 */

import type { Segment } from '@/core/segments';
import { loopWindow } from '@/core/song/song';
import type { Song } from '@/core/song/types';
import type { Camera, Size } from './camera';
import { createGestures, type RollGestures, type RollIntents } from './gestures';
import { createNoteIndex, type NoteIndex } from './hit';
import {
	paint,
	resolveCanvasColors,
	ticksPerBar,
	type LoopRange,
	type PaintFrame,
} from './painter';

/** Device pixels one repaint may allocate; larger canvases render below CSS resolution. */
const RENDER_PIXEL_BUDGET = 3_200_000;
const MAX_DEVICE_PIXEL_RATIO = 2;

/**
 * What the surface needs from the application: read-only state getters, the camera writer and the
 * intent callbacks. Every callback is expected to be cheap; the surface may call it per frame.
 */
export interface RollSurfaceOptions extends RollIntents {
	getSong(): Song;
	getCamera(): Camera;
	/** The only camera writer; it owns the bounds and repaints after a write. */
	setCamera(patch: Partial<Camera>): void;
	getSelection(): ReadonlySet<number>;
	getActiveLayer(): number;
	/** Pointer tool; the surface forwards it to the gesture machine. */
	getTool?: () => 'draw' | 'select' | 'erase';
	isPlaying(): boolean;
	/** Loop window to shade; defaults to the song's own loop settings. */
	getLoopRange?(): LoopRange | null;
	/** Named windows to shade behind the grid; a surface that omits this paints none. */
	getSegments?(): readonly Segment[];
}

export interface RollSurface {
	invalidate(): void;
	resize(): void;
	dispose(): void;
	setPlayhead(tick: number): void;
}

export function createRollSurface(
	canvas: HTMLCanvasElement,
	options: RollSurfaceOptions,
): RollSurface {
	const context = canvas.getContext('2d');
	if (!context) throw new Error('roll surface requires a 2d canvas context');
	const ctx: CanvasRenderingContext2D = context;
	const colors = resolveCanvasColors(canvas);
	let size: Size = { width: 0, height: 0 };
	let scale = 1;
	let playheadTick = 0;
	let dirty = true;
	let frameHandle = 0;
	let indexed: { song: Song; index: NoteIndex } | null = null;
	let spaceDown = false;
	let pointerId: number | null = null;

	canvas.tabIndex = 0;
	canvas.style.touchAction = 'none';

	function noteIndex(): NoteIndex {
		const song = options.getSong();
		if (indexed?.song !== song) indexed = { song, index: createNoteIndex(song) };
		return indexed.index;
	}

	function loopRange(song: Song): LoopRange | null {
		const supplied = options.getLoopRange?.();
		if (supplied) return supplied;
		const window = loopWindow(song);
		return window ? { startTick: window.from, endTick: window.to } : null;
	}

	function applyCamera(patch: Partial<Camera>): void {
		options.setCamera(patch);
		invalidate();
	}

	function paintNow(): void {
		if (size.width === 0 || size.height === 0) return;
		const song = options.getSong();
		const paintFrame: PaintFrame = {
			width: size.width,
			height: size.height,
			dpr: scale,
			camera: options.getCamera(),
			song,
			notes: noteIndex(),
			selection: options.getSelection(),
			activeLayer: options.getActiveLayer(),
			loop: loopRange(song),
			playheadTick,
			ticksPerBar: ticksPerBar(song),
			segments: options.getSegments?.() ?? [],
			colors,
			preview: gestures.preview(),
		};
		ctx.setTransform(scale, 0, 0, scale, 0, 0);
		paint(ctx, paintFrame);
	}

	function schedule(): void {
		if (frameHandle !== 0) return;
		frameHandle = requestAnimationFrame(onFrame);
	}

	function onFrame(): void {
		frameHandle = 0;
		const playing = options.isPlaying();
		if (dirty || playing) {
			dirty = false;
			paintNow();
		}
		if (playing) schedule();
	}

	function invalidate(): void {
		dirty = true;
		schedule();
	}

	function resize(): void {
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (width === 0 || height === 0) return;
		size = { width, height };
		scale = renderScale(width, height);
		const pixelWidth = Math.max(1, Math.round(width * scale));
		const pixelHeight = Math.max(1, Math.round(height * scale));
		if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
		if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
		invalidate();
	}

	const gestures: RollGestures = createGestures({
		camera: () => options.getCamera(),
		setCamera: applyCamera,
		size: () => size,
		index: noteIndex,
		activeLayer: () => options.getActiveLayer(),
		tool: () => options.getTool?.() ?? 'draw',
		selection: () => options.getSelection(),
		refresh: invalidate,
		intents: options,
	});

	const pointOf = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
		const rect = canvas.getBoundingClientRect();
		return { x: event.clientX - rect.left, y: event.clientY - rect.top };
	};

	const onPointerDown = (event: PointerEvent): void => {
		if (pointerId !== null) return;
		pointerId = event.pointerId;
		canvas.setPointerCapture(event.pointerId);
		canvas.focus();
		const { x, y } = pointOf(event);
		gestures.pointerDown({
			x,
			y,
			button: event.button,
			shift: event.shiftKey,
			space: spaceDown,
			touch: event.pointerType !== 'mouse',
		});
	};

	const onPointerMove = (event: PointerEvent): void => {
		if (pointerId !== event.pointerId) return;
		const { x, y } = pointOf(event);
		gestures.pointerMove(x, y);
	};

	const onPointerEnd = (event: PointerEvent): void => {
		if (pointerId !== event.pointerId) return;
		pointerId = null;
		if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
		if (event.type === 'pointercancel') gestures.cancel();
		else gestures.pointerUp();
	};

	const onWheel = (event: WheelEvent): void => {
		event.preventDefault();
		const { x, y } = pointOf(event);
		const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
		gestures.wheel({
			x,
			y,
			deltaX: event.deltaX * unit,
			deltaY: event.deltaY * unit,
			shift: event.shiftKey,
			ctrl: event.ctrlKey || event.metaKey,
		});
	};

	const onKeyDown = (event: KeyboardEvent): void => {
		// A modified key belongs to the application, so the global keymap keeps its combos.
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.code === 'Space') {
			spaceDown = true;
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (!gestures.key({ key: event.key, shift: event.shiftKey })) return;
		event.preventDefault();
		event.stopPropagation();
	};

	const onSpaceRelease = (): void => {
		spaceDown = false;
	};

	const observer = new ResizeObserver(() => resize());
	observer.observe(canvas);
	canvas.addEventListener('pointerdown', onPointerDown);
	canvas.addEventListener('pointermove', onPointerMove);
	canvas.addEventListener('pointerup', onPointerEnd);
	canvas.addEventListener('pointercancel', onPointerEnd);
	canvas.addEventListener('wheel', onWheel, { passive: false });
	canvas.addEventListener('keydown', onKeyDown);
	window.addEventListener('keyup', onSpaceRelease);
	window.addEventListener('blur', onSpaceRelease);
	resize();

	return {
		invalidate,
		resize,
		dispose: () => {
			observer.disconnect();
			if (frameHandle !== 0) cancelAnimationFrame(frameHandle);
			frameHandle = 0;
			canvas.removeEventListener('pointerdown', onPointerDown);
			canvas.removeEventListener('pointermove', onPointerMove);
			canvas.removeEventListener('pointerup', onPointerEnd);
			canvas.removeEventListener('pointercancel', onPointerEnd);
			canvas.removeEventListener('wheel', onWheel);
			canvas.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onSpaceRelease);
			window.removeEventListener('blur', onSpaceRelease);
			indexed = null;
		},
		setPlayhead: (tick: number) => {
			if (tick === playheadTick) return;
			playheadTick = tick;
			invalidate();
		},
	};
}

/**
 * Resolution to render at: the device pixel ratio, capped so one frame never exceeds the pixel
 * budget. A very large canvas therefore renders below CSS resolution and is upscaled by CSS.
 */
function renderScale(width: number, height: number): number {
	const budgetScale = Math.sqrt(RENDER_PIXEL_BUDGET / Math.max(1, width * height));
	return Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO, budgetScale);
}
