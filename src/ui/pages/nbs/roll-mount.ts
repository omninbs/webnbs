/**
 * The seam between the track document and the derived-row canvas surface.
 *
 * Tracks are formatted into temporary display rows grouped under one panel per track, and every
 * intent the canvas reports maps back to the owning track. Both views append growth rows to the
 * editable group (the last Global group or the whole Track view), so any visible row is a placement
 * target; Track view hides the canvas panel, scopes every edit to the viewed track and sets the
 * vertical axis to pitch; the document never stores its rows.
 */

import { effect } from '@preact/signals';
import { t } from '@/app/i18n';
import { createRoll, type Roll, type RollNote } from '@/engine/roll/roll';
import type { RollPaintState } from '@/engine/roll/paint-notes';
import type { NoteDisplayConfig as EngineNoteDisplay } from '@/engine/roll/config';
import type { NoteDisplayConfig as AppNoteDisplay } from '@/app/store/display';
import { setRollIntents } from '@/engine/roll/interactions';
import type { RollIntents } from '@/engine/roll/interactions';
import { commit, song } from '@/app/store/document';
import { currentInstrument, selectedNotes, setSelection } from '@/app/store/selection';
import { nbsView, scopedTrackId, setTrackView } from '@/app/store/nbsView';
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
import { toast } from '@/app/store/ui';
import { runCommand } from '@/app/commands';
import { COMMAND_BINDINGS, formatBinding } from '@/app/keymap';
import { addTrack, deleteTrack, moveTrack, renameTrack, trackReferrers } from '@/app/commands/tracks';
import { addNotesToTracks } from '@/app/editing/notes';
import { setActiveTrack } from '@/app/store/selection';
import { contentLength, contentStart } from '@/core/song/song';
import { TRACK_VIEW_GROW_ROWS, firstRowOf, trackAtRow, viewSong, viewTrack, type ViewSong } from '@/core/tracks/view';
import type { Song } from '@/core/song/types';
import type { Tool } from '@/app/store/tool';
import { registersOf } from '@/core/music/register';
import { timebaseOf } from '@/core/music';

/** What the host may tell a mounted surface. */
export interface RollHandle {
	setSong(song: Song): void;
	setSelection(ids: ReadonlySet<number>): void;
	setActiveTrack(trackId: number): void;
	setTool(tool: Tool): void;
	setPlaying(playing: boolean): void;
	setPosition(tick: number): void;
	toggleTrackPanel(): void;
	readonly roll: Roll;
	dispose(): void;
}

function displayConfig(source: AppNoteDisplay): EngineNoteDisplay {
	return { ...source, v: source.version } as unknown as EngineNoteDisplay;
}

function rowTrack(view: ViewSong, row: number, fromRow?: number): number | null {
	return trackAtRow(view, row, fromRow);
}

function buildView(source: Song): ViewSong {
	const state = nbsView.value;
	if (state.mode === 'track' && source.tracks.some((track) => track.id === state.trackId)) {
		return viewTrack(source, state.trackId, TRACK_VIEW_GROW_ROWS);
	}
	return viewSong(source, false, true, TRACK_VIEW_GROW_ROWS);
}

export function mountRoll(canvas: HTMLCanvasElement): RollHandle {
	const roll: Roll = createRoll(canvas);
	let view = buildView(song.value);
	const releaseSurface = attachCanvasSurface(roll);
	const releaseHintSpot = attachFocusSpot(() => roll.focusSpot());
	setRollIntents(roll, intents(roll, () => view));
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
		roll.setTrackHighlightEnabled(preferences.value.trackHighlight);
		roll.requestFullRedraw();
	});
	const stopTimeline = effect(() => {
		roll.setTimelineBarHeight(timelineHeight.value);
		roll.setTimelinePosition(timelinePosition.value);
		roll.setTimelineMapMode(timelineMapMode.value);
	});
	const stopSolo = effect(() => roll.setSoloedLayers(soloedRows.value));
	let framed = false;
	const observer = new ResizeObserver(() => {
		roll._setupCanvas();
		if (!framed && roll.size().width > 1) {
			framed = true;
			frameSong();
		}
		roll.render();
	});
	if (canvas.parentElement) observer.observe(canvas.parentElement);

	return {
		setSong(next) {
			view = buildView(next);
			pushSong(roll, next, view);
			roll.setSoloedLayers(soloedRows.value);
			roll.requestFullRedraw();
		},
		setSelection(ids) {
			pushSelection(roll, ids);
		},
		setActiveTrack(trackId) {
			roll._highlightLayer = firstRowOf(view, trackId);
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

/** Puts the derived track groups and their rows on the surface. */
function pushSong(roll: Roll, source: Song, view: ViewSong): void {
	const trackMode = nbsView.value.mode === 'track';
	roll.setPanelVisible(!trackMode);
	roll.verticalAxis = trackMode ? 'pitch' : 'track';
	roll.trackCount = view.rows.length;
	roll.totalTicks = contentLength(source);
	roll.setContentStart(contentStart(source));
	roll.setTimebase(timebaseOf(source.timeSignature));
	roll.setNotesData(notesOf(view));
	roll.registers = registersOf(source);
	const empty = { name: '', muted: false, solo: false, volume: 0, readOnly: true };
	for (const row of view.rows) roll.setTrackInfo(row.id, { ...empty });
	roll.setPanelLabels(view.groups.map((group) => ({
		track: group.track,
		row: group.firstRow,
		rows: group.rowCount,
		name: group.name,
		muted: group.locked,
	})));
	for (const group of view.groups) {
		const solo = roll.getTrackInfo(group.firstRow).solo;
		const base = {
			name: group.name,
			muted: group.locked,
			solo,
			volume: group.volume,
		};
		for (let offset = 0; offset < group.rowCount; offset++) {
			const row = group.firstRow + offset;
			roll.setTrackInfo(row, offset === 0
				? { ...base, span: group.rowCount }
				: { ...base, readOnly: true, continuation: true });
		}
	}
	pushSelection(roll, selectedNotes.value);
	roll.updatePanelWidth();
}

function pushSelection(roll: Roll, ids: ReadonlySet<number>): void {
	const record: Record<string, boolean> = {};
	for (const id of ids) record[String(id)] = true;
	roll.selectedNotes = record;
	roll.requestRender();
}

/** The edit intents a gesture may report, expressed as track document operations. */
function intents(roll: Roll, currentView: () => ViewSong): RollIntents {
	const trackForRow = (row: number): number | null => {
		const scoped = scopedTrackId();
		if (scoped !== null) return scoped;
		return rowTrack(currentView(), row);
	};
	return {
		onAddNote(tick, layer, key) {
			const trackId = trackForRow(layer);
			if (trackId === null) return;
			setActiveTrack(trackId);
			const [note] = addNotesToTracks([{
				trackId,
				draft: { tick, instrument: currentInstrument.value, key },
			}]);
			if (!note) return;
			setSelection([note.id]);
			showRollHint({ kind: 'add', count: 1 }, 'pointer');
			audition(note);
		},
		onAddNotes(notes) {
			const entries = notes.flatMap((item) => {
				const trackId = trackForRow(item.layer);
				if (trackId === null) return [];
				setActiveTrack(trackId);
				return [{
					trackId,
					draft: {
						tick: item.tick,
						instrument: item.instrument,
						key: item.key,
						velocity: item.velocity,
						pan: item.pan,
					},
				}];
			});
			const created = addNotesToTracks(entries);
			if (created.length === 0) return;
			setSelection(created.map((note) => note.id));
			showRollHint({ kind: 'add', count: created.length }, 'pointer');
			audition(created[0]);
		},
		onMoveNotes(moves) {
			const view = currentView();
			const scoped = scopedTrackId();
			const ops = moves.flatMap((move) => {
				const id = Number(move.id);
				const source = view.notes.find((note) => note.id === id);
				const trackId = scoped ?? rowTrack(view, move.layer, source?.layer);
				if (trackId === null) return [];
				const key = move.key ?? source?.key;
				if (source && source.track === trackId && source.tick === move.tick && source.key === key) {
					return [];
				}
				return [{ kind: 'move-notes' as const, moves: [{ id, track: trackId, tick: move.tick, key }] }];
			});
			if (ops.length > 0) commit(ops);
		},
		onDeleteNotes(ids) {
			commit({ kind: 'remove-notes', ids: ids.map(Number) });
			if (ids.length > 0) showRollHint({ kind: 'delete', count: ids.length }, 'pointer');
		},
		onSelect(ids) {
			setSelection(ids.map(Number));
			const chosen = new Set(ids);
			const trackId = currentView().notes.find((note) => chosen.has(String(note.id)))?.track;
			if (trackId !== undefined) setActiveTrack(trackId);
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
		onNotePreview(instrument, key, source) {
			audition({
				instrument,
				key,
				velocity: source?.velocity ?? 100,
				pan: source?.pan ?? 100,
				detune: source?.detune ?? 0,
			});
		},
		onSetTrackVolume(layer, volume) {
			const trackId = trackForRow(layer);
			if (trackId !== null) commit({ kind: 'set-tracks', tracks: tracksWith(song.value, trackId, { volume }) });
		},
		onTrackRename(layer, name) {
			const trackId = trackForRow(layer);
			if (trackId !== null) commit({ kind: 'set-tracks', tracks: tracksWith(song.value, trackId, { name }) });
		},
		onTrackChanged(layer, info) {
			const trackId = trackForRow(layer);
			if (trackId !== null) {
				commit({
					kind: 'set-tracks',
					tracks: tracksWith(song.value, trackId, { name: info.name, volume: info.volume, muted: info.muted }),
				});
			}
		},
		onSelectAllInLayer(layer) {
			const trackId = trackForRow(layer);
			if (trackId === null) return;
			const track = song.value.tracks.find((item) => item.id === trackId);
			if (!track) return;
			setSelection(track.notes.map((note) => note.id));
			showRollHint({ kind: 'select', count: track.notes.length }, 'pointer');
		},
		onToggleSolo(layer) {
			const trackId = trackForRow(layer);
			if (trackId !== null) toggleSolo(trackId);
		},
		onDeleteTrack(layer) {
			const trackId = trackForRow(layer);
			if (trackId === null) return;
			if (deleteTrack(trackId)) return;
			const referrers = trackReferrers(trackId);
			if (referrers.length > 0) {
				const names = referrers.map((track) => track.name || `Track ${track.id}`).join(', ');
				toast(t('toast.trackReferenced', { tracks: names }), 'error');
			} else {
				toast(t('toast.lastTrack'), 'error');
			}
		},
		onReorderTrack(from, to) {
			const view = currentView();
			const fromId = rowTrack(view, from);
			const toId = rowTrack(view, to);
			if (fromId === null || toId === null) return;
			const fromIndex = song.value.tracks.findIndex((track) => track.id === fromId);
			const toIndex = song.value.tracks.findIndex((track) => track.id === toId);
			if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
			const tracks = [...song.value.tracks];
			const [moved] = tracks.splice(fromIndex, 1);
			tracks.splice(toIndex, 0, moved);
			commit({ kind: 'set-tracks', tracks });
		},
		ticksPerSecond: () => song.value.tempo,
		onContextMenu(x, y, ids) {
			if (ids.length > 0) setSelection(ids.map(Number));
			roll.requestRender();
			const at = canvasPoint(roll, x, y);
			openMenu(at.x, at.y, noteMenu(ids.length > 0));
		},
		onTrackContextMenu(layer, clientX, clientY) {
			const trackId = trackForRow(layer);
			if (trackId !== null) openMenu(clientX, clientY, trackMenu(trackId));
		},
		onOpenTrack(layer) {
			const trackId = trackForRow(layer);
			if (trackId === null) return;
			setActiveTrack(trackId);
			setTrackView(trackId);
		},
		onTimelineContextMenu(clientX, clientY) {
			openMenu(clientX, clientY, timelineMenu());
		},
		onAddTrackMenu(clientX, clientY) {
			openMenu(clientX, clientY, [
				{ label: 'track.nbs', icon: 'Layers', run: () => addTrack() },
				{ label: 'dialog.lyricLane', icon: 'Captions', run: () => addLyricLane(null) },
				{ label: 'dialog.audioLane', icon: 'FileAudio', run: () => runCommand('audio.import') },
			]);
		},
	};
}

function tracksWith(source: Song, trackId: number, patch: Partial<Song['tracks'][number]>): Song['tracks'] {
	return source.tracks.map((track) => (track.id === trackId ? { ...track, ...patch } : track));
}

function canvasPoint(roll: Roll, x: number, y: number): { x: number; y: number } {
	const rect = roll.canvas.getBoundingClientRect();
	return { x: rect.left + x, y: rect.top + y };
}

function shortcutLabel(command: string): string {
	const binding = COMMAND_BINDINGS[command]?.[0];
	return binding ? formatBinding(binding) : '';
}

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

function trackMenu(trackId: number): MenuItem[] {
	return [
		{
			label: 'track.rename',
			icon: 'TextCursor',
			run: () => {
				const name = window.prompt(t('track.namePrompt'), song.value.tracks.find((track) => track.id === trackId)?.name ?? '');
				if (name !== null) renameTrack(trackId, name);
			},
		},
		{
			label: 'track.moveUp',
			icon: 'ArrowUp',
			run: () => moveTrack(song.value.tracks.findIndex((track) => track.id === trackId), -1),
		},
		{
			label: 'track.moveDown',
			icon: 'ArrowDown',
			run: () => moveTrack(song.value.tracks.findIndex((track) => track.id === trackId), 1),
		},
		{ label: '', icon: null },
		{ label: 'cmd.layerDuplicate', icon: 'Copy', run: () => {
			setActiveTrack(trackId);
			runCommand('layer.duplicate');
		} },
		{ label: 'cmd.mute', icon: 'VolumeX', run: () => {
			setActiveTrack(trackId);
			runCommand('layer.toggleMute');
		} },
		{ label: 'cmd.toggleExposed', icon: 'Layers', run: () => {
			setActiveTrack(trackId);
			runCommand('layer.toggleExposed');
		} },
		{ label: '', icon: null },
		{ label: 'track.remove', icon: 'Trash2', run: () => {
			if (deleteTrack(trackId)) return;
			const referrers = trackReferrers(trackId);
			if (referrers.length > 0) {
				const names = referrers.map((track) => track.name || `Track ${track.id}`).join(', ');
				toast(t('toast.trackReferenced', { tracks: names }), 'error');
			} else {
				toast(t('toast.lastTrack'), 'error');
			}
		} },
	];
}

function timelineMenu(): MenuItem[] {
	return [
		{ label: 'transport.loop', icon: 'Repeat', run: () => runCommand('transport.toggleLoop') },
		{ label: 'transport.seekStart', icon: 'SkipBack', run: () => runCommand('transport.seekStart') },
		{ label: 'transport.seekEnd', icon: 'SkipForward', run: () => runCommand('transport.seekEnd') },
	];
}

function notesOf(view: ViewSong): RollNote[] {
	return view.notes.map((note) => ({
		id: String(note.id),
		tick: note.tick,
		layer: note.layer,
		instrument: note.instrument,
		key: note.key,
		velocity: note.velocity,
		pan: note.pan,
		pitch: note.key,
		detune: note.detune,
	}));
}
