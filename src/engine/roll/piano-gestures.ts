/**
 * The piano view gestures: pointer, wheel and key input turned into edits and camera moves.
 *
 * A gesture is decided once, on press, and then only reports: one drag is one intent carrying the
 * total delta, so the shell can batch it into a single undo step. The feedback the painter needs —
 * the pressed row, the marquee, the pending cells, the drag offset, the note-volume preview — is
 * published on the scene instead of kept private, so what is drawn and what will be committed can
 * never drift apart.
 *
 * The machine never writes the camera or the snapshot: it asks the view for the one write it needs
 * and the view stays the only writer, which is also why every finished gesture ends in a refresh
 * rather than a paint of its own.
 */

import { TICKS_PER_BEAT } from '@/core/music';
import { clampVolumeLevel, gainFromVolumeLevel, volumeLevelFromGain, GAIN_UNITY, type VolumeLevel } from '@/core/music/gain';
import { PAN_FRONT } from '@/core/music/pan';
import { registerOf, rowOf } from '@/core/music/register';
import { KEY_MAX, KEY_MIN } from '@/core/song/types';
import type { ViewNote as Note } from '@/core/tracks/view';
import {
	KEYBOARD_WIDTH,
	RULER_HEIGHT,
	blackKeyWidth,
	clamp,
	clampCamera,
	isBlackKey,
	keyBlackRect,
	keyToY,
	pointOfElement,
	rectBetween,
	tickToX,
	visibleTicks,
	xToTick,
	yToKey,
	zoomRowsAt,
	zoomTicksAt,
} from './piano-layout';
import type { PianoCamera, SurfaceRect } from './piano-layout';
import type { PianoScene } from './piano-paint';
import { focuses, scopeOf } from './piano-scope';
import type { PianoAudition, PianoPlacement, PianoWindowIntents } from './piano-window';
import { clipSpot, reportReject, spotBounds, type HintSpot } from './hints';

const WHEEL_ZOOM_RATE = 0.0015;

/** One pointer gesture in progress. */
type GestureMode = 'idle' | 'pan' | 'move' | 'draw' | 'erase' | 'select' | 'seek' | 'preview';

/** What the gesture machine needs from the view it drives. */
export interface PianoGestureHost {
	/** The live scene: the snapshot it reads and the feedback it publishes. */
	readonly scene: PianoScene;
	/** The canvas presses land on. */
	readonly canvas: HTMLCanvasElement;
	/** The note-volume lane's canvas. */
	readonly volumeCanvas: HTMLCanvasElement;
	/** Grid step in ticks the draw tool snaps to. */
	step(): number;
	/** The one camera writer, called with a camera the machine already clamped. */
	setCamera(camera: PianoCamera): void;
	/** Repaints the transient feedback a gesture changed. */
	refresh(): void;
	/** Repaints the view and marks the note-volume lane stale. */
	refreshVolumeLane(): void;
	/** Fits the scoped content back into the stage. */
	fit(): void;
	/** Gives the view focus, so its own keys take over. */
	focus(): void;
	/** The edit and view requests the machine may raise. */
	readonly intents: PianoWindowIntents;
}

/** The DOM handlers a mounted view wires to its canvases and its root. */
export interface PianoGestures {
	pointerDown(event: PointerEvent): void;
	pointerMove(event: PointerEvent): void;
	pointerUp(event: PointerEvent): void;
	pointerCancel(event: PointerEvent): void;
	/** Ends a gesture with no release of its own: a lost capture or a window blur. */
	abort(): void;
	volumePointerDown(event: PointerEvent): void;
	volumePointerMove(event: PointerEvent): void;
	volumePointerUp(event: PointerEvent): void;
	volumePointerCancel(event: PointerEvent): void;
	/** Row-height zoom, shared with the toolbar's row buttons. */
	zoomRows(next: number, anchorY: number): void;
	wheel(event: WheelEvent): void;
	keyDown(event: KeyboardEvent): void;
	/** Viewport rectangle of the selected notes, or `null` when nothing selected is on screen. */
	focusSpot(): HintSpot | null;
	/** Drops the note-volume preview, for a view that is being retargeted at another song. */
	forgetVolumePreview(): void;
}

export function createPianoGestures(host: PianoGestureHost): PianoGestures {
	const { scene, intents } = host;
	const { preview } = scene;
	const volumePreview = scene.volumePreview;
	let mode: GestureMode = 'idle';
	let gesturePointer: number | null = null;
	let startX = 0;
	let startY = 0;
	let dragged = false;
	let additive = false;
	let seekTick = 0;
	let movingIds: number[] = [];
	let pendingKeys = new Set<string>();
	let erased: number[] = [];
	let strokeCell: PianoPlacement | null = null;
	let strokeRow = 0;
	let moveAxis: 'tick' | 'key' | null = null;
	let moveAnchor: Note | null = null;
	let volumePointer: number | null = null;
	let volumeLevel: VolumeLevel = clampVolumeLevel(1);
	let volumeTargets: number[] = [];
	let marqueeKey: string | null = null;
	let marqueeBase: ReadonlySet<number> = new Set();

	const inFocus = (note: Note): boolean => focuses(scopeOf(scene), note);

	/** The full note sound a preview carries, so an audition speaks with the grabbed note's voice. */
	function auditionOf(note: Note): PianoAudition {
		return {
			instrument: note.instrument,
			key: note.key,
			gain: note.gain,
			pan: note.pan,
			detune: note.detune,
		};
	}

	return {
		pointerDown,
		pointerMove,
		pointerUp(event) {
			finishPointer(event, true);
		},
		pointerCancel(event) {
			finishPointer(event, false);
		},
		/** Ends a gesture nobody will report a release for: a lost capture or a window blur. */
		abort() {
			if (gesturePointer === null) return;
			gesturePointer = null;
			resetGesture();
			host.refresh();
		},
		volumePointerDown,
		volumePointerMove,
		volumePointerUp(event) {
			finishVolumeGesture(event, true);
		},
		volumePointerCancel(event) {
			finishVolumeGesture(event, false);
		},
		zoomRows,
		wheel,
		keyDown,
		focusSpot,
		forgetVolumePreview() {
			volumePreview.clear();
		},
	};

	/** One pointer press: decide the gesture once, then only report on move and release. */
	function pointerDown(event: PointerEvent): void {
		if (gesturePointer !== null) return;
		if (event.button === 1 || event.button === 2) {
			event.preventDefault();
			startPan(event);
			return;
		}
		if (event.button !== 0) return;
		event.preventDefault();
		const point = pointOf(event);
		host.focus();
		gesturePointer = event.pointerId;
		host.canvas.setPointerCapture(event.pointerId);
		startX = point.x;
		startY = point.y;
		additive = event.shiftKey;
		if (point.y < RULER_HEIGHT) {
			// Ruler drag: time follows the pointer continuously, the playhead does not snap to a tick
			mode = 'seek';
			seekTick = tickAtFloat(point.x);
			intents.onSeek(seekTick);
			intents.onHint?.({ kind: 'seek', tick: seekTick }, 'pointer');
			return;
		}
		if (point.x < KEYBOARD_WIDTH) {
			mode = 'preview';
			// The gutter shows sounding rows, so a press only sounds when the row converts to a real key.
			const axis = keyAtKeyboard(point.x, point.y);
			const key = registerOf(scene.song, scene.activeInstrument).key(rowOf(axis));
			preview.pressKey = axis;
			host.refresh();
			if (key >= KEY_MIN && key <= KEY_MAX) {
				intents.onPreview({ instrument: scene.activeInstrument, key, gain: GAIN_UNITY, pan: PAN_FRONT, detune: 0 });
			}
			else reportReject(intents, 'outOfRange', 'pointer');
			return;
		}
		const cell = cellAt(point.x, point.y);
		if (!cell) {
			mode = 'idle';
			reportReject(intents, 'outOfRange', 'pointer');
			return;
		}
		const hit = hitNoteAtCell(cell.tick, cell.key);
		if (scene.readOnly) {
			if (scene.tool === 'erase') {
				mode = 'idle';
				reportReject(intents, 'readOnly', 'pointer');
				return;
			}
			if (hit) {
				intents.onPreview(auditionOf(hit));
				if (!scene.selection.has(hit.id)) {
					intents.onSelect([hit.id], additive);
					intents.onHint?.({ kind: 'select', count: additive ? scene.selection.size + 1 : 1 }, 'pointer');
				}
				mode = 'idle';
				return;
			}
			if (scene.tool === 'select') {
				mode = 'select';
				marqueeKey = null;
				marqueeBase = new Set(scene.selection);
				return;
			}
			mode = 'idle';
			reportReject(intents, 'readOnly', 'pointer');
			return;
		}
		if (scene.tool === 'erase') {
			mode = 'erase';
			strokeCell = cell;
			if (hit) rememberErased(hit);
			else reportReject(intents, 'empty', 'pointer');
			return;
		}
		if (hit) {
			intents.onPreview(auditionOf(hit));
			moveAnchor = hit;
			const visibleSelection = [...scene.selection].filter((id) => {
				const entry = scene.song.notes.find((note) => note.id === id);
				return entry !== undefined && inFocus(entry);
			});
			movingIds = scene.selection.has(hit.id) ? visibleSelection : [hit.id];
			if (!scene.selection.has(hit.id)) {
				intents.onSelect([hit.id], additive);
				intents.onHint?.({ kind: 'select', count: additive ? scene.selection.size + 1 : 1 }, 'pointer');
			}
			mode = 'move';
			return;
		}
		if (scene.tool === 'select') {
			mode = 'select';
			marqueeKey = null;
			marqueeBase = new Set(scene.selection);
			return;
		}
		mode = 'draw';
		strokeCell = cell;
		strokeRow = cell.key;
		rememberPlacement(cell);
	}

	/** Middle-button pan. */
	function startPan(event: PointerEvent): void {
		const point = pointOf(event);
		host.focus();
		gesturePointer = event.pointerId;
		host.canvas.setPointerCapture(event.pointerId);
		startX = point.x;
		startY = point.y;
		mode = 'pan';
	}

	/** One pointer move; distances are measured from the press, so a drag is one final delta. */
	function pointerMove(event: PointerEvent): void {
		if (gesturePointer !== event.pointerId) return;
		const point = pointOf(event);
		if (mode === 'pan') {
			const stepX = point.x - startX;
			const stepY = point.y - startY;
			startX = point.x;
			startY = point.y;
			host.setCamera(
				clampCamera(
					{
						...scene.camera,
						leftTick: scene.camera.leftTick - stepX / scene.camera.pxPerTick,
						topKey: scene.camera.topKey + stepY / scene.camera.pxPerKey,
					},
					scene.size,
					scene.song,
				),
			);
			host.refresh();
			return;
		}
		if (mode === 'seek') {
			const tick = tickAtFloat(point.x);
			if (Math.abs(tick - seekTick) < 1e-4) return;
			seekTick = tick;
			intents.onSeek(tick);
			intents.onHint?.({ kind: 'seek', tick }, 'pointer');
			return;
		}
		if (mode === 'draw') {
			const cell = cellAt(point.x, point.y);
			if (!cell) return;
			// A stroke is one pitch: the row is the one the press landed on, and the pointer only
			// advances time. Pitch changes need a new stroke, so a slanted drag never sprays a ramp.
			for (const tick of ticksBetween(strokeCell, cell)) rememberPlacement({ tick, key: strokeRow });
			strokeCell = cell;
			return;
		}
		if (mode === 'erase') {
			const cell = cellAt(point.x, point.y);
			if (!cell) return;
			// Erasing follows the pointer row by row, filling the ticks it skipped on the way.
			for (const tick of ticksBetween(strokeCell, cell)) {
				const hit = hitNoteAtCell(tick, cell.key);
				if (hit) rememberErased(hit);
				else reportReject(intents, 'empty', 'pointer');
			}
			strokeCell = cell;
			return;
		}
		if (!dragged) {
			if (Math.abs(point.x - startX) < 3 && Math.abs(point.y - startY) < 3) return;
			dragged = true;
		}
		if (mode === 'move') {
			preview.moveActive = true;
			const rawTick = Math.round((point.x - startX) / scene.camera.pxPerTick);
			const rawKey = -Math.round((point.y - startY) / scene.camera.pxPerKey);
			// Track view has no track axis: horizontal moves tick, vertical transposes. One gesture
			// cannot do both; horizontal wins, and once chosen it never turns into a transpose.
			if (rawTick !== 0) moveAxis = 'tick';
			else if (moveAxis === null && rawKey !== 0) moveAxis = 'key';
			const dragTick = moveAxis === 'key' ? 0 : rawTick;
			const dragKey = moveAxis === 'tick' ? 0 : rawKey;
			if (dragTick !== preview.dragTick || dragKey !== preview.dragKey) {
				const transposed = dragKey !== preview.dragKey;
				preview.dragTick = dragTick;
				preview.dragKey = dragKey;
				if (transposed && dragKey !== 0 && moveAnchor) {
					intents.onPreview({
						...auditionOf(moveAnchor),
						key: clamp(moveAnchor.key + dragKey, KEY_MIN, KEY_MAX),
					});
				}
				intents.onHint?.({ kind: 'move', deltaTick: dragTick, deltaRow: dragKey, rowKind: 'key' }, 'pointer');
			}
			host.refresh();
			return;
		}
		if (mode === 'select') {
			preview.marquee = rectBetween(startX, startY, point.x, point.y);
			applyMarqueeSelection(preview.marquee);
			host.refresh();
		}
	}

	/** Ends a pointer sequence, committing only when the caller did not cancel it. */
	function finishPointer(event: PointerEvent, commit: boolean): void {
		if (gesturePointer !== event.pointerId) return;
		const canvas = host.canvas;
		if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
		gesturePointer = null;
		if (commit) commitGesture();
		resetGesture();
		host.refresh();
	}

	/** Turns the finished gesture into intents; one gesture is one caller-side undo step. */
	function commitGesture(): void {
		if (scene.readOnly && (mode === 'move' || mode === 'draw' || mode === 'erase')) return;
		if (mode === 'draw' && preview.pending.length > 0) {
			// The pending cells sit on the sounding axis; the document stores instrument-local keys.
			intents.onPlaceNotes(preview.pending.map((cell) => ({
				tick: cell.tick,
				key: registerOf(scene.song, scene.activeInstrument).key(rowOf(cell.key)),
			})));
			intents.onHint?.({ kind: 'add', count: preview.pending.length }, 'pointer');
		} else if (mode === 'erase' && erased.length > 0) {
			intents.onDeleteNotes(erased);
			intents.onHint?.({ kind: 'delete', count: erased.length }, 'pointer');
		}
		else if (mode === 'erase') reportReject(intents, 'empty', 'pointer');
		else if (mode === 'move' && (preview.dragTick !== 0 || preview.dragKey !== 0)) {
			intents.onMoveNotes(movingIds, preview.dragTick, preview.dragKey);
		} else if (mode === 'select' && dragged && preview.marquee) {
			applyMarqueeSelection(preview.marquee);
		} else if (mode === 'select' && !dragged && !additive) {
			intents.onSelect([], false);
			intents.onHint?.({ kind: 'select', count: 0 }, 'pointer');
		}
	}

	/** Drops every transient field a gesture may have written. */
	function resetGesture(): void {
		mode = 'idle';
		preview.pressKey = null;
		dragged = false;
		preview.moveActive = false;
		preview.dragTick = 0;
		preview.dragKey = 0;
		preview.marquee = null;
		movingIds = [];
		preview.pending = [];
		pendingKeys = new Set<string>();
		erased = [];
		strokeCell = null;
		strokeRow = 0;
		moveAxis = null;
		moveAnchor = null;
		preview.erased = new Set<number>();
		marqueeKey = null;
		marqueeBase = new Set();
	}

	/** Ticks a pointer move covers, ordered from just after `from` up to and including `to`. */
	function ticksBetween(from: PianoPlacement | null, to: PianoPlacement): number[] {
		if (!from) return [to.tick];
		const span = to.tick - from.tick;
		if (span === 0) return [];
		const step = Math.sign(span);
		const ticks: number[] = [];
		for (let tick = from.tick + step; step > 0 ? tick <= to.tick : tick >= to.tick; tick += step) ticks.push(tick);
		return ticks;
	}

	/** Adds one empty cell to the draw preview, reporting the running count or the occupied conflict. */
	function rememberPlacement(cell: PianoPlacement): void {
		if (scene.readOnly) {
			reportReject(intents, 'readOnly', 'pointer');
			return;
		}
		if (noteAtSlot(cell.tick, cell.key)) {
			reportReject(intents, 'occupied', 'pointer');
			return;
		}
		const key = `${cell.tick}:${cell.key}`;
		if (pendingKeys.has(key)) return;
		pendingKeys.add(key);
		preview.pending.push(cell);
		intents.onHint?.({ kind: 'add', count: preview.pending.length }, 'pointer');
		host.refresh();
	}

	/** Adds one note id to the erase preview and reports the running count. */
	function rememberErased(note: Note): void {
		if (preview.erased.has(note.id)) return;
		preview.erased.add(note.id);
		erased.push(note.id);
		intents.onHint?.({ kind: 'delete', count: erased.length }, 'pointer');
		host.refresh();
	}

	/** Updates the live selection while a marquee drag changes the notes it covers. */
	function applyMarqueeSelection(area: SurfaceRect): void {
		const ids = idsInRect(area);
		const next = additive ? [...new Set([...marqueeBase, ...ids])] : ids;
		const key = next.join(',');
		if (key === marqueeKey) return;
		marqueeKey = key;
		intents.onSelect(next, false);
		intents.onHint?.({ kind: 'select', count: next.length }, 'pointer');
	}

	/** Note-volume press: pick the nearest in-scope note and preview its level while dragging. */
	function volumePointerDown(event: PointerEvent): void {
		if (volumePointer !== null || event.button !== 0) return;
		if (scene.readOnly) {
			reportReject(intents, 'readOnly', 'pointer');
			return;
		}
		const point = pointOfElement(event, host.volumeCanvas);
		const targets = volumeTargetsAt(point.x);
		if (targets.length === 0) return;
		event.preventDefault();
		volumePointer = event.pointerId;
		host.volumeCanvas.setPointerCapture(event.pointerId);
		volumeTargets = targets.map((note) => note.id);
		volumeLevel = volumeLevelFromGain(targets[0]?.gain ?? GAIN_UNITY);
		applyVolumePreviewPoint(point.y);
	}

	function volumePointerMove(event: PointerEvent): void {
		if (volumePointer !== event.pointerId) return;
		const point = pointOfElement(event, host.volumeCanvas);
		applyVolumePreviewPoint(point.y);
	}

	/** Ends a note-volume gesture, reporting one edit for the whole drag. */
	function finishVolumeGesture(event: PointerEvent, commit: boolean): void {
		if (volumePointer !== event.pointerId) return;
		const canvas = host.volumeCanvas;
		if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
		volumePointer = null;
		if (commit && volumeTargets.length > 0 && !scene.readOnly) {
			for (const id of volumeTargets) volumePreview.set(id, volumeLevel);
			intents.onSetGain([...volumeTargets], gainFromVolumeLevel(volumeLevel));
		}
		volumeTargets = [];
		host.refreshVolumeLane();
	}

	/** Converts the lane Y into a sensory volume level and previews it on the target notes. */
	function applyVolumePreviewPoint(y: number): void {
		const top = 18;
		const bottom = Math.max(top + 4, scene.volumeLaneSize.height - 6);
		const next = clampVolumeLevel(clamp((bottom - y) / (bottom - top), 0, 1));
		const delta = next - volumeLevel;
		volumeLevel = next;
		for (const id of volumeTargets) volumePreview.set(id, volumeLevel);
		host.refreshVolumeLane();
		if (delta !== 0) intents.onHint?.({ kind: 'volume', target: 'note', volumeLevel: next, deltaVolumeLevel: delta }, 'pointer');
	}

	/** Notes at the tick nearest to a lane X, within the hit tolerance. */
	function volumeTargetsAt(x: number): Note[] {
		const tolerance = Math.max(6, scene.camera.pxPerTick * 2);
		let bestTick: number | null = null;
		let bestDistance = Infinity;
		for (const note of scene.song.notes) {
			if (!inFocus(note)) continue;
			const distance = Math.abs(tickToX(scene.camera, note.tick) - x);
			if (distance < bestDistance) {
				bestDistance = distance;
				bestTick = note.tick;
			}
		}
		if (bestTick === null || bestDistance > tolerance) return [];
		return scene.song.notes.filter((note) => note.tick === bestTick && inFocus(note));
	}

	/** Wheel: ctrl zooms rows at the pointer, shift zooms ticks, plain scroll pages the axes. */
	function wheel(event: WheelEvent): void {
		event.preventDefault();
		const point = pointOf(event);
		const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
		if (event.ctrlKey || event.metaKey) {
			zoomRows(scene.camera.pxPerKey * Math.exp(-event.deltaY * unit * WHEEL_ZOOM_RATE), point.y);
			return;
		}
		if (event.shiftKey) {
			// Shift-pan: a plain wheel already zooms the tick axis, so the modifier moves the view.
			host.setCamera(
				clampCamera(
					{
						...scene.camera,
						leftTick: scene.camera.leftTick + ((event.deltaX + event.deltaY) * unit) / scene.camera.pxPerTick,
					},
					scene.size,
					scene.song,
				),
			);
			host.refresh();
			return;
		}
		// Plain wheel = horizontal zoom on the tick axis, anchored under the pointer.
		zoomTicks(Math.exp(-event.deltaY * unit * WHEEL_ZOOM_RATE), point.x);
		if (event.deltaX) {
			host.setCamera(
				clampCamera(
					{
						...scene.camera,
						leftTick: scene.camera.leftTick + (event.deltaX * unit) / scene.camera.pxPerTick,
					},
					scene.size,
					scene.song,
				),
			);
			host.refresh();
		}
	}

	/** Row-height zoom around a screen Y, keeping the pitch under the anchor fixed. */
	function zoomRows(next: number, anchorY: number): void {
		const before = scene.camera.pxPerKey;
		const camera = zoomRowsAt(scene.camera, scene.size, scene.song, next, anchorY);
		if (camera === scene.camera) {
			reportReject(intents, 'limit', 'pointer');
			return;
		}
		host.setCamera(camera);
		if (camera.pxPerKey !== before) {
			intents.onHint?.({ kind: 'zoom', delta: camera.pxPerKey > before ? 1 : -1 }, 'pointer');
		}
		host.refreshVolumeLane();
	}

	/** Tick-density zoom around a screen X, keeping the tick under the anchor fixed. */
	function zoomTicks(factor: number, anchorX: number): void {
		const before = scene.camera.pxPerTick;
		const camera = zoomTicksAt(scene.camera, scene.size, scene.song, factor, anchorX);
		if (camera === scene.camera) {
			reportReject(intents, 'limit', 'pointer');
			return;
		}
		host.setCamera(camera);
		if (camera.pxPerTick !== before) {
			intents.onHint?.({ kind: 'zoom', delta: camera.pxPerTick > before ? 1 : -1 }, 'pointer');
		}
		host.refreshVolumeLane();
	}

	/** Keyboard editing while the view has focus; consumed keys never reach the global map. */
	function keyDown(event: KeyboardEvent): void {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === 'Home') {
			host.fit();
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (scene.readOnly && ['Delete', 'Backspace', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
			reportReject(intents, 'readOnly', 'keyboard');
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		const ids = [...scene.selection].filter((id) => {
			const entry = scene.song.notes.find((note) => note.id === id);
			return entry !== undefined && inFocus(entry);
		});
		if (event.key === 'Delete' || event.key === 'Backspace') {
			if (ids.length === 0) {
				reportReject(intents, 'noSelection', 'keyboard');
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			const spot = focusSpot();
			intents.onDeleteNotes(ids);
			intents.onHint?.({ kind: 'delete', count: ids.length }, 'keyboard', spot);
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
		const ids = [...scene.selection].filter((id) => {
			const entry = scene.song.notes.find((note) => note.id === id);
			return entry !== undefined && inFocus(entry);
		});
		if (ids.length === 0) {
			reportReject(intents, 'noSelection', 'keyboard');
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		const spot = focusSpot();
		if (deltaKey !== 0) {
			const anchor = scene.song.notes.find((note) => note.id === ids[0]);
			if (anchor) {
				intents.onPreview({
					...auditionOf(anchor),
					key: clamp(anchor.key + deltaKey, KEY_MIN, KEY_MAX),
				});
			}
		}
		intents.onMoveNotes(ids, deltaTick, deltaKey);
		intents.onHint?.({ kind: 'move', deltaTick, deltaRow: deltaKey, rowKind: 'key' }, 'keyboard', spot);
		event.preventDefault();
		event.stopPropagation();
	}

	/** Viewport rectangle of the selected notes, clipped to the grid. */
	function focusSpot(): HintSpot | null {
		const bounds = host.canvas.getBoundingClientRect();
		const clip: HintSpot = {
			left: bounds.left + KEYBOARD_WIDTH,
			top: bounds.top + RULER_HEIGHT,
			width: Math.max(0, bounds.width - KEYBOARD_WIDTH),
			height: Math.max(0, bounds.height - RULER_HEIGHT),
		};
		const width = Math.max(scene.camera.pxPerTick, 4);
		const height = scene.camera.pxPerKey;
		const spots: HintSpot[] = [];
		for (const note of scene.song.notes) {
			if (!scene.selection.has(note.id)) continue;
			const x = tickToX(scene.camera, note.tick);
			const y = keyToY(scene.camera, registerOf(scene.song, note.instrument).rowOf(note));
			spots.push({ left: bounds.left + x, top: bounds.top + y, width, height });
		}
		const box = spotBounds(spots);
		return box ? clipSpot(box, clip) : null;
	}

	function pointOf(event: { clientX: number; clientY: number }): { x: number; y: number } {
		return pointOfElement(event, host.canvas);
	}

	function cellAt(x: number, y: number): PianoPlacement | null {
		if (x < KEYBOARD_WIDTH || y < RULER_HEIGHT) return null;
		const axis = keyAt(y);
		// The document stores instrument-local keys, so the row has to land on a real NBS key.
		const key = registerOf(scene.song, scene.activeInstrument).key(rowOf(axis));
		if (key < KEY_MIN || key > KEY_MAX) return null;
		return { tick: snapTick(tickAt(x)), key: axis };
	}

	function snapTick(tick: number): number {
		const step = host.step();
		return Math.floor(tick / step) * step;
	}

	function tickAt(x: number): number {
		return Math.floor(xToTick(scene.camera, Math.max(KEYBOARD_WIDTH, x)));
	}

	function tickAtFloat(x: number): number {
		return xToTick(scene.camera, Math.max(KEYBOARD_WIDTH, x));
	}

	function keyAt(y: number): number {
		return Math.ceil(yToKey(scene.camera, y));
	}

	/** Clicking the key gutter should pick the key the drawn face shows, black bars included. */
	function keyAtKeyboard(x: number, y: number): number {
		const guess = keyAt(y);
		const blackWidth = blackKeyWidth();
		if (x < blackWidth) {
			for (let key = guess - 4; key <= guess + 4; key += 1) {
				if (key < KEY_MIN || key > KEY_MAX || !isBlackKey(key)) continue;
				const face = keyBlackRect(scene.camera, key);
				if (y >= face.y && y < face.y + face.h) return key;
			}
		}
		return guess;
	}

	/** The in-scope note already showing in a cell, for placement collision checks. */
	function noteAtSlot(tick: number, key: number): Note | null {
		const bucket = scene.index.byTick.get(tick);
		if (!bucket) return null;
		for (const note of bucket) {
			if (!inFocus(note)) continue;
			if (registerOf(scene.song, note.instrument).rowOf(note) === key) return note;
		}
		return null;
	}

	/** The editable note under a cell, preferring the active layer when several share it. */
	function hitNoteAtCell(tick: number, key: number): Note | null {
		const bucket = scene.index.byTick.get(tick);
		if (!bucket) return null;
		let fallback: Note | null = null;
		for (const note of bucket) {
			if (registerOf(scene.song, note.instrument).rowOf(note) !== key || !inFocus(note)) continue;
			if (note.layer === scene.activeLayer) return note;
			fallback ??= note;
		}
		return fallback;
	}

	/** Note ids whose cells fall inside the marquee rectangle. */
	function idsInRect(area: SurfaceRect): number[] {
		const first = Math.floor(xToTick(scene.camera, Math.max(KEYBOARD_WIDTH, area.x)));
		const last = Math.max(first, Math.ceil(xToTick(scene.camera, area.x + area.width)));
		const top = keyAt(area.y);
		const bottom = keyAt(area.y + area.height);
		const ids: number[] = [];
		for (const tick of visibleTicks(scene.index, first, last)) {
			const bucket = scene.index.byTick.get(tick);
			if (!bucket) continue;
			for (const note of bucket) {
				if (registerOf(scene.song, note.instrument).rowOf(note) >= bottom && registerOf(scene.song, note.instrument).rowOf(note) <= top && inFocus(note)) ids.push(note.id);
			}
		}
		return ids;
	}
}
