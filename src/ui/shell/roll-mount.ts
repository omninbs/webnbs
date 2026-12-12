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
import { createRoll, type Roll, type RollNote } from '@/engine/roll/roll';
import type { RollPaintState } from '@/engine/roll/paint-notes';
import type { NoteDisplayConfig as EngineNoteDisplay } from '@/engine/roll/config';
import type { NoteDisplayConfig as AppNoteDisplay } from '@/app/store/display';
import { setRollIntents } from '@/engine/roll/interactions';
import type { NoteMove, RollIntents } from '@/engine/roll/interactions';
import { commit, song } from '@/app/store/document';
import { currentInstrument, selectedNotes, setSelection } from '@/app/store/selection';
import { seek } from '@/app/store/transport';
import { audition } from '@/app/playback';
import { watchAudioToRoll } from '@/app/store/audio';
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
import { deleteLayer, moveLayer, renameLayer } from '@/app/commands/layers';
import { contentLength, createLayer, createNote, noteAt } from '@/core/song/song';
import type { EditOp } from '@/core/edit/ops';
import type { Layer, Song } from '@/core/song/types';
import type { Tool } from '@/app/store/tool';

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
	/** Switches the surface between the NBS grid and the segment timeline. */
	setSegmentMode(on: boolean): void;
	/** The mounted surface, for the scene store to project into. */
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
	const observer = new ResizeObserver(() => {
		roll._setupCanvas();
		roll.render();
	});
	if (canvas.parentElement) observer.observe(canvas.parentElement);

	return {
		setSong(next) {
			pushSong(roll, next);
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
			else roll._stopPlayLoop();
			roll.requestRender();
		},
		setPosition(tick) {
			roll.playheadTick = tick;
			roll.totalTicks = contentLength(song.value);
			// Interpolate between ticks while playing so the playhead moves at display rate.
			roll._lastTickTime = performance.now();
			roll._tickDuration = 1000 / Math.max(0.01, song.value.tempo);
			roll.requestRender();
		},
		roll,
		toggleTrackPanel() {
			const width = roll._currentPanelWidth;
			roll.setPanelCollapsed(width > 10);
		},
		setSegmentMode(on) {
			roll.segmentsEditMode = on;
			// The legacy editor fits the segment view to ~176 ticks on first entry and keeps its own zoom.
			if (on && !roll._segZoomInit) roll.initSegmentZoomDefault(true);
			roll._fullRedrawNeeded = true;
			roll.updatePanelWidth();
			roll.requestRender();
		},
		dispose() {
			stopAudio();
			stopDisplay();
			observer.disconnect();
		},
	};
}

/** Puts a song on the surface: note list, layer count and one info row per layer. */
function pushSong(roll: Roll, source: Song): void {
	roll.trackCount = source.layers.length;
	roll.totalTicks = contentLength(source);
	roll.setNotesData(notesOf(source));
	source.layers.forEach((layer, index) => {
		roll.setTrackInfo(index, {
			name: layer.name,
			// The document calls a silenced layer `locked`; the panel calls that row muted.
			muted: layer.locked,
			solo: false,
			volume: layer.volume,
		});
	});
	pushSelection(roll, selectedNotes.value);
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
		},
		onMoveNotes(moves) {
			commit(movesOf(moves));
		},
		onDeleteNotes(ids) {
			commit({ kind: 'remove-notes', ids: ids.map(Number) });
		},
		onSelect(ids) {
			setSelection(ids.map(Number));
		},
		onSeek(tick) {
			seek(tick);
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
			commit({ kind: 'set-layers', layers: layersWith(song.value, layer, { locked: !song.value.layers[layer]?.locked }) });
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
				{ label: 'NBS 音轨', icon: 'fa-layer-group', run: addLayer },
				{ label: '歌词轨道', icon: 'fa-closed-captioning', run: () => addLyricLane(null) },
				{ label: '音频轨道', icon: 'fa-file-audio', run: () => runCommand('audio.import') },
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

/** The note menu the legacy canvas offered: clipboard, selection, pitch, timing and dynamics. */
function noteMenu(hasSelection: boolean): MenuItem[] {
	return [
		{ label: '剪切', icon: 'fa-scissors', shortcut: 'Ctrl+X', disabled: !hasSelection, run: () => runCommand('edit.cut') },
		{ label: '复制', icon: 'fa-copy', shortcut: 'Ctrl+C', disabled: !hasSelection, run: () => runCommand('edit.copy') },
		{ label: '粘贴', icon: 'fa-paste', shortcut: 'Ctrl+V', run: () => runCommand('edit.paste') },
		{ label: '删除', icon: 'fa-trash-can', shortcut: 'Delete', disabled: !hasSelection, run: () => runCommand('edit.delete') },
		{ label: '', icon: '' },
		{ label: '全选', icon: 'fa-object-group', shortcut: 'Ctrl+A', run: () => runCommand('edit.selectAll') },
		{ label: '量化', icon: 'fa-magnet', shortcut: 'Ctrl+Q', disabled: !hasSelection, run: () => runCommand('edit.quantise') },
		{ label: '音高 +1', icon: 'fa-arrow-up', shortcut: 'Ctrl+↑', disabled: !hasSelection, run: () => runCommand('edit.transposeUp') },
		{ label: '音高 -1', icon: 'fa-arrow-down', shortcut: 'Ctrl+↓', disabled: !hasSelection, run: () => runCommand('edit.transposeDown') },
		{ label: '左移', icon: 'fa-arrow-left', shortcut: 'Alt+←', disabled: !hasSelection, run: () => runCommand('edit.nudgeLeft') },
		{ label: '右移', icon: 'fa-arrow-right', shortcut: 'Alt+→', disabled: !hasSelection, run: () => runCommand('edit.nudgeRight') },
		{ label: '音量 +', icon: 'fa-volume-high', disabled: !hasSelection, run: () => runCommand('edit.velocityUp') },
		{ label: '音量 -', icon: 'fa-volume-low', disabled: !hasSelection, run: () => runCommand('edit.velocityDown') },
		{ label: '', icon: '' },
		{ label: '删除重复音符', icon: 'fa-clone', disabled: !hasSelection, run: () => runCommand('edit.deleteDuplicates') },
	];
}

/** The track menu: the row actions the panel's right-click offered. */
function trackMenu(layer: number): MenuItem[] {
	return [
		{ label: '重命名音轨', icon: 'fa-i-cursor', run: () => {
			const name = window.prompt('音轨名称', song.value.layers[layer]?.name ?? '');
			if (name !== null) renameLayer(layer, name);
		} },
		{ label: '上移', icon: 'fa-arrow-up', run: () => moveLayer(layer, -1) },
		{ label: '下移', icon: 'fa-arrow-down', run: () => moveLayer(layer, 1) },
		{ label: '', icon: '' },
		{ label: '复制音轨', icon: 'fa-copy', run: () => runCommand('layer.duplicate') },
		{ label: '静音', icon: 'fa-volume-xmark', run: () => runCommand('layer.toggleMute') },
		{ label: '', icon: '' },
		{ label: '删除音轨', icon: 'fa-trash-can', run: () => deleteLayer(layer) },
	];
}

/** The timeline menu: the loop and region switches the legacy ruler offered. */
function timelineMenu(): MenuItem[] {
	return [
		{ label: '循环播放', icon: 'fa-repeat', run: () => runCommand('transport.toggleLoop') },
		{ label: '从头播放', icon: 'fa-backward-step', run: () => runCommand('transport.seekStart') },
		{ label: '结尾定位', icon: 'fa-forward-step', run: () => runCommand('transport.seekEnd') },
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
