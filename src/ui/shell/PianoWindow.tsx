/**
 * The piano view of the shell: one segment or the whole song, as a full-area keyboard roll.
 *
 * The Preact component owns only the lifetime of the engine surface and the wiring between it and
 * the stores. The engine draws the legacy chrome and the canvas, reports gestures as plain intents,
 * and the component turns those intents into one document commit per gesture.
 *
 * The view is shown only while `viewMode` is `piano`; the status-bar tab writes that mode, and a
 * segment clip opens it through the `view.pianoWindow` commands. Closing returns to the surface the
 * view was opened from.
 */

import './piano-window.css';
import { useEffect, useRef } from 'preact/hooks';
import {
	closePianoWindow,
	openPianoWindowForSegment,
	pianoWindowLayers,
	pianoWindowRange,
	pianoWindowScope,
	pianoWindowTab,
	setPianoWindowTab,
} from '@/app/commands/piano-window';
import { t } from '@/app/i18n';
import { instrumentIconUrl, vanillaInstrumentLabel } from '@/app/i18n/instruments';
import { auditionPicked, onNoteHeard, seekTo } from '@/app/playback';
import { commit, song } from '@/app/store/document';
import { setListenFilter } from '@/app/store/mixer';
import {
	activeLayer,
	addToSelection,
	currentInstrument,
	selectedNotes,
	setActiveLayer,
	setCurrentInstrument,
	setSelection,
} from '@/app/store/selection';
import { segments } from '@/app/store/segments';
import { setTool, tool, type Tool } from '@/app/store/tool';
import { playing, position } from '@/app/store/transport';
import { viewMode } from '@/app/store/viewmode';
import {
	createPianoWindow,
	type PianoPlacement,
	type PianoWindowChoice,
	type PianoWindowHandle,
	type PianoWindowLabels,
	type PianoWindowTool,
} from '@/engine/roll/piano-window';
import { createNote, noteAt } from '@/core/song/song';
import { KEY_MAX, KEY_MIN, VANILLA_INSTRUMENT_COUNT } from '@/core/song/types';
import type { EditOp } from '@/core/edit/ops';

/** The shell's five tools collapsed onto the piano view's three pointer tools. */
function windowTool(tool: Tool): PianoWindowTool {
	if (tool === 'select' || tool === 'performance') return 'select';
	if (tool === 'eraser') return 'erase';
	return 'draw';
}

/** The inverse map, so a toolbar press in the view updates the shared tool store. */
function storeTool(tool: PianoWindowTool): Tool {
	if (tool === 'select') return 'select';
	if (tool === 'erase') return 'eraser';
	return 'default';
}

/** Every visible string of the view's chrome, resolved once per mount. */
function labels(): PianoWindowLabels {
	return {
		back: t('返回'),
		close: t('关闭'),
		title: t('钢琴窗'),
		songScope: t('整曲'),
		segmentScope: t('片段'),
		segment: t('选择片段'),
		track: t('选择轨道'),
		instrument: t('选择乐器'),
		onlyCurrent: t('只看当前乐器'),
		allInstruments: t('显示所有乐器'),
		velocity: t('力度'),
		measure: t('小节'),
		draw: t('画笔'),
		erase: t('橡皮擦'),
		select: t('选择'),
		rowShorter: t('减小行高'),
		rowTaller: t('增大行高'),
		grid: [t('1 tick'), t('1/2 小节'), t('1 小节')],
	};
}

/** Project tracks, named the way the legacy track selector named them. */
function trackChoices(): PianoWindowChoice[] {
	return song.value.layers.map((layer, index) => ({
		value: index,
		label: `${index + 1} · ${layer.name || `Layer ${index + 1}`}`,
	}));
}

/** The twenty vanilla instruments, with their localised names and sprite glyphs. */
function instrumentChoices(): PianoWindowChoice[] {
	const choices: PianoWindowChoice[] = [];
	for (let index = 0; index < VANILLA_INSTRUMENT_COUNT; index += 1) {
		choices.push({
			value: index,
			label: vanillaInstrumentLabel(index),
			icon: instrumentIconUrl(index),
		});
	}
	return choices;
}

/** Project segments plus the clip currently scoped, so the segment picker can show both. */
function segmentChoices(): PianoWindowChoice[] {
	const list = segments.value.map((segment) => ({
		value: segment.id,
		label: segment.name ? `${segment.name} · ${segment.startTick}-${segment.endTick}` : `${segment.startTick}-${segment.endTick}`,
	}));
	const scope = pianoWindowScope.value;
	if (scope && !list.some((item) => item.value === scope.id)) {
		list.unshift({ value: scope.id, label: scope.name || t('片段') });
	}
	return list;
}

export function PianoWindow() {
	return viewMode.value === 'piano' ? <PianoWindowSurface /> : null;
}

function PianoWindowSurface() {
	const handle = useRef<PianoWindowHandle | null>(null);
	useEffect(() => {
		const container = document.createElement('div');
		container.className = 'piano-window-host';
		const host = document.getElementById('main-content');
		const status = document.getElementById('status-bar');
		if (host) host.insertBefore(container, status ?? null);
		else document.body.appendChild(container);
		document.body.classList.add('view-piano');
		const instance = createPianoWindow(container, {
			song: song.value,
			selection: selectedNotes.value,
			activeLayer: activeLayer.value,
			activeInstrument: currentInstrument.value,
			playhead: position.value,
			playing: playing.value,
			tool: windowTool(tool.value),
			scope: pianoWindowTab.value,
			range: pianoWindowRange.value,
			layers: pianoWindowLayers.value,
			onlyCurrent: false,
			canSegment: canUseSegment(),
			activeSegmentId: pianoWindowScope.value?.id ?? null,
			tracks: trackChoices(),
			instruments: instrumentChoices(),
			segments: segmentChoices(),
			labels: labels(),
			onPlaceNotes(notes) {
				placeNotes(notes);
			},
			onMoveNotes(ids, deltaTick, deltaKey) {
				moveNotes(ids, deltaTick, deltaKey);
			},
			onDeleteNotes(ids) {
				if (ids.length > 0) commit({ kind: 'remove-notes', ids: [...ids] });
			},
			onSelect(ids, additive) {
				if (additive) addToSelection(ids);
				else setSelection(ids);
			},
			onSeek(tick) {
				seekTo(tick);
			},
			onPreview(instrument, key) {
				auditionPicked({ instrument, key, velocity: 100, pan: 100, detune: 0 });
			},
			onSetVelocity(ids, velocity) {
				commit({ kind: 'update-notes', ids: [...ids], patch: { velocity } });
			},
			onToolChange(next) {
				setTool(storeTool(next));
			},
			onScopeChange(next) {
				setPianoWindowTab(next);
			},
			onSegmentChange(id) {
				openPianoWindowForSegment(id);
			},
			onLayerChange(layer) {
				setActiveLayer(layer);
			},
			onInstrumentChange(instrument) {
				setCurrentInstrument(instrument);
			},
			onListenChange(filter) {
				setListenFilter(filter);
			},
			onClose() {
				closePianoWindow();
			},
		});
		handle.current = instance;
		return () => {
			instance.dispose();
			container.remove();
			document.body.classList.remove('view-piano');
			setListenFilter(null);
			handle.current = null;
		};
	}, []);

	useEffect(() => {
		handle.current?.setSong(song.value);
		handle.current?.setChoices(
			trackChoices(),
			instrumentChoices(),
			segmentChoices(),
			pianoWindowScope.value?.id ?? null,
			canUseSegment(),
		);
	}, [song.value]);

	useEffect(() => {
		handle.current?.setSelection(selectedNotes.value);
	}, [selectedNotes.value]);

	useEffect(() => {
		handle.current?.setActiveLayer(activeLayer.value);
	}, [activeLayer.value]);

	useEffect(() => {
		handle.current?.setActiveInstrument(currentInstrument.value);
	}, [currentInstrument.value]);

	useEffect(() => {
		handle.current?.setTool(windowTool(tool.value));
	}, [tool.value]);

	useEffect(() => {
		handle.current?.setPlaying(playing.value);
	}, [playing.value]);

	// Sound drives the keyboard light: every note that starts lights its row.
	useEffect(() => onNoteHeard((instrument, key, soundingMs) => handle.current?.flashNote(instrument, key, soundingMs)), []);

	useEffect(() => {
		handle.current?.setPlayhead(position.value);
	}, [position.value]);

	useEffect(() => {
		handle.current?.setScope(pianoWindowTab.value, pianoWindowRange.value, pianoWindowLayers.value);
		handle.current?.setChoices(
			trackChoices(),
			instrumentChoices(),
			segmentChoices(),
			pianoWindowScope.value?.id ?? null,
			canUseSegment(),
		);
	}, [pianoWindowScope.value, pianoWindowTab.value, segments.value]);

	return null;
}

/** The 片段 tab is usable when a clip is scoped or the project has segments. */
function canUseSegment(): boolean {
	return pianoWindowScope.value !== null || segments.value.length > 0;
}

/** Turns the draw preview into notes on the active layer, one note per tick and undo step. */
function placeNotes(placements: readonly PianoPlacement[]): void {
	const ops: EditOp[] = [];
	const ids: number[] = [];
	const ticks = new Set<number>();
	for (const placement of placements) {
		if (ticks.has(placement.tick)) continue;
		ticks.add(placement.tick);
		const note = createNote({
			tick: placement.tick,
			layer: activeLayer.value,
			instrument: currentInstrument.value,
			key: placement.key,
		});
		const occupant = noteAt(song.value, note.tick, note.layer);
		if (occupant) ops.push({ kind: 'remove-notes', ids: [occupant.id] });
		ops.push({ kind: 'add-notes', notes: [note] });
		ids.push(note.id);
	}
	if (ids.length === 0) return;
	commit(ops);
	setSelection(ids);
}

/** Moves the selection as one undo step, replacing any note the new slot would collide with. */
function moveNotes(ids: readonly number[], deltaTick: number, deltaKey: number): void {
	const moving = new Set(ids);
	const ops: EditOp[] = [];
	const removed = new Set<number>();
	const taken = new Set<string>();
	for (const id of ids) {
		const note = song.value.notes.find((item) => item.id === id);
		if (!note) continue;
		const tick = Math.max(0, note.tick + deltaTick);
		const key = Math.max(KEY_MIN, Math.min(KEY_MAX, note.key + deltaKey));
		const slot = `${tick}:${note.layer}`;
		if (taken.has(slot)) continue;
		taken.add(slot);
		const occupant = song.value.notes.find(
			(item) =>
				item.id !== id &&
				!moving.has(item.id) &&
				!removed.has(item.id) &&
				item.tick === tick &&
				item.layer === note.layer,
		);
		if (occupant) {
			ops.push({ kind: 'remove-notes', ids: [occupant.id] });
			removed.add(occupant.id);
		}
		ops.push({ kind: 'update-notes', ids: [id], patch: { tick, key } });
	}
	if (ops.length > 0) commit(ops);
}
