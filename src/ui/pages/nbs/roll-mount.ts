/**
 * The seam between the editor's state and the canvas surface.
 *
 * The surface is engine-side and knows nothing about stores; the app knows nothing about canvases.
 * This adapter is the one place they meet: it pushes a song, a selection, a tool and a playhead into
 * the surface, and turns every edit a gesture asks for into one document operation.
 *
 * A gesture is one undo step: the surface reports the whole outcome of a drag, a paste or a delete
 * once, and the commit below batches what it reports.
 */

import { effect } from '@preact/signals';
import { t } from '@/app/i18n';
import { createRoll, type Roll, type RollNote } from '@/engine/roll/roll';
import type { RollPaintState } from '@/engine/roll/paint-notes';
import type { NoteDisplayConfig as EngineNoteDisplay } from '@/engine/roll/config';
import type { NoteDisplayConfig as AppNoteDisplay } from '@/app/store/display';
import { setRollIntents } from '@/engine/roll/interactions';
import type { NoteMove, RollIntents } from '@/engine/roll/interactions';
import { commit, song } from '@/app/store/document';
import { currentInstrument, selectedNotes, setSelection } from '@/app/store/selection';
import { seek, followPlayhead } from '@/app/store/transport';
import { showRollHint } from '@/app/hint-format';
import { attachFocusSpot } from '@/app/store/hint';
import { preferences } from '@/app/store/ui';
import {
	frameLimit,
	timelineHeight,
	timelineMapMode,
	timelinePosition,
	trackHighlightColor,
	trackHighlightPosition,
	volumeOpacity,
} from '@/app/store/settings';
import { audition } from '@/app/playback';
import { watchAudioToRoll } from '@/app/store/audio';
import { soloedRows, toggleSolo } from '@/app/store/mixer';
import { attachCanvasSurface } from '@/app/surface';
import { frameSong } from '@/app/follow';
import {
	flatNotation,
	gridOpacity,
	noteBlockNames,
	noteClicks,
	noteDisplay,
	octaveLabels,
} from '@/app/store/display';
import { addLyricLane } from '@/app/store/lyrics';
import { openMenu, type MenuItem } from '@/app/store/menu';
import { runCommand } from '@/app/commands';
import { COMMAND_BINDINGS, formatBinding } from '@/app/keymap';
import { deleteLayer, moveLayer, renameLayer } from '@/app/commands/layers';
import { contentLength, contentStart, createLayer, createNote, noteAt } from '@/core/song/song';
import type { EditOp } from '@/core/edit/ops';
import type { Layer, Song } from '@/core/song/types';
import type { Tool } from '@/app/store/tool';
import { registersOf } from '@/core/music/register';
import { timebaseOf } from '@/core/music';

/** What the host may tell a mounted surface. */
export interface RollHandle {
	setSong(song: Song): void;
	setSelection(ids: ReadonlySet<number>): void;
	setActiveLayer(layer: number): void;
	setTool(tool: Tool): void;
	setPlaying(playing: boolean): void;
	setPosition(tick: number): void;
	/** Collapses or expands the left track panel, the way the panel chevron does. */
	toggleTrackPanel(): void;
	/** The mounted surface, so the host can reach a surface call the handle does not wrap. */
	readonly roll: Roll;
	dispose(): void;
}

/** Maps the app's stored note-display preference onto the engine's versioned shape. */
function displayConfig(source: AppNoteDisplay): EngineNoteDisplay {
	return { ...source, v: source.version } as unknown as EngineNoteDisplay;
}

/** Mounts the roll on a canvas and returns the handle the view uses for the rest of its life. */
export function mountRoll(canvas: HTMLCanvasElement): RollHandle {
	const roll: Roll = createRoll(canvas);
	// The app drives this canvas from now on; no page keeps a camera of its own beside it.
	const releaseSurface = attachCanvasSurface(roll);
	const releaseHintSpot = attachFocusSpot(() => roll.focusSpot());
	setRollIntents(roll, intents(roll));
	const stopAudio = watchAudioToRoll(roll);
	const stopDisplay = effect(() => {
		const paint = roll as Roll & RollPaintState;
		paint.noteDisplay = displayConfig(noteDisplay.value);
		paint.noteClicks = noteClicks.value;
		paint.noteBlockNames = noteBlockNames.value;
		paint.octaveLabels = octaveLabels.value;
		paint.flatNotation = flatNotation.value;
		roll.gridOpacity = gridOpacity.value;
		roll.requestFullRedraw();
	});
	const stopSettings = effect(() => {
		roll.renderFpsLimit = Number(frameLimit.value) || 60;
		roll.volumeOpacityEnabled = volumeOpacity.value;
		roll.setFollow(followPlayhead.value);
		roll.trackHighlightColorEnabled = trackHighlightColor.value;
		roll.trackHighlightPositionMode = trackHighlightPosition.value;
		// The track panel is opaque: nothing behind it shows through the rows the user edits.
		roll.setTrackHighlightEnabled(preferences.value.trackHighlight);
		roll.requestFullRedraw();
	});
	const stopTimeline = effect(() => {
		roll.setTimelineBarHeight(timelineHeight.value);
		roll.setTimelinePosition(timelinePosition.value);
		roll.setTimelineMapMode(timelineMapMode.value);
	});
	// Solo is the mixer store's; the panel only draws the rows that store names.
	const stopSolo = effect(() => roll.setSoloedLayers(soloedRows.value));
	/** Whether the surface has framed the document since it was measured. */
	let framed = false;
	const observer = new ResizeObserver(() => {
		roll._setupCanvas();
		// The first real extent is the first moment a fit has something to measure against.
		if (!framed && roll.size().width > 1) {
			framed = true;
			frameSong();
		}
		roll.render();
	});
	if (canvas.parentElement) observer.observe(canvas.parentElement);

	return {
		setSong(next) {
			pushSong(roll, next);
			// A new layer list gets fresh info rows, so the session's solo set is re-applied over them.
			roll.setSoloedLayers(soloedRows.value);
			roll.requestFullRedraw();
		},
		setSelection(ids) {
			pushSelection(roll, ids);
		},
		setActiveLayer(layer) {
			roll._highlightLayer = layer;
			roll.requestRender();
		},
		setTool(next) {
			roll.setTool(next);
		},
		setPlaying(playing) {
			roll.isPlaying = playing;
			if (playing) roll._startPlayLoop();
			else {
				roll._stopPlayLoop();
				// Stopping the transport ends any scrub in flight, so a held pointer cannot keep time moving.
				roll._isDraggingPlayhead = false;
				roll._isTimelineDrag = false;
			}
			roll.requestRender();
		},
		setPosition(tick) {
			roll.playheadTick = tick;
			roll.totalTicks = contentLength(song.value);
			roll.setContentStart(contentStart(song.value));
			roll.requestRender();
		},
		roll,
		toggleTrackPanel() {
			const width = roll._currentPanelWidth;
			roll.setPanelCollapsed(width > 10);
		},
		dispose() {
			releaseHintSpot();
			stopAudio();
			stopDisplay();
			stopSettings();
			stopTimeline();
			stopSolo();
			observer.disconnect();
			releaseSurface();
		},
	};
}

/** Puts a song on the surface: note list, layer count and one info row per layer. */
function pushSong(roll: Roll, source: Song): void {
	roll.trackCount = source.layers.length;
	roll.totalTicks = contentLength(source);
	// The floor may sit left of zero; the surface owns the camera that shows it.
	roll.setContentStart(contentStart(source));
	roll.setTimebase(timebaseOf(source.timeSignature));
	roll.setNotesData(notesOf(source));
	roll.registers = registersOf(source);
	source.layers.forEach((layer, index) => {
		roll.setTrackInfo(index, {
			name: layer.name,
			// The document calls a silenced layer `locked`; the panel calls that row muted.
			muted: layer.locked,
			// Solo is not document state, so the row keeps the session's mirror until it is re-applied.
			solo: roll.getTrackInfo(index).solo,
			volume: layer.volume,
		});
	});
	pushSelection(roll, selectedNotes.value);
	roll.updatePanelWidth();
}

/** Mirrors the store's selection onto the surface's id map. */
function pushSelection(roll: Roll, ids: ReadonlySet<number>): void {
	const record: Record<string, boolean> = {};
	for (const id of ids) record[String(id)] = true;
	roll.selectedNotes = record;
	roll.requestRender();
}

/** The edit intents a gesture may report, expressed as document operations. */
function intents(roll: Roll): RollIntents {
	return {
		onAddNote(tick, layer, key) {
			const note = createNote({ tick, layer, instrument: currentInstrument.value, key });
			const occupant = noteAt(song.value, tick, layer);
			commit(occupant ? [{ kind: 'remove-notes', ids: [occupant.id] }, { kind: 'add-notes', notes: [note] }] : { kind: 'add-notes', notes: [note] });
			setSelection([note.id]);
			showRollHint({ kind: 'add', count: 1 }, 'pointer');
		},
		onAddNotes(notes) {
			const ops: EditOp[] = [];
			const ids: number[] = [];
			for (const note of notes) {
				const created = createNote({
					tick: note.tick,
					layer: note.layer,
					instrument: note.instrument,
					key: note.key,
					velocity: note.velocity,
					pan: note.pan,
				});
				const occupant = noteAt(song.value, note.tick, note.layer);
				if (occupant) ops.push({ kind: 'remove-notes', ids: [occupant.id] });
				ops.push({ kind: 'add-notes', notes: [created] });
				ids.push(created.id);
			}
			commit(ops);
			setSelection(ids);
			showRollHint({ kind: 'add', count: ids.length }, 'pointer');
		},
		onMoveNotes(moves) {
			commit(movesOf(moves));
		},
		onDeleteNotes(ids) {
			commit({ kind: 'remove-notes', ids: ids.map(Number) });
			if (ids.length > 0) showRollHint({ kind: 'delete', count: ids.length }, 'pointer');
		},
		onSelect(ids) {
			setSelection(ids.map(Number));
		},
		onSeek(tick) {
			seek(tick);
		},
		onHint(hint, source, spot) {
			showRollHint(hint, source, spot);
		},
		onSetPan(changes) {
			commit(
				changes.map((change) => ({
					kind: 'update-notes',
					ids: [Number(change.id)],
					patch: { pan: change.pan },
				})),
			);
		},
		onNotePreview(instrument, key) {
			audition({ instrument, key, velocity: 100, pan: 100, detune: 0 });
		},
		onSetTrackVolume(layer, volume) {
			commit({ kind: 'set-layers', layers: layersWith(song.value, layer, { volume }) });
		},
		onTrackRename(layer, name) {
			commit({ kind: 'set-layers', layers: layersWith(song.value, layer, { name }) });
		},
		onTrackChanged(layer, info) {
			commit({
				kind: 'set-layers',
				layers: layersWith(song.value, layer, { name: info.name, volume: info.volume, locked: info.muted }),
			});
		},
		onToggleSolo(layer) {
			const id = song.value.layers[layer]?.id;
			if (id !== undefined) toggleSolo(id);
		},
		onDeleteTrack(layer) {
			const layers = song.value.layers.filter((_, index) => index !== layer);
			commit({ kind: 'set-layers', layers });
		},
		onReorderTrack(from, to) {
			const layers = [...song.value.layers];
			const moved = layers.splice(from, 1)[0];
			if (!moved) return;
			layers.splice(to, 0, moved);
			commit({ kind: 'set-layers', layers });
		},
		ticksPerSecond: () => song.value.tempo,
		onContextMenu(x, y, ids) {
			if (ids.length > 0) setSelection(ids.map(Number));
			roll.requestRender();
			const at = canvasPoint(roll, x, y);
			openMenu(at.x, at.y, noteMenu(ids.length > 0));
		},
		onTrackContextMenu(layer, clientX, clientY) {
			openMenu(clientX, clientY, trackMenu(layer));
		},
		onTimelineContextMenu(clientX, clientY) {
			openMenu(clientX, clientY, timelineMenu());
		},
		onAddTrackMenu(clientX, clientY) {
			const addLayer = (): void => {
				const layer = createLayer(`Layer ${song.value.layers.length + 1}`);
				commit({ kind: 'set-layers', layers: [...song.value.layers, layer] });
			};
			openMenu(clientX, clientY, [
				{ label: 'track.nbs', icon: 'Layers', run: addLayer },
				{ label: 'dialog.lyricLane', icon: 'Captions', run: () => addLyricLane(null) },
				{ label: 'dialog.audioLane', icon: 'FileAudio', run: () => runCommand('audio.import') },
			]);
		},
	};
}

/** Builds the layer list with one row patched, so a mixer edit stays one undo step. */
function layersWith(source: Song, layer: number, patch: Partial<Layer>): Layer[] {
	return source.layers.map((row, index) => (index === layer ? { ...row, ...patch } : row));
}

/** One batched update per moved note, so a drag stays a single undo step. */
function movesOf(moves: readonly NoteMove[]): EditOp[] {
	return moves.map((move) => ({
		kind: 'update-notes',
		ids: [Number(move.id)],
		patch: { tick: move.tick, layer: move.layer },
	}));
}

/** Canvas-local coordinates to the client position a fixed overlay needs. */
function canvasPoint(roll: Roll, x: number, y: number): { x: number; y: number } {
	const rect = roll.canvas.getBoundingClientRect();
	return { x: rect.left + x, y: rect.top + y };
}

/** The keymap's label for a command, used by the menus that show a shortcut hint. */
function shortcutLabel(command: string): string {
	const binding = COMMAND_BINDINGS[command]?.[0];
	return binding ? formatBinding(binding) : '';
}

/** The note menu the legacy canvas offered: clipboard, selection, pitch, timing and dynamics. */
function noteMenu(hasSelection: boolean): MenuItem[] {
	return [
		{ label: 'menu.edit.cut', icon: 'Scissors', shortcut: shortcutLabel('edit.cut'), disabled: !hasSelection, run: () => runCommand('edit.cut') },
		{ label: 'menu.edit.copy', icon: 'Copy', shortcut: shortcutLabel('edit.copy'), disabled: !hasSelection, run: () => runCommand('edit.copy') },
		{ label: 'menu.edit.paste', icon: 'ClipboardPaste', shortcut: shortcutLabel('edit.paste'), run: () => runCommand('edit.paste') },
		{ label: 'common.delete', icon: 'Trash2', shortcut: shortcutLabel('edit.delete'), disabled: !hasSelection, run: () => runCommand('edit.delete') },
		{ label: '', icon: null },
		{ label: 'dialog.find.selectAll', icon: 'SquareDashed', shortcut: shortcutLabel('edit.selectAll'), run: () => runCommand('edit.selectAll') },
		{ label: 'menu.edit.quantise', icon: 'Magnet', shortcut: shortcutLabel('edit.quantise'), disabled: !hasSelection, run: () => runCommand('edit.quantise') },
		{ label: 'menu.edit.transposeUp', icon: 'ArrowUp', shortcut: shortcutLabel('edit.transposeUp'), disabled: !hasSelection, run: () => runCommand('edit.transposeUp') },
		{ label: 'menu.edit.transposeDown', icon: 'ArrowDown', shortcut: shortcutLabel('edit.transposeDown'), disabled: !hasSelection, run: () => runCommand('edit.transposeDown') },
		{ label: 'menu.edit.nudgeLeft', icon: 'ArrowLeft', shortcut: shortcutLabel('edit.nudgeLeft'), disabled: !hasSelection, run: () => runCommand('edit.nudgeLeft') },
		{ label: 'menu.edit.nudgeRight', icon: 'ArrowRight', shortcut: shortcutLabel('edit.nudgeRight'), disabled: !hasSelection, run: () => runCommand('edit.nudgeRight') },
		{ label: 'menu.edit.velocityUp', icon: 'Volume2', disabled: !hasSelection, run: () => runCommand('edit.velocityUp') },
		{ label: 'menu.edit.velocityDown', icon: 'Volume1', disabled: !hasSelection, run: () => runCommand('edit.velocityDown') },
		{ label: '', icon: null },
		{ label: 'menu.edit.deleteDuplicates', icon: 'CopyX', disabled: !hasSelection, run: () => runCommand('edit.deleteDuplicates') },
	];
}

/** The track menu: the row actions the panel's right-click offered. */
function trackMenu(layer: number): MenuItem[] {
	return [
		{ label: 'track.rename', icon: 'TextCursor', run: () => {
			const name = window.prompt(t('track.namePrompt'), song.value.layers[layer]?.name ?? '');
			if (name !== null) renameLayer(layer, name);
		} },
		{ label: 'track.moveUp', icon: 'ArrowUp', run: () => moveLayer(layer, -1) },
		{ label: 'track.moveDown', icon: 'ArrowDown', run: () => moveLayer(layer, 1) },
		{ label: '', icon: null },
		{ label: 'cmd.layerDuplicate', icon: 'Copy', run: () => runCommand('layer.duplicate') },
		{ label: 'cmd.mute', icon: 'VolumeX', run: () => runCommand('layer.toggleMute') },
		{ label: '', icon: null },
		{ label: 'track.remove', icon: 'Trash2', run: () => deleteLayer(layer) },
	];
}

/** The timeline menu: the loop and region switches the legacy ruler offered. */
function timelineMenu(): MenuItem[] {
	return [
		{ label: 'transport.loop', icon: 'Repeat', run: () => runCommand('transport.toggleLoop') },
		{ label: 'transport.seekStart', icon: 'SkipBack', run: () => runCommand('transport.seekStart') },
		{ label: 'transport.seekEnd', icon: 'SkipForward', run: () => runCommand('transport.seekEnd') },
	];
}

/** Maps the document's notes onto the surface's note shape, one entry per note. */
function notesOf(source: Song): RollNote[] {
	return source.notes.map((note) => ({
		id: String(note.id),
		tick: note.tick,
		layer: note.layer,
		instrument: note.instrument,
		key: note.key,
		velocity: note.velocity,
		pan: note.pan,
		pitch: note.key,
	}));
}
