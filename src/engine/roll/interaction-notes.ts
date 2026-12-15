/**
 * The note grid: what the pointer hits, what is selected, what a tool writes there, and the
 * ambient state every gesture module reads.
 *
 * `notes.ts` owns the note array and the selected set once it is mounted; until then this module
 * keeps the same operations in its own fallbacks, so a roll that runs without it still selects,
 * deletes, adds and places. Nothing here keeps a document of its own: the array and the selection
 * are the roll's, and every gesture reaches them through these lookups.
 *
 * The ambient half is what a canvas cannot derive from the roll — the injected assist config, canvas
 * coordinates, the lane under the pointer, the host globals and the HTML overlay helpers. It sits at
 * the bottom of the graph so the pointer pass and the track panel can both read it without a cycle.
 */

import type { Roll, RollNote } from './roll';
import { reportReject } from './hints';
import { KEY_CENTER, PAN_CENTER } from '@/core/song/types';

// ============ Intent shapes ============
/** One note move: a target cell, plus the target key when vertical movement transposes instead of changing track. */
export type NoteMove = { id: string; tick: number; layer: number; key?: number };

/** One note about to be created; `layer` is the display row used for preview, never a persisted layer. */
export type NewNote = {
	tick: number;
	layer: number;
	instrument: number;
	key: number;
	velocity: number;
	pan: number;
	pitch: number;
};

// ============ Transient state shapes ============
type TrackPanelHitType =
	| 'label'
	| 'delete'
	| 'selectall'
	| 'mute'
	| 'volume'
	| 'drag'
	| 'more'
	| 'name'
	| 'lyric-delete'
	| 'lyric-drag'
	| 'lyric-name'
	| 'audio-delete'
	| 'audio-drag'
	| 'audio-name'
	| 'addentry';

/** Track info panel hit: for lyric/audio rows `layer` uses the legacy negative-offset encoding. */
export type TrackPanelHit = { layer: number; type: TrackPanelHitType; lane?: number };

export type PanelHover = { layer: number; type: TrackPanelHitType };

/** Lane kind for drag reordering: NBS tracks reorder among track rows, lyric/audio lanes insert by `after`. */
export type TrackDragKind = 'track' | 'lyric' | 'audio';

// ============ Overlays ============
/** HTML overlays this layer uses: when the shell does not provide one, its menu is not painted. */
export const ROLL_OVERLAY_IDS = {
	contextMenu: 'context-menu',
	trackMoreMenu: 'track-more-menu',
} as const;

/** Closes one menu overlay and retires its outside-click listener too. */
let overlayOutsideHandler: ((event: Event) => void) | null = null;

export function closeOverlay(menu: HTMLElement): void {
	menu.style.display = 'none';
	menu.textContent = '';
	removeOverlayOutsideHandler();
}

/** Closes every menu this layer opened (called when unbinding, so no listener is left behind). */
export function closeRollOverlays(): void {
	removeOverlayOutsideHandler();
	for (const id of Object.values(ROLL_OVERLAY_IDS)) {
		const overlay = document.getElementById(id);
		if (!overlay) continue;
		overlay.style.display = 'none';
		overlay.textContent = '';
	}
}

function removeOverlayOutsideHandler(): void {
	if (!overlayOutsideHandler) return;
	document.removeEventListener('mousedown', overlayOutsideHandler, true);
	document.removeEventListener('touchstart', overlayOutsideHandler, true);
	overlayOutsideHandler = null;
}

/** Closes an overlay when clicking outside it (mounted with a delay, so the press that opened it cannot close it at once). */
export function closeOverlayOnOutsidePress(menu: HTMLElement): void {
	removeOverlayOutsideHandler();
	const handler = (event: Event): void => {
		if (event.target instanceof Node && menu.contains(event.target)) return;
		closeOverlay(menu);
	};
	overlayOutsideHandler = handler;
	window.setTimeout(() => {
		if (overlayOutsideHandler !== handler) return;
		document.addEventListener('mousedown', handler, true);
		document.addEventListener('touchstart', handler, true);
	}, 50);
}

// ============ Host globals (optional) ============
/** Two globals the host may provide: text translation and flyout positioning. When absent, everything works as-is. */
interface HostGlobals {
	WebNBSI18n?: { translate?: (text: string) => string };
	WebNBSPositionFlyout?: (element: HTMLElement, anchor: { left: number; right: number; top: number; bottom: number }) => void;
}

export function translate(text: string): string {
	const translator = (globalThis as HostGlobals).WebNBSI18n?.translate;
	return translator ? translator(text) : text;
}

export function positionFlyout(element: HTMLElement, clientX: number, clientY: number): void {
	const anchor = { left: clientX, right: clientX, top: clientY, bottom: clientY };
	(globalThis as HostGlobals).WebNBSPositionFlyout?.(element, anchor);
}

export function escapeHTML(text: string): string {
	const holder = document.createElement('div');
	holder.textContent = text;
	return holder.innerHTML;
}

// ============ Authoring assist config ============
/** Fields of the assist config this layer reads (same names and meaning as the legacy assistConfig). */
export type AssistConfig = {
	brush?: {
		mode?: string;
		normal?: { velocity?: number };
		sustain?: {
			length?: number;
			gap?: number;
			overlap?: string;
			fade?: boolean;
			minVel?: number;
			ease?: string;
			volumeMode?: string;
			preview?: boolean;
		};
	};
	eraser?: {
		mode?: string;
		area?: { radius?: number; shape?: string };
		chain?: { limit?: number; sim?: { instrument?: boolean; key?: boolean; velocity?: boolean } };
	};
};

/** Assist config injected by the app layer: this layer reads the shared copy unless an instance set its own. */
let sharedAssistConfig: AssistConfig | null = null;
/** Rolls with events bound: when the config changes, their stale sustain hover preview is cleared and they repaint. */
const assistRolls = new Set<Roll>();

/**
 * Injects the assist config (called by app/store/assist.ts).
 *
 * The engine never reads localStorage and knows nothing about signals; the app layer hands the config in and
 * the place/erase gestures read it on every run.
 */
export function setAssistEngineConfig(config: unknown): void {
	sharedAssistConfig = config && typeof config === 'object' ? config as AssistConfig : null;
	// After a length or preview-switch change the old preview may already be wrong; drop it before the next move.
	for (const roll of assistRolls) {
		roll._hoverSustainCells = null;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
}

/** Registers a roll when its events are bound, so a config change can still find it. */
export function registerAssistRoll(roll: Roll): void {
	assistRolls.add(roll);
}

/** An instance's own config wins, otherwise the copy injected by the app layer is read. */
function assistOf(roll: Roll): AssistConfig {
	const config = roll.assistConfig ?? sharedAssistConfig;
	return config && typeof config === 'object' ? config as AssistConfig : {};
}

export function brushConfig(roll: Roll): AssistConfig['brush'] | null {
	return assistOf(roll).brush ?? null;
}

export function eraserConfig(roll: Roll): AssistConfig['eraser'] | null {
	return assistOf(roll).eraser ?? null;
}

// ============ Coordinates and modes ============
export function pointOf(roll: Roll, event: { clientX: number; clientY: number }): { x: number; y: number } {
	const rect = roll.canvas.getBoundingClientRect();
	return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

/** Pointer id: MouseEvent does not declare it, but mousedown/up dispatched from pointer events carry it. */
export function pointerIdOf(event: MouseEvent): number | undefined {
	const pointerId = (event as Partial<PointerEvent>).pointerId;
	return typeof pointerId === 'number' ? pointerId : undefined;
}

/** Read-only mode: true when either the host says so or the local flag is set. */
export function isReadOnlyMode(roll: Roll): boolean {
	if (roll.readOnly) return true;
	return !!roll._intents?.isReadOnly?.();
}

/** Returns the lyric/audio lane the pointer is over, otherwise null. */
export function laneAt(roll: Roll, y: number): { kind: 'lyric' | 'audio'; lane: number } | null {
	const lyric = roll._lyricLaneAtY(y);
	if (lyric >= 0) return { kind: 'lyric', lane: lyric };
	const audio = roll._audioLaneAtY(y);
	if (audio >= 0) return { kind: 'audio', lane: audio };
	return null;
}

export function isTouchLike(): boolean {
	return !!(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	const parsed = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.max(min, Math.min(max, Math.round(parsed)));
}

// ============ Note queries ============
/**
 * The note array and the selection belong to `notes.ts`.
 *
 * Once that module is mounted this layer reads and writes through it (one owner, one writer); while it is not
 * mounted the equivalent local implementation is used, so this layer still works when compiled or mounted on
 * its own.
 */
interface NoteHost {
	_getNoteAt?(x: number, y: number): RollNote | null;
	_findNoteById?(id: string): number;
	addNote?(draft: NewNote): RollNote;
	removeNotesByIds?(ids: readonly string[]): void;
	_selectNote?(note: RollNote | null | undefined, additive: boolean): void;
	_toggleSelection?(note: RollNote): void;
	_clearSelection?(): void;
	selectNotesInLayer?(layer: number, additive: boolean): void;
	getSelectedKey?(): number | undefined;
}

function noteHost(roll: Roll): NoteHost {
	return roll as unknown as NoteHost;
}

/** Note under the pointer (later notes are on top, so the search runs backwards); the hit area is the cell the note is actually painted in. */
export function noteAt(roll: Roll, x: number, y: number): RollNote | null {
	const host = noteHost(roll);
	if (host._getNoteAt) return host._getNoteAt(x, y);
	const cellW = roll._cfg.cellW * roll._zoomX();
	const cellH = roll._cfg.cellH * roll._zoomY();
	for (let i = roll.notes.length - 1; i >= 0; i--) {
		const note = roll.notes[i];
		const nx = roll._tickToScreen(note.tick);
		const ny = roll._layerBaseY(note.layer);
		if (x >= nx && x < nx + cellW && y >= ny && y < ny + cellH) return note;
	}
	return null;
}

/** Index of a note in the array (-1 when it no longer exists). */
export function indexOfNote(roll: Roll, id: string): number {
	const host = noteHost(roll);
	if (host._findNoteById) return host._findNoteById(id);
	for (let i = 0; i < roll.notes.length; i++) {
		if (roll.notes[i].id === id) return i;
	}
	return -1;
}

export function selectionCount(roll: Roll): number {
	return Object.keys(roll.selectedNotes).length;
}

export function selectedIds(roll: Roll): string[] {
	return Object.keys(roll.selectedNotes);
}

export function selectedNotesOf(roll: Roll): RollNote[] {
	const result: RollNote[] = [];
	for (const note of roll.notes) {
		if (note.id && roll.selectedNotes[note.id]) result.push(note);
	}
	return result;
}

/** Currently selected pitch (-1 means none; placement uses the centered key instead). */
export function selectedKey(roll: Roll): number {
	const host = noteHost(roll);
	const fromHost = host.getSelectedKey?.();
	if (typeof fromHost === 'number') return fromHost;
	const value = (roll as unknown as { _selectedKey?: number | null })._selectedKey;
	return typeof value === 'number' ? value : -1;
}

/**
 * Display row a pointer addresses for placement or drawing.
 *
 * Global view resolves a concrete track row. In Track view the view carries growth rows below the
 * formatter's layers, so every editable y maps to an existing row and placement always lands on the
 * viewed track.
 */
export function placementRow(roll: Roll, y: number): number {
	if (y < roll._cfg.timelineHeight || roll.trackCount <= 0) return -1;
	const row = roll._screenToLayer(y);
	if (roll.verticalAxis === 'track') return row;
	return Math.max(0, Math.min(roll.trackCount - 1, row));
}

/** Whether a placement row addresses an editable display row in the current view. */
export function isPlacementLayer(roll: Roll, layer: number): boolean {
	return layer >= 0 && layer < roll.trackCount;
}

/** Captures the current single-note template before an empty press clears the selection. */
export function capturePlacementTemplate(roll: Roll): void {
	const template = selectionTemplate(roll);
	roll._pendingTemplate = template ? { key: template.key, instrument: template.instrument } : null;
}

/** The voice a click uses: the live single-note selection, the captured template, or the centered fallback key. */
function activeTemplate(roll: Roll): { key: number; instrument: number } | null {
	const selected = selectionTemplate(roll);
	if (selected) return { key: selected.key, instrument: selected.instrument };
	if (roll._pendingTemplate) return roll._pendingTemplate;
	return null;
}

/** Pitch for a new note: selected template, captured template, selected piano key, otherwise the centered key. */
export function placementKey(roll: Roll): number {
	const template = activeTemplate(roll);
	if (template) return template.key;
	const key = selectedKey(roll);
	return key >= 0 ? key : KEY_CENTER;
}

// ============ Selection ============
/** Replaces the selection (additive=false) or adds one note to it. */
export function selectNote(roll: Roll, note: RollNote, additive: boolean): void {
	const host = noteHost(roll);
	if (host._selectNote) {
		host._selectNote(note, additive);
	} else {
		if (!additive) roll.selectedNotes = {};
		if (note.id) roll.selectedNotes[note.id] = true;
	}
	notifySelection(roll, additive);
}

/** Toggles one note. */
export function toggleSelection(roll: Roll, note: RollNote): void {
	const host = noteHost(roll);
	if (host._toggleSelection) {
		host._toggleSelection(note);
	} else {
		if (!note.id) return;
		if (roll.selectedNotes[note.id]) delete roll.selectedNotes[note.id];
		else roll.selectedNotes[note.id] = true;
	}
	notifySelection(roll, true);
}

export function clearSelection(roll: Roll): void {
	const host = noteHost(roll);
	if (host._clearSelection) host._clearSelection();
	else roll.selectedNotes = {};
	notifySelection(roll, false);
}

/** Selects every note on one layer (the panel's select-all button). */
export function selectNotesInLayer(roll: Roll, layer: number, additive: boolean): void {
	if (!roll.notes.some((note) => note.layer === layer)) {
		reportReject(roll._intents, 'empty');
		return;
	}
	const host = noteHost(roll);
	if (host.selectNotesInLayer) {
		host.selectNotesInLayer(layer, additive);
	} else {
		if (!additive) roll.selectedNotes = {};
		for (const note of roll.notes) {
			if (note.layer === layer && note.id) roll.selectedNotes[note.id] = true;
		}
		roll._fullRedrawNeeded = true;
		roll.render();
	}
	notifySelection(roll, additive);
}

/** Selection changed: notifies the app layer and reports the selected ids as an intent. */
export function notifySelection(roll: Roll, additive: boolean): void {
	const notes = selectedNotesOf(roll);
	roll._intents?.onSelectionChanged?.(notes);
	roll._intents?.onSelect?.(selectedIds(roll), additive);
	roll._intents?.onHint?.({ kind: 'select', count: notes.length }, 'pointer');
}

/** Generic track select: each tap toggles its row, and the last selected row is highlighted. */
export function toggleTrackSelect(roll: Roll, layer: number): void {
	if (layer < 0 || layer >= roll.trackCount) {
		reportReject(roll._intents, 'outOfRange');
		return;
	}
	const list = roll._trackSelectMode ? roll.compressionSelectedLayers : roll.performanceSelectedLayers;
	const index = list.indexOf(layer);
	if (index >= 0) list.splice(index, 1);
	else list.push(layer);
	roll._highlightLayer = list.length > 0 ? list[list.length - 1] : -1;
	roll.render();
	if (roll._trackSelectMode) roll._intents?.onTrackSelectChanged?.(list.slice());
	else roll._intents?.onPerformanceLayersChanged?.(roll.performanceSelectedLayers);
}

// ============ Adding and removing notes ============
/** Deletes notes by id, keeping the selected set and the index in sync. */
export function removeNotesByIds(roll: Roll, ids: string[]): void {
	if (ids.length === 0) {
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}
	// Deletion is an authoritative edit: the intent is reported first and then applied to local state, so the app layer and the picture never see two orders
	roll._intents?.onDeleteNotes(ids);
	const host = noteHost(roll);
	if (host.removeNotesByIds) {
		host.removeNotesByIds(ids);
		return;
	}
	const removing: Record<string, boolean> = {};
	for (const id of ids) removing[id] = true;
	roll.notes = roll.notes.filter((note) => !note.id || !removing[note.id]);
	for (const id of ids) delete roll.selectedNotes[id];
	roll._markNoteIndexDirty();
	roll._fullRedrawNeeded = true;
	roll.render();
}

/** Deletes the note in a cell (clearing the spot before placement, so a cell holds one note). */
function removeNoteAtPos(roll: Roll, tick: number, layer: number): void {
	for (let i = roll.notes.length - 1; i >= 0; i--) {
		if (roll.notes[i].tick === tick && roll.notes[i].layer === layer) {
			roll.notes.splice(i, 1);
			roll._markNoteIndexDirty();
			return;
		}
	}
}

/** Writes a note into local state (the landing path when there are no intents or the app layer does not write back). */
export function addNoteLocal(roll: Roll, note: NewNote): RollNote {
	const host = noteHost(roll);
	if (host.addNote) return host.addNote(note);
	removeNoteAtPos(roll, note.tick, note.layer);
	const stored: RollNote = {
		id: roll._nextId(),
		tick: note.tick,
		layer: note.layer,
		instrument: note.instrument,
		key: note.key,
		velocity: note.velocity,
		pan: note.pan,
		pitch: note.pitch,
	};
	roll.notes.push(stored);
	roll._markNoteIndexDirty();
	roll._fullRedrawNeeded = true;
	roll.render();
	return stored;
}

// ============ Placement ============
/**
 * Places one note at the given screen position (a default-tool click on an empty cell).
 *
 * When exactly one note is selected it becomes the template: instrument and pitch follow it, so painting the
 * same instrument repeatedly does not need a fresh choice each time.
 */
export function placeNoteAt(roll: Roll, x: number, y: number): void {
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) {
		reportReject(roll._intents, 'outOfRange');
		return;
	}
	const tick = roll._screenToTick(x);
	const layer = placementRow(roll, y);
	if (!isPlacementLayer(roll, layer)) {
		reportReject(roll._intents, 'outOfRange');
		return;
	}
	const brush = brushConfig(roll);
	if (brush && brush.mode === 'sustain') {
		// Sustain placement: a default-tool click triggers it too (overwrite/shrink/skip are handled from the config inside)
		placeBrushNote(roll, tick, layer, templateKey(roll), true);
		return;
	}
	if (noteAt(roll, x, y)) {
		reportReject(roll._intents, 'occupied');
		return;
	}
	const template = activeTemplate(roll);
	const selectedPitch = template ? template.key : selectedKey(roll);
	const useKey = selectedPitch >= 0 ? selectedPitch : KEY_CENTER;
	const note: NewNote = {
		tick: tick,
		layer: layer,
		instrument: template ? template.instrument : roll.currentInstrument,
		key: useKey,
		velocity: placeVelocity(roll),
		pan: PAN_CENTER,
		pitch: 0,
	};
	roll._pendingTemplate = null;
	if (roll._intents) {
		// Plain placement uses the batch entry too: pitch/instrument/velocity are computed here, and the app layer commits once and records one undo point.
		if (roll._intents.onAddNotes) roll._intents.onAddNotes([note]);
		else roll._intents.onAddNote(tick, layer, useKey);
		return;
	}
	addNoteLocal(roll, note);
}

/** Single placement entry: plain or sustain placement, depending on the config. */
export function placeBrushNote(roll: Roll, tick: number, layer: number, key: number, isStart: boolean): void {
	if (!isPlacementLayer(roll, layer)) {
		reportReject(roll._intents, 'outOfRange');
		return;
	}
	const brush = brushConfig(roll);
	if (brush && brush.mode === 'sustain') {
		placeSustainAt(roll, tick, layer, isStart);
		return;
	}
	const template = activeTemplate(roll);
	const note: NewNote = {
		tick: tick,
		layer: layer,
		instrument: template ? template.instrument : roll.currentInstrument,
		key: template ? template.key : (key >= 0 ? key : KEY_CENTER),
		velocity: placeVelocity(roll),
		pan: PAN_CENTER,
		pitch: 0,
	};
	if (isStart) {
		roll._strokeAdded = 1;
		if (roll._intents) {
			if (roll._intents.onAddNotes) roll._intents.onAddNotes([note]);
			else roll._intents.onAddNote(note.tick, note.layer, note.key);
			return;
		}
	}
	addNoteLocal(roll, note);
	if (!isStart) roll._strokeAdded += 1;
	roll._intents?.onNotesChanged?.([]);
	if (!isStart) roll._intents?.onHint?.({ kind: 'add', count: roll._strokeAdded }, 'pointer');
}

/** Returns the note when exactly one is selected, used as the instrument and pitch template for later placement. */
function selectionTemplate(roll: Roll): RollNote | null {
	const ids = Object.keys(roll.selectedNotes);
	if (ids.length !== 1) return null;
	const index = indexOfNote(roll, ids[0]);
	return index >= 0 ? roll.notes[index] : null;
}

/** Pitch for sustain playback: active template key, selected piano key, or the centered key. */
function templateKey(roll: Roll): number {
	const template = activeTemplate(roll);
	if (template) return template.key;
	const key = selectedKey(roll);
	return key >= 0 ? key : KEY_CENTER;
}

/** Velocity of a plain placement (100 by default). */
function placeVelocity(roll: Roll): number {
	const normal = brushConfig(roll)?.normal;
	if (!normal) return 100;
	return clampInt(normal.velocity, 1, 100, 100);
}

// ============ Sustain placement ============
/** Sustain run layout: works out the number of cells to place from length/gap/overlap; null when the whole run is abandoned. */
function sustainPlan(roll: Roll, tick: number, layer: number): { startTick: number; layer: number; count: number; mode: string } | null {
	const sustain = brushConfig(roll)?.sustain ?? {};
	const length = clampInt(sustain.length, 0, 64, 5);
	const mode = sustain.overlap === 'shrink' || sustain.overlap === 'skip' ? sustain.overlap : 'overwrite';
	const gap = clampInt(sustain.gap, 0, 64, 0);
	// Overwrite forbidden: if the first cell is taken, the whole run is not placed
	if (mode === 'skip' && roll._noteAtCell(tick, layer)) return null;
	let count = length;
	// Shrink length: finish early when an obstacle is hit
	if (mode === 'shrink') {
		let effective: number | null = null;
		for (let i = 0; i <= length; i++) {
			if (!roll._noteAtCell(tick + i, layer)) continue;
			effective = i - 1 - gap;
			break;
		}
		if (effective === null) effective = length;
		if (effective < 0) return null;
		count = Math.min(length, effective);
	}
	// Truncate at the end of the song
	if (roll.totalTicks > 0) count = Math.max(0, Math.min(count, Math.floor(roll.totalTicks - tick - 1)));
	return { startTick: tick, layer: layer, count: count, mode: mode };
}

/** Builds the sustain run (a first note + count sustain notes) with velocities from the configured fade curve. */
function sustainGroup(roll: Roll, tick: number, layer: number, key: number): NewNote[] | null {
	const plan = sustainPlan(roll, tick, layer);
	if (!plan) return null;
	const sustain = brushConfig(roll)?.sustain ?? {};
	const startVel = placeVelocity(roll);
	const velocities = sustainVelocities(roll, plan.count, startVel, !!sustain.fade,
		clampInt(sustain.minVel, 1, 100, 10), sustain.ease || 'linear', sustain.volumeMode);
	const group: NewNote[] = [];
	for (let i = 0; i <= plan.count; i++) {
		const cellTick = plan.startTick + i;
		// Skip mode: cells that already hold a note are skipped (not placed, not replaced)
		if (plan.mode === 'skip' && roll._noteAtCell(cellTick, plan.layer)) continue;
		group.push({
			tick: cellTick,
			layer: plan.layer,
			instrument: roll.currentInstrument,
			key: key,
			velocity: velocities[i],
			pan: PAN_CENTER,
			pitch: 0,
		});
	}
	return group;
}

/** Per-cell velocity of the sustain run: off = constant / custom = fade along the easing curve / timbre = the app layer's instrument envelope. */
function sustainVelocities(
	roll: Roll,
	count: number,
	startVel: number,
	fade: boolean,
	minVel: number,
	ease: string,
	volumeMode: string | undefined,
): number[] {
	const velocities = [startVel];
	const mode = volumeMode === 'off' || volumeMode === 'custom' || volumeMode === 'timbre'
		? volumeMode
		: fade ? 'custom' : 'off';
	// Milliseconds per tick (the NBS tempo unit is ticks/second)
	const tempo = Math.max(1, roll._intents?.ticksPerSecond?.() ?? 20);
	const msPerTick = 1000 / tempo;
	for (let i = 1; i <= count; i++) {
		if (mode === 'timbre') {
			velocities.push(clampInt(Math.round(roll._intents?.sustainVelocity?.(
				roll.currentInstrument, startVel, i * msPerTick,
			) ?? startVel), 1, 100, startVel));
			continue;
		}
		if (mode !== 'custom') {
			velocities.push(startVel);
			continue;
		}
		const p = i / count;
		const value = Math.round(startVel - (startVel - minVel) * easeAt(ease, p));
		velocities.push(clampInt(value, 1, 100, 100));
	}
	return velocities;
}

function easeAt(ease: string, p: number): number {
	if (ease === 'easeIn') return p * p;
	if (ease === 'easeOut') return 1 - (1 - p) * (1 - p);
	if (ease === 'quadIn') return p * p * p;
	if (ease === 'quadOut') return 1 - Math.pow(1 - p, 3);
	return p;
}

/** Places one sustain run on the given cell. */
function placeSustainAt(roll: Roll, tick: number, layer: number, isStart: boolean): void {
	const key = placementKey(roll);
	const group = sustainGroup(roll, tick, layer, key);
	if (!group || group.length === 0) {
		reportReject(roll._intents, 'occupied');
		return;
	}
	if (isStart) roll._strokeAdded = group.length;
	if (isStart && roll._intents?.onAddNotes) {
		roll._intents.onAddNotes(group);
	} else if (isStart && roll._intents) {
		for (const note of group) roll._intents.onAddNote(note.tick, note.layer, note.key);
	} else {
		for (const note of group) addNoteLocal(roll, note);
		if (!isStart) roll._strokeAdded += group.length;
		roll._intents?.onNotesChanged?.([]);
		if (!isStart) roll._intents?.onHint?.({ kind: 'add', count: roll._strokeAdded }, 'pointer');
	}
	// Preview cue: fires on the first note of one gesture only
	if (isStart && !roll._intents?.onAddNotes) {
		roll._intents?.onNotePreview?.(group[0].instrument, group[0].key);
	}
}

/** Hover preview: exactly the cells a placement would use (nothing is committed). */
function computeSustainPreview(roll: Roll, tick: number, layer: number): { tick: number; layer: number; velocity: number }[] | null {
	const plan = sustainPlan(roll, tick, layer);
	if (!plan) return null;
	const sustain = brushConfig(roll)?.sustain ?? {};
	const velocities = sustainVelocities(roll, plan.count, placeVelocity(roll), !!sustain.fade,
		clampInt(sustain.minVel, 1, 100, 10), sustain.ease || 'linear', sustain.volumeMode);
	const cells: { tick: number; layer: number; velocity: number }[] = [];
	for (let i = 0; i <= plan.count; i++) {
		const cellTick = plan.startTick + i;
		if (plan.mode === 'skip' && roll._noteAtCell(cellTick, plan.layer)) continue;
		cells.push({ tick: cellTick, layer: plan.layer, velocity: velocities[i] });
	}
	return cells;
}

/** Updates the sustain preview on hover (repaints only when it changed). */
export function updateSustainPreview(roll: Roll, x: number, y: number): void {
	const brush = brushConfig(roll);
	const wanted = !!brush && brush.mode === 'sustain' && brush.sustain?.preview !== false
		&& (roll.currentTool === 'brush' || roll.currentTool === 'default');
	let next: { tick: number; layer: number; velocity: number }[] | null = null;
	if (wanted && x >= roll._currentPanelWidth && y >= roll._cfg.timelineHeight) {
		const tick = roll._screenToTick(x);
		const layer = placementRow(roll, y);
		if (layer >= 0 && layer < roll.trackCount) next = computeSustainPreview(roll, tick, layer);
	}
	const previous = roll._hoverSustainCells;
	if (!changedSustainPreview(previous, next)) return;
	roll._hoverSustainCells = next;
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

function changedSustainPreview(
	previous: { tick: number; layer: number }[] | null,
	next: { tick: number; layer: number }[] | null,
): boolean {
	if (!previous !== !next) return true;
	if (!previous || !next) return false;
	if (previous.length !== next.length) return true;
	for (let i = 0; i < previous.length; i++) {
		if (previous[i].tick !== next[i].tick || previous[i].layer !== next[i].layer) return true;
	}
	return false;
}

// ============ Eraser ============
/**
 * Middle-button sweep handshake: on a note hit it takes over the middle button and records one undo point,
 * returning whether it took over.
 *
 * Only inside the edit area; in read-only mode, or over the timeline/track panel, the middle button still pans.
 */
export function middleEraseStart(roll: Roll, x: number, y: number): boolean {
	if (isReadOnlyMode(roll)) return false;
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return false;
	if (!noteAt(roll, x, y)) return false;
	roll._intents?.onEditStart?.();
	roll._isErasing = true;
	roll._erasedNoteIds = {};
	middleEraseAt(roll, x, y);
	return true;
}

/** One cell swept by the middle button: a note there is deleted, and the same note is never deleted twice in one gesture. */
export function middleEraseAt(roll: Roll, x: number, y: number): void {
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return;
	const hit = noteAt(roll, x, y);
	if (!hit?.id || roll._erasedNoteIds[hit.id]) return;
	roll._erasedNoteIds[hit.id] = true;
	removeNotesByIds(roll, [hit.id]);
	roll._intents?.onNotesChanged?.([]);
}

/** Eraser: single / chain / area modes (the config comes from the authoring aids). */
export function eraseAt(roll: Roll, x: number, y: number): void {
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) {
		reportReject(roll._intents, 'outOfRange');
		return;
	}
	const config = eraserConfig(roll);
	const mode = config ? config.mode : 'single';
	if (mode === 'single') {
		const hit = noteAt(roll, x, y);
		if (!hit?.id) {
			reportReject(roll._intents, 'empty');
			return;
		}
		removeNotesByIds(roll, [hit.id]);
		roll._intents?.onNotesChanged?.([]);
		return;
	}
	if (mode === 'chain') {
		const hit = noteAt(roll, x, y);
		if (!hit?.id) {
			reportReject(roll._intents, 'empty');
			return;
		}
		const chain = collectChainNotes(roll, hit);
		removeNotesByIds(roll, chain);
		roll._intents?.onNotesChanged?.([]);
		return;
	}
	// Area erase
	const cx = roll._screenToTick(x);
	const cy = placementRow(roll, y);
	if (cy < 0 || cy >= roll.trackCount) {
		reportReject(roll._intents, 'outOfRange');
		return;
	}
	const radius = clampInt(config?.area?.radius, 0, 32, 3);
	const square = config?.area?.shape === 'square';
	const ids: string[] = [];
	for (const note of roll.notes) {
		if (!note.id) continue;
		const dx = note.tick - cx;
		const dy = note.layer - cy;
		const inRange = square
			? Math.abs(dx) <= radius && Math.abs(dy) <= radius
			: dx * dx + dy * dy <= radius * radius;
		if (inRange) ids.push(note.id);
	}
	if (ids.length === 0) {
		reportReject(roll._intents, 'empty');
		return;
	}
	removeNotesByIds(roll, ids);
	roll._intents?.onNotesChanged?.([]);
}

/** Chain erase: spreads from the hit note in 8 directions, taking only neighbours that match the similarity test. */
function collectChainNotes(roll: Roll, start: RollNote): string[] {
	const chain = eraserConfig(roll)?.chain ?? {};
	const sim = chain.sim ?? {};
	const limit = clampInt(chain.limit, 1, 1024, 64);
	const wantInstrument = !!sim.instrument;
	const wantKey = !!sim.key;
	const wantVelocity = !!sim.velocity;
	// (tick_layer) → note map, so neighbour lookups stay O(1)
	const cells: Record<string, RollNote> = {};
	for (const note of roll.notes) cells[note.tick + '_' + note.layer] = note;
	const ids: string[] = start.id ? [start.id] : [];
	const visited: Record<string, boolean> = {};
	if (start.id) visited[start.id] = true;
	const queue: RollNote[] = [start];
	const dirs = [
		[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1],
	];
	while (queue.length > 0 && ids.length < limit) {
		const current = queue.shift() as RollNote;
		for (const [dx, dy] of dirs) {
			const tick = current.tick + dx;
			const layer = current.layer + dy;
			if (layer < 0 || layer >= roll.trackCount) continue;
			const neighbour = cells[tick + '_' + layer];
			if (!neighbour?.id || visited[neighbour.id]) continue;
			if (wantInstrument && neighbour.instrument !== start.instrument) continue;
			if (wantKey && neighbour.key !== start.key) continue;
			if (wantVelocity && neighbour.velocity !== start.velocity) continue;
			visited[neighbour.id] = true;
			ids.push(neighbour.id);
			queue.push(neighbour);
			if (ids.length >= limit) return ids;
		}
	}
	return ids;
}
