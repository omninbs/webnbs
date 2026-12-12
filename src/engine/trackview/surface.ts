/**
 * The NBS grid surface: a canvas element that paints a frame on demand and reports what the user did.
 *
 * The surface owns exactly three things — the backbuffer, the playhead tick and the transient
 * gesture state — and writes all of them through the small API below. Document state and the camera
 * arrive as callbacks and leave as intents, so the surface never imports a store and the song it
 * paints is never modified here.
 *
 * Nothing is painted without a reason: an animation frame runs only while a frame is invalidated,
 * and the backbuffer is scaled to a device pixel budget so a large display stays responsive.
 *
 * A key the focused canvas acts on is consumed before the global keymap sees it, so Delete inside
 * the grid never also runs the shortcut bound to the same key.
 */

import type { Segment } from '@/core/segments';
import { contentLength } from '@/core/song/song';
import type { Song } from '@/core/song/types';
import { clampCamera, fitCamera, type Size, type TrackCamera } from './camera';
import {
	createGestures,
	type TrackGestures,
	type TrackIntents,
	type TrackTool,
} from './gestures';
import { createTrackIndex, usedRowRange, type TrackIndex } from './hit';
import {
	paint,
	resolveTrackColors,
	ticksPerBar,
	type TrackPaintFrame,
} from './painter';

/** Device pixels one repaint may allocate; larger canvases render below CSS resolution. */
const RENDER_PIXEL_BUDGET = 3_200_000;
const MAX_DEVICE_PIXEL_RATIO = 2;

/**
 * What the surface needs from the application: read-only state getters, the camera writer and the
 * intent callbacks. Every callback is expected to be cheap; the surface may call it per frame.
 */
export interface TrackSurfaceOptions extends TrackIntents {
	getSong(): Song;
	getCamera(): TrackCamera;
	/** The only camera writer; the surface clamps what it passes here. */
	setCamera(next: TrackCamera): void;
	getSelection(): ReadonlySet<number>;
	getActiveRow(): number;
	/** The pointer tool the editor is in, which decides what a press on empty grid means. */
	getTool(): TrackTool;
	/** Named windows to shade behind the grid; a surface that omits this paints none. */
	getSegments?(): readonly Segment[];
}

export interface TrackSurface {
	invalidate(): void;
	resize(): void;
	/** Frames the whole song; false while the canvas has no size to measure against. */
	fitContent(): boolean;
	setPlayhead(tick: number): void;
	dispose(): void;
}

export function createTrackSurface(
	canvas: HTMLCanvasElement,
	options: TrackSurfaceOptions,
): TrackSurface {
	const context = canvas.getContext('2d');
	if (!context) throw new Error('track surface requires a 2d canvas context');
	const ctx: CanvasRenderingContext2D = context;
	const colors = resolveTrackColors(canvas);
	let size: Size = { width: 0, height: 0 };
	let scale = 1;
	let playheadTick = 0;
	let dirty = true;
	let frameHandle = 0;
	let indexed: { song: Song; index: TrackIndex } | null = null;
	let spaceDown = false;
	let pointerId: number | null = null;

	canvas.tabIndex = 0;
	canvas.style.touchAction = 'none';

	function noteIndex(): TrackIndex {
		const song = options.getSong();
		if (indexed?.song !== song) indexed = { song, index: createTrackIndex(song) };
		return indexed.index;
	}

	function applyCamera(patch: Partial<TrackCamera>): void {
		const song = options.getSong();
		const next = { ...options.getCamera(), ...patch };
		options.setCamera(clampCamera(next, size, contentLength(song), song.layers.length));
		invalidate();
	}

	function paintNow(): void {
		if (size.width === 0 || size.height === 0) return;
		const song = options.getSong();
		const frame: TrackPaintFrame = {
			width: size.width,
			height: size.height,
			dpr: scale,
			camera: options.getCamera(),
			song,
			notes: noteIndex(),
			selection: options.getSelection(),
			activeRow: options.getActiveRow(),
			playheadTick,
			ticksPerBar: ticksPerBar(song),
			segments: options.getSegments?.() ?? [],
			colors,
			preview: gestures.preview(),
		};
		ctx.setTransform(scale, 0, 0, scale, 0, 0);
		paint(ctx, frame);
	}

	function schedule(): void {
		if (frameHandle !== 0) return;
		frameHandle = requestAnimationFrame(onFrame);
	}

	function onFrame(): void {
		frameHandle = 0;
		if (!dirty) return;
		dirty = false;
		paintNow();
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

	function fitContent(): boolean {
		if (size.width === 0 || size.height === 0) return false;
		const song = options.getSong();
		options.setCamera(
			fitCamera(size, contentLength(song), usedRowRange(song), song.layers.length),
		);
		invalidate();
		return true;
	}

	const gestures: TrackGestures = createGestures({
		camera: () => options.getCamera(),
		setCamera: applyCamera,
		size: () => size,
		rowCount: () => options.getSong().layers.length,
		tool: () => options.getTool(),
		contentTicks: () => contentLength(options.getSong()),
		index: noteIndex,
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
		const { x } = pointOf(event);
		const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
		gestures.wheel({
			x,
			deltaX: event.deltaX * unit,
			deltaY: event.deltaY * unit,
			shift: event.shiftKey,
			ctrl: event.ctrlKey || event.metaKey,
		});
	};

	const onKeyDown = (event: KeyboardEvent): void => {
		// A modified key belongs to the application, so the global keymap keeps its combos.
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === 'f' || event.key === 'F') {
			// The grid frames itself while it holds the focus, so `F` fits the view in front of it.
			fitContent();
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (event.code === 'Space') {
			spaceDown = true;
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (!gestures.key({ key: event.key })) return;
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
		fitContent,
		setPlayhead: (tick: number) => {
			if (tick === playheadTick) return;
			playheadTick = tick;
			invalidate();
		},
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
