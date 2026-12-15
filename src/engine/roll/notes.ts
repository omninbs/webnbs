/**
 * Note, selection and clipboard surface of the roll.
 *
 * The roll's note array, the selection record and the clipboard are edited here — this is the one
 * lane that writes the note document on the instance. Everything is the legacy body with `this`
 * spelled out, so a caller sees the same fields and gets the same numbers: one note per
 * (tick, layer) cell, ids allocated from a counter that is rebuilt from the notes themselves, and
 * a repaint requested after every mutation.
 *
 * Play-time highlighting lives beside it because it is keyed by note id: `highlightPlayingNotes`
 * lights the notes the transport just triggered, `highlightTriggeredTracks` lights their track
 * rows. Both expire on the 30fps animation loop that `roll.ts` drives through
 * `_processPlayHighlights`, which is why this module also owns that pruner — the placeholder in
 * `roll.ts` only expires note highlights and would leave track highlights lit forever.
 *
 * Edits are local. `interactions.ts` (the mouse lane that would publish `setRollIntents`) does not
 * exist yet, so no edit is routed through a host callback; once it lands, the four authoritative
 * calls to redirect are `addNote`, `removeNotesByIds`, `updateNote` and `paste`, and the selection
 * writers (`_selectNote`, `selectNotes`, `clearSelection`) are where a host-owned selection would
 * be mirrored instead of replaced.
 *
 * The methods are mixed onto `Roll` by `installNotesMethods`, exactly like `rollViewMethods`.
 */

import { instrumentColor } from '@/core/song/palette';
import { KEY_CENTER, PAN_CENTER } from '@/core/song/types';
import type { PlayHighlight, Roll, RollNote } from './roll';

// ============ Shapes ============
/** Fields a placed note may carry; defaults live in `addNote` (tick/layer default to 0, the rest come from the current instrument). */
export interface NoteDraft {
	tick?: number;
	layer?: number;
	instrument?: number;
	key?: number;
	velocity?: number;
	pan?: number;
	pitch?: number;
}

/**
 * One track highlight for a playback trigger.
 *
 * Duration and colour are fixed at the moment of the trigger and only fade afterwards; one track may stack
 * several instances at once, producing a colourful flicker. Besides the legacy `color` it also records
 * `instrument`, so the panel can resolve the colour of custom instruments (>= 20) itself.
 */
export interface TrackHighlight extends PlayHighlight {
	/** Colour of the triggering note's instrument (the base colour of the fade). */
	color: string;
	/** Trigger volume (0-100), which sets the highlight's centre position and brightness. */
	volume: number;
	/** Triggered pitch; the track panel uses it to locate the highlight column. */
	key: number;
	/** Triggered instrument. */
	instrument: number;
}

/** Note playback highlight duration (ms), the same as the legacy `_animDuration`. */
const PLAY_HIGHLIGHT_MS = 1000;
/** Track trigger highlight duration (ms); the legacy code used `_animDuration || 600`. */
const TRACK_HIGHLIGHT_MS = 600;
/** Cap on concurrent highlights per track: with dense notes the oldest instance is dropped, avoiding over-bright stacking and unbounded growth. */
const MAX_TRACK_HIGHLIGHTS = 6;
/** Beyond this many deletions the animations are no longer queued, keeping the animation queue light. */
const MAX_DELETE_ANIMS = 30;

// ============ Helpers ============
/** Note id, assigned on demand (every note that enters the Roll should have one). */
function idOf(roll: Roll, note: RollNote): string {
	if (!note.id) note.id = roll._nextId();
	return note.id;
}

/** One note in the clipboard: data fields only, no id. */
function clipboardEntry(note: RollNote): RollNote {
	return {
		tick: note.tick,
		layer: note.layer,
		instrument: note.instrument,
		key: note.key,
		velocity: note.velocity,
		pan: note.pan,
		pitch: note.pitch,
	};
}

/**
 * Calls an optional method another lane may have mixed in (the drag snapshot `_snapDragPositions`, the
 * delete animation `_addDeleteAnimation`); silently skipped while unmixed, since this module does not
 * require them to exist.
 */
function callOptional(roll: Roll, name: string, args: readonly unknown[]): void {
	const fn = (roll as unknown as Record<string, unknown>)[name];
	if (typeof fn === 'function') (fn as (...callArgs: unknown[]) => unknown).call(roll, ...args);
}

// ============ Methods ============
/**
 * Note, selection, clipboard and play-highlight methods of `Roll`.
 *
 * Each method declares `this: Roll` because it is mixed onto the prototype: the body is the legacy
 * body with `this._x` intact.
 */
export const rollNotesMethods = {
	// ============ Note lookup ============
	/** Note under a screen point; searched back to front to match the paint order (later notes are on top). */
	_getNoteAt(this: Roll, x: number, y: number): RollNote | null {
		const cellW = this._cfg.cellW * this._zoomX();
		const cellH = this._cfg.cellH * this._zoomY();
		for (let i = this.notes.length - 1; i >= 0; i--) {
			const note = this.notes[i];
			const nx = this._tickToScreen(note.tick);
			const ny = this._layerBaseY(note.layer);
			if (x >= nx && x < nx + cellW && y >= ny && y < ny + cellH) return note;
		}
		return null;
	},

	/** Notes a screen rect covers (touching edges included); the two corners may come in any order. */
	_getNotesInRect(this: Roll, x1: number, y1: number, x2: number, y2: number): RollNote[] {
		const minX = Math.min(x1, x2);
		const maxX = Math.max(x1, x2);
		const minY = Math.min(y1, y2);
		const maxY = Math.max(y1, y2);
		const cellW = this._cfg.cellW * this._zoomX();
		const cellH = this._cfg.cellH * this._zoomY();
		const result: RollNote[] = [];
		for (const note of this.notes) {
			const nx = this._tickToScreen(note.tick);
			const ny = this._layerBaseY(note.layer);
			if (nx + cellW >= minX && nx <= maxX && ny + cellH >= minY && ny <= maxY) result.push(note);
		}
		return result;
	},

	/** Index of a note in `notes`; -1 when not found. */
	_findNoteById(this: Roll, id: string): number {
		for (let i = 0; i < this.notes.length; i++) {
			if (this.notes[i].id === id) return i;
		}
		return -1;
	},

	// ============ Selection ============
	/**
	 * Selects one note (clearing first when `additive` is false).
	 *
	 * The legacy code also stored the note in `_touchedNote` and called back `onSelectionChanged`; in the
	 * new model the host writes the selection back (roll-mount's `setSelection`), so this only touches
	 * the instance's selection record.
	 */
	_selectNote(this: Roll, note: RollNote | null | undefined, additive: boolean): void {
		if (!additive) this.selectedNotes = {};
		if (note) this.selectedNotes[idOf(this, note)] = true;
	},

	/** Toggles one note (deselects when already selected, adds when not). */
	_toggleSelection(this: Roll, note: RollNote): void {
		const id = idOf(this, note);
		if (this.selectedNotes[id]) delete this.selectedNotes[id];
		else this.selectedNotes[id] = true;
	},

	/** Clears the selection record (no repaint; entries that need one use `clearSelection`). */
	_clearSelection(this: Roll): void {
		this.selectedNotes = {};
	},

	/** Clears the selection and repaints. */
	clearSelection(this: Roll): void {
		this._clearSelection();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Selects everything. */
	selectAll(this: Roll): void {
		this.selectedNotes = {};
		for (const note of this.notes) this.selectedNotes[idOf(this, note)] = true;
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Selects every note on one track (clearing first when `additive` is false). */
	selectNotesInLayer(this: Roll, layer: number, additive: boolean): void {
		if (!additive) this.selectedNotes = {};
		for (const note of this.notes) {
			if (note.layer === layer) this.selectedNotes[idOf(this, note)] = true;
		}
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Replaces the selection with a set of ids; there is no existence check, so stale ids only show up in `getSelectedNoteIds`. */
	selectNotes(this: Roll, noteIds: readonly string[]): void {
		this.selectedNotes = {};
		for (const id of noteIds) this.selectedNotes[id] = true;
		this._fullRedrawNeeded = true;
		this.render();
	},

	/**
	 * Filters the current selection by instrument: deselects the instruments listed in `ignoreInstruments`.
	 *
	 * With no selection it selects everything first and then filters (equivalent to "filter across all
	 * notes"), as in the legacy editor.
	 */
	filterSelectionByInstrument(this: Roll, ignoreInstruments: readonly number[]): void {
		const ignoreSet: Record<number, boolean> = {};
		for (const instrument of ignoreInstruments) ignoreSet[instrument] = true;

		// Select everything first when nothing is selected
		if (Object.keys(this.selectedNotes).length === 0) {
			this.selectedNotes = {};
			for (const note of this.notes) this.selectedNotes[idOf(this, note)] = true;
		}

		// Drop the notes of the ignored instruments
		for (const note of this.notes) {
			if (note.id && ignoreSet[note.instrument]) delete this.selectedNotes[note.id];
		}

		this._fullRedrawNeeded = true;
		this.render();
	},

	// ============ Data entry points ============
	/**
	 * Replaces the whole note list.
	 *
	 * Overlap defence at the bottom: a (tick, layer) keeps only its first note, so "several notes in one
	 * cell" cannot happen at all; missing ids are filled in and the id counter is reset past the highest
	 * number (id gaps left by deletions would otherwise collide with old ids). The selection and the
	 * playback highlights are dropped too, because the old ids no longer point at any note.
	 */
	setNotes(this: Roll, notes: RollNote[] | null | undefined): void {
		const src = notes || [];
		const seen: Record<string, boolean> = {};
		const cleaned: RollNote[] = [];
		for (const note of src) {
			const slot = note.tick + '_' + note.layer;
			if (seen[slot]) continue;
			seen[slot] = true;
			cleaned.push(note);
		}
		this.notes = cleaned;
		for (const note of this.notes) idOf(this, note);
		this._recalcNoteIdCounter();
		this.selectedNotes = {};
		this._playHighlights = {};
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Places one note and returns it; a note already in that cell is deleted first (one note per cell). */
	addNote(this: Roll, draft: NoteDraft): RollNote {
		const tick = draft.tick || 0;
		const layer = draft.layer || 0;
		// Several notes in one cell are never allowed: delete whatever sits in that spot first
		for (let i = this.notes.length - 1; i >= 0; i--) {
			const existing = this.notes[i];
			if (existing.tick === tick && existing.layer === layer) this.notes.splice(i, 1);
		}
		const note: RollNote = {
			id: this._nextId(),
			tick,
			layer,
			instrument: draft.instrument !== undefined ? draft.instrument : this.currentInstrument,
			key: draft.key !== undefined ? draft.key : KEY_CENTER,
			velocity: draft.velocity || 100,
			pan: draft.pan ?? PAN_CENTER,
			pitch: draft.pitch || 0,
		};
		this.notes.push(note);
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
		return note;
	},

	/** Deletes one note and removes it from the selection. */
	removeNote(this: Roll, noteId: string): void {
		for (let i = this.notes.length - 1; i >= 0; i--) {
			if (this.notes[i].id === noteId) {
				this.notes.splice(i, 1);
				break;
			}
		}
		delete this.selectedNotes[noteId];
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Deletes every note on one track; no repaint when nothing was removed. */
	removeNotesInLayer(this: Roll, layer: number): void {
		let removed = false;
		for (let i = this.notes.length - 1; i >= 0; i--) {
			const note = this.notes[i];
			if (note.layer !== layer) continue;
			if (note.id) delete this.selectedNotes[note.id];
			this.notes.splice(i, 1);
			removed = true;
		}
		if (!removed) return;
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/**
	 * Deletes notes in bulk by id.
	 *
	 * One deletion is one undo step: the doomed notes are queued into the delete animation first (only
	 * while there are few of them), then the list is rebuilt in one go, so the caller sees a single
	 * change. An empty list still repaints once, keeping the caller's state and the picture in sync.
	 */
	removeNotesByIds(this: Roll, noteIds: readonly string[]): void {
		if (!noteIds || noteIds.length === 0) {
			this._fullRedrawNeeded = true;
			this.render();
			return;
		}
		const idsMap: Record<string, boolean> = {};
		for (const id of noteIds) idsMap[id] = true;

		// Collect the notes being deleted and hand them to the animation
		const removed: RollNote[] = [];
		for (const note of this.notes) {
			if (note.id && idsMap[note.id]) removed.push(note);
		}
		if (removed.length <= MAX_DELETE_ANIMS) {
			for (const note of removed) callOptional(this, '_addDeleteAnimation', [note]);
		}

		// Remove them from the main list straight away
		const kept: RollNote[] = [];
		for (const note of this.notes) {
			if (!note.id || !idsMap[note.id]) kept.push(note);
		}
		this.notes = kept;
		for (const id of noteIds) delete this.selectedNotes[id];
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Updates fields of one note; a tick change rebuilds the spatial index. */
	updateNote(this: Roll, noteId: string, updates: Partial<RollNote>): void {
		const index = this._findNoteById(noteId);
		if (index < 0) return;
		// The field names are only known at runtime, so an index-signature assignment is the only way to avoid a per-field branch
		const target = this.notes[index] as unknown as Record<string, unknown>;
		for (const key of Object.keys(updates)) {
			target[key] = (updates as Record<string, unknown>)[key];
		}
		// A tick change requires rebuilding the index
		if (updates.tick !== undefined) this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Currently selected notes (in `notes` order). */
	getSelectedNotes(this: Roll): RollNote[] {
		const result: RollNote[] = [];
		for (const note of this.notes) {
			if (note.id && this.selectedNotes[note.id]) result.push(note);
		}
		return result;
	},

	/** Ids recorded in the selection (may include stale ids of deleted notes, as in the legacy editor). */
	getSelectedNoteIds(this: Roll): string[] {
		return Object.keys(this.selectedNotes);
	},

	// ============ Clipboard ============
	/** Deletes the selected notes (one bulk deletion). */
	deleteSelected(this: Roll): void {
		const ids = Object.keys(this.selectedNotes);
		this.removeNotesByIds(ids);
	},

	/** Copies the selected notes into the clipboard (data fields only, no ids). */
	copySelected(this: Roll): void {
		this.clipboard = this.getSelectedNotes().map(clipboardEntry);
	},

	/** Whether the clipboard holds anything. */
	hasClipboard(this: Roll): boolean {
		return this.clipboard.length > 0;
	},

	/**
	 * Pastes the clipboard, returns the new notes and makes them the selection.
	 *
	 * The target layer is clamped to [0, trackCount-1] first (so nothing lands off-screen and the `key`
	 * pitch is untouched); the tick follows the offset freely, left of zero included, because the
	 * document's negative region is ordinary time. Notes already on the target cells are deleted,
	 * keeping one note per cell.
	 */
	paste(this: Roll, offsetTick?: number, offsetLayer?: number): RollNote[] {
		// Note: do not use || defaults here — an offset of 0 would be replaced by 1 and shift the paste by one
		// cell
		const deltaTick = typeof offsetTick === 'number' ? offsetTick : 1;
		const deltaLayer = typeof offsetLayer === 'number' ? offsetLayer : 0;
		const newNotes: RollNote[] = [];
		// Collect the target cell of every new note, used for conflict detection
		const newPositions: Record<string, string> = {};
		for (const src of this.clipboard) {
			// Clamp the layer to [0, trackCount-1] so nothing is pasted off-screen
			const newLayer = Math.max(0, Math.min(this.trackCount - 1, src.layer + deltaLayer));
			const newTick = src.tick + deltaTick;
			const id = this._nextId();
			const note: RollNote = {
				id,
				tick: newTick,
				layer: newLayer,
				instrument: src.instrument,
				// Keep the source key (pitch) always; the row never defines pitch
				key: typeof src.key === 'number' ? src.key : KEY_CENTER,
				velocity: src.velocity,
				pan: src.pan,
				pitch: src.pitch,
			};
			this.notes.push(note);
			newNotes.push(note);
			newPositions[newTick + '_' + newLayer] = id;
		}

		// Overlap defence at the bottom: delete the old notes the new ones cover (same tick+layer, and not
		// freshly pasted)
		const toRemove: string[] = [];
		for (let i = this.notes.length - 1; i >= 0; i--) {
			const oldNote = this.notes[i];
			const occupant = newPositions[oldNote.tick + '_' + oldNote.layer];
			if (!occupant || !oldNote.id) continue;
			if (occupant === oldNote.id) continue; // skip the new notes
			toRemove.push(oldNote.id);
		}
		if (toRemove.length > 0) this.removeNotesByIds(toRemove);

		this.selectedNotes = {};
		for (const note of newNotes) this.selectedNotes[idOf(this, note)] = true;
		// Important: seed the drag baseline so the pasted notes can be dragged right away
		callOptional(this, '_snapDragPositions', []);
		// No auto page turn after pasting (the view stays put); only mark the index dirty and repaint
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
		return newNotes;
	},

	/** Copies the selected notes and pastes them one tick later (returns the new notes). */
	duplicateSelected(this: Roll): RollNote[] {
		const selected = this.getSelectedNotes();
		if (selected.length === 0) return [];
		this.clipboard = selected.map(clipboardEntry);
		return this.paste(1, 0);
	},

	// ============ Current values ============
	/** Sets the current instrument; notes placed from now on default to it. */
	setInstrument(this: Roll, instrument: number): void {
		this.currentInstrument = instrument;
	},

	/** Sets the selected pitch (from the piano keyboard); undefined when unset, as in the legacy editor. */
	setSelectedKey(this: Roll, key: number): void {
		this._selectedKey = Number.isFinite(key) ? key : -1;
	},

	/** Currently selected pitch; undefined when none was ever set. */
	getSelectedKey(this: Roll): number | undefined {
		const key = this._selectedKey;
		return typeof key === 'number' && key >= 0 ? key : undefined;
	},

	// ============ Playback highlights ============
	/**
	 * Lights the batch of notes the transport just played (a 1s playback highlight keyed by note id).
	 *
	 * Pruning and restarting are only done once while the animation loop is idle, so every batch of notes
	 * does not re-enter the loop.
	 */
	highlightPlayingNotes(this: Roll, noteArray: readonly RollNote[] | null | undefined): void {
		if (!noteArray || noteArray.length === 0) return;
		const now = performance.now();
		const duration = PLAY_HIGHLIGHT_MS;
		for (const note of noteArray) {
			if (!note || !note.id) continue;
			this._playHighlights[note.id] = { startTime: now, duration };
		}
		if (!this._animLoopRunning) {
			this._processPlayHighlights();
			if (this._hasActiveHighlights()) this._startAnimLoop();
		}
	},

	/** Clears all playback highlights (notes and tracks). */
	clearPlayHighlights(this: Roll): void {
		this._playHighlights = {};
		this.clearTrackHighlights();
	},

	/**
	 * Drops finished playback highlights and chains the track highlight pruning.
	 *
	 * This version replaces the placeholder in `roll.ts`: that one only cleared note highlights, so track
	 * highlights never expired (`_hasActiveHighlights` stayed true and the 30fps animation loop could not
	 * stop), whereas the legacy code chained `_processTrackHighlights` in the same place.
	 */
	_processPlayHighlights(this: Roll): void {
		const now = performance.now();
		for (const id of Object.keys(this._playHighlights)) {
			const highlight = this._playHighlights[id];
			if (now - highlight.startTime >= highlight.duration) delete this._playHighlights[id];
		}
		this._processTrackHighlights();
	},

	/** Enables/disables track highlights on note triggers; disabling clears the existing ones at once. */
	setTrackHighlightEnabled(this: Roll, enabled: boolean): void {
		this.trackHighlightEnabled = !!enabled;
		if (!this.trackHighlightEnabled) this._trackHighlights = {};
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** Clears all track highlights (the note highlight lifetimes are unaffected). */
	clearTrackHighlights(this: Roll): void {
		this._trackHighlights = {};
	},

	/**
	 * Called when playback reaches a tick: records a highlight for the tracks of the notes triggered there.
	 *
	 * One track may stack several highlight instances at once (repeated triggers in quick succession do
	 * not block each other, giving a colourful flicker); when one batch has several notes on the same
	 * track, the loudest wins and sets the highlight's centre position and colour.
	 */
	highlightTriggeredTracks(this: Roll, noteArray: readonly RollNote[] | null | undefined): void {
		if (!this.trackHighlightEnabled || !noteArray || noteArray.length === 0) return;
		const now = performance.now();
		const duration = TRACK_HIGHLIGHT_MS;

		const best: Record<number, { volume: number; instrument: number; key: number }> = {};
		for (const note of noteArray) {
			if (!note || note.layer === undefined || note.layer === null || note.layer < 0) continue;
			let volume = note.velocity === undefined || note.velocity === null ? 100 : Number(note.velocity);
			if (!Number.isFinite(volume)) volume = 100;
			volume = Math.max(0, Math.min(100, volume));
			const previous = best[note.layer];
			if (!previous || volume > previous.volume) {
				best[note.layer] = { volume, instrument: note.instrument, key: note.key };
			}
		}

		const highlights = this._trackHighlights as Record<string, TrackHighlight[]>;
		for (const layerKey of Object.keys(best)) {
			const winner = best[Number(layerKey)];
			const list = highlights[layerKey] || (highlights[layerKey] = []);
			list.push({
				startTime: now,
				duration,
				color: instrumentColor(winner.instrument),
				volume: winner.volume,
				key: winner.key,
				instrument: winner.instrument,
			});
			// Concurrency cap: with dense notes drop the oldest instance, avoiding over-bright stacking and unbounded growth
			if (list.length > MAX_TRACK_HIGHLIGHTS) list.splice(0, list.length - MAX_TRACK_HIGHLIGHTS);
		}
		if (!this.isPlaying && !this._animLoopRunning) this._startAnimLoop();
	},

	/** Drops faded track highlight instances, deleting the key itself once the list is empty. */
	_processTrackHighlights(this: Roll): void {
		const now = performance.now();
		const highlights = this._trackHighlights as Record<string, TrackHighlight[]>;
		for (const layerKey of Object.keys(highlights)) {
			const list = highlights[layerKey];
			if (!list || list.length === 0) {
				delete highlights[layerKey];
				continue;
			}
			for (let i = list.length - 1; i >= 0; i--) {
				if (now - list[i].startTime >= list[i].duration) list.splice(i, 1);
			}
			if (list.length === 0) delete highlights[layerKey];
		}
	},
};

/** Every method signature this module provides. */
export type RollNotesMethodSet = typeof rollNotesMethods;

/**
 * Note methods mixed onto `Roll`, including the private fields they read and write.
 *
 * The methods are mixed into `Roll.prototype` as an object; calls within this module resolve through the
 * explicit `this: Roll` signature.
 */
export interface RollNotesMethods extends RollNotesMethodSet {}

/**
 * Attaches the note/selection/clipboard methods and the playback highlights to `Roll.prototype`.
 *
 * Called once by `roll.ts` after the camera methods are mixed in; it takes the constructor rather than an
 * instance because these methods only exist on the prototype.
 */
export function installNotesMethods(RollCtor: { prototype: object }): void {
	Object.assign(RollCtor.prototype, rollNotesMethods);
}

declare module './roll' {
	/** Instance type of `Roll` once it has the note/selection methods. */
	interface Roll extends RollNotesMethods {}
}

