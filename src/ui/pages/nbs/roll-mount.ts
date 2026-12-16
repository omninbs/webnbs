/**
 * The seam between the track document and the derived-row canvas surface.
 *
 * Tracks are formatted into temporary display rows grouped under one panel per track, and every
 * intent the canvas reports maps back to the owning track. Each Global group owns one growth row,
 * so a blank row between tracks adds notes to the upper track; one trailing extra track row (and
 * the open tail below it) creates a new track. Track view appends growth rows, hides the canvas
 * panel, scopes every edit to the viewed track and sets the vertical axis to pitch; the document
 * never stores its rows.
 */

import { effect } from '@preact/signals';
import { t } from '@/app/i18n';
import { createRoll, type Roll, type RollNote } from '@/engine/roll/roll';
import { setRollIntents } from '@/engine/roll/interactions';
import type { RollIntents } from '@/engine/roll/interactions';
import { commit, song } from '@/app/store/document';
import { currentInstrument, currentKey, selectedNotes, setSelection } from '@/app/store/selection';
import { nbsView, scopedTrackId, setTrackView } from '@/app/store/nbsView';
import { seek } from '@/app/store/transport';
import { showRollHint } from '@/app/hint-format';
import { attachFocusSpot } from '@/app/store/hint';
import { preferences } from '@/app/store/preferences';
import { audition } from '@/app/playback';
import { watchAudioToRoll } from '@/app/store/audio';
import { soloedRows, toggleSolo } from '@/app/store/mixer';
import { attachCanvasSurface } from '@/app/surface';
import { frameSong } from '@/app/follow';
import { addLyricLane } from '@/app/store/lyrics';
import { openMenu, type MenuItem } from '@/app/store/menu';
import { openDialog, toast } from '@/app/store/ui';
import { trackDisplayName } from '@/app/track-label';
import { runCommand } from '@/app/commands';
import { COMMAND_BINDINGS, formatBinding } from '@/app/keymap';
import { addTrack, deleteTrack, moveTrack, trackReferrers } from '@/app/commands/tracks';
import { addNotesToNewTrack, addNotesToTracks, moveNotesToNewTrack, type NoteDraft, type TrackNoteDraft } from '@/app/editing/notes';
import { setActiveTrack } from '@/app/store/selection';
import { contentLength, contentStart } from '@/core/song/song';
import { TRACK_VIEW_GROW_ROWS, firstRowOf, isNewTrackRow, trackAtRow, viewSong, viewTrack, type ViewSong } from '@/core/tracks/view';
import { showHint } from '@/app/store/hint';
import { GAIN_UNITY } from '@/core/music/gain';
import { clampPan, PAN_FRONT } from '@/core/music/pan';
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
	toggleTrackPanel(): boolean;
	readonly roll: Roll;
	dispose(): void;
}

function rowTrack(view: ViewSong, row: number): number | null {
	return trackAtRow(view, row);
}

function buildView(source: Song): ViewSong {
	const state = nbsView.value;
	if (state.mode === 'track' && source.tracks.some((track) => track.id === state.trackId)) {
		return viewTrack(source, state.trackId, TRACK_VIEW_GROW_ROWS);
	}
	return viewSong(source);
}

export function mountRoll(canvas: HTMLCanvasElement): RollHandle {
	const roll: Roll = createRoll(canvas);
	let view = buildView(song.value);
	const releaseSurface = attachCanvasSurface(roll);
	const releaseHintSpot = attachFocusSpot(() => roll.focusSpot());
	setRollIntents(roll, intents(roll, () => view));
	const stopAudio = watchAudioToRoll(roll);
	const stopSettings = effect(() => {
		const current = preferences.value;
		roll.renderFpsLimit = current.frameLimit;
		roll.setTrackHighlightEnabled(current.trackHighlight);
		roll.requestFullRedraw();
	});
	const stopSolo = effect(() => roll.setSoloedLayers(soloedRows.value));
	const stopPlacement = effect(() => {
		roll.setInstrument(currentInstrument.value);
		roll.setSelectedKey(currentKey.value);
	});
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
			const collapsed = width <= 10;
			roll.setPanelCollapsed(!collapsed);
			return !collapsed;
		},
		dispose() {
			releaseHintSpot();
			stopAudio();
			stopSettings();
			stopSolo();
			stopPlacement();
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
	roll.newTrackStart = view.newTrackStart;
	roll.totalTicks = contentLength(source);
	roll.setContentStart(contentStart(source));
	roll.setTimebase(timebaseOf(source.timeSignature));
	roll.setNotesData(notesOf(view));
	roll.setClipsData(clipsOf(view));
	roll.registers = registersOf(source);
	const empty = { name: '', muted: false, solo: false, gain: GAIN_UNITY, readOnly: true };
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
			gain: group.gain,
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
		onNewTrack(layer) {
			if (!isNewTrackRow(currentView(), layer)) return;
			addTrack();
			showHint({ key: 'roll.newTrack', icon: 'Plus', label: t('cmd.addTrack'), tone: 'increase' }, 'pointer');
		},
		onAddNote(tick, layer, key) {
			const view = currentView();
			if (isNewTrackRow(view, layer)) {
				const created = addNotesToNewTrack([{ tick, instrument: currentInstrument.value, key }]);
				if (!created) return;
				setSelection(created.notes.map((note) => note.id));
				showRollHint({ kind: 'add', count: 1 }, 'pointer');
				audition(created.notes[0]);
				return;
			}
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
			const view = currentView();
			const fresh: NoteDraft[] = [];
			const entries: TrackNoteDraft[] = [];
			for (const item of notes) {
				if (isNewTrackRow(view, item.layer)) {
					fresh.push({
						tick: item.tick,
						instrument: item.instrument,
						key: item.key,
						gain: item.gain,
						pan: item.pan,
					});
					continue;
				}
				const trackId = trackForRow(item.layer);
				if (trackId === null) continue;
				setActiveTrack(trackId);
				entries.push({
					trackId,
					draft: {
						tick: item.tick,
						instrument: item.instrument,
						key: item.key,
						gain: item.gain,
						pan: item.pan,
					},
				});
			}
			const created = entries.length > 0 ? addNotesToTracks(entries) : [];
			const freshResult = fresh.length > 0 ? addNotesToNewTrack(fresh) : null;
			if (freshResult) created.push(...freshResult.notes);
			if (created.length === 0) return;
			setSelection(created.map((note) => note.id));
			showRollHint({ kind: 'add', count: created.length }, 'pointer');
			audition(created[0]);
		},
		onMoveNotes(moves) {
			const view = currentView();
			const scoped = scopedTrackId();
			const moved: { id: number; track: number; tick: number; key?: number }[] = [];
			const fresh: { id: number; tick: number; key?: number }[] = [];
			for (const move of moves) {
				const id = Number(move.id);
				const source = view.notes.find((note) => note.id === id);
				const key = move.key ?? source?.key;
				if (scoped === null && isNewTrackRow(view, move.layer)) {
					if (source) fresh.push({ id, tick: move.tick, key });
					continue;
				}
				const trackId = scoped ?? rowTrack(view, move.layer);
				if (trackId === null) continue;
				if (source && source.track === trackId && source.tick === move.tick && source.key === key) {
					continue;
				}
				moved.push({ id, track: trackId, tick: move.tick, key });
			}
			if (moved.length > 0) commit({ kind: 'move-notes', moves: moved });
			if (fresh.length > 0) moveNotesToNewTrack(fresh);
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
					patch: { pan: clampPan(change.pan) },
				})),
			);
		},
		onNotePreview(instrument, key, source) {
			audition({
				instrument,
				key,
				gain: source?.gain ?? GAIN_UNITY,
				pan: source?.pan ?? PAN_FRONT,
				detune: source?.detune ?? 0,
			});
		},
		onSetTrackGain(layer, gain) {
			const trackId = trackForRow(layer);
			if (trackId !== null) commit({ kind: 'set-tracks', tracks: tracksWith(song.value, trackId, { gain }) });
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
					tracks: tracksWith(song.value, trackId, { name: info.name, gain: info.gain, muted: info.muted }),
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
				const names = referrers.map(trackDisplayName).join(', ');
				toast(t('toast.trackReferenced', { tracks: names }), 'error');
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
		{ label: 'menu.edit.volumeUp', icon: 'Volume2', disabled: !hasSelection, run: () => runCommand('edit.volumeUp') },
		{ label: 'menu.edit.volumeDown', icon: 'Volume1', disabled: !hasSelection, run: () => runCommand('edit.volumeDown') },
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
				const track = song.value.tracks.find((item) => item.id === trackId);
				openDialog('rename-track', { trackId, name: track?.name ?? '' });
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
				const names = referrers.map(trackDisplayName).join(', ');
				toast(t('toast.trackReferenced', { tracks: names }), 'error');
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

function clipsOf(view: ViewSong) {
	return view.clips.map((clip) => {
		const source = view.tracks.find((track) => track.id === clip.source);
		return {
			id: String(clip.id),
			tick: clip.tick,
			length: clip.length,
			layer: clip.layer,
			source: clip.source,
			name: clip.name || (source ? trackDisplayName(source) : `#${clip.source}`),
		};
	});
}

function notesOf(view: ViewSong): RollNote[] {
	return view.notes.map((note) => ({
		id: String(note.id),
		tick: note.tick,
		layer: note.layer,
		instrument: note.instrument,
		key: note.key,
		gain: note.gain,
		pan: note.pan,
		pitch: note.key,
		detune: note.detune,
	}));
}
