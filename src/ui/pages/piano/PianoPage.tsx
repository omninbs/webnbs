/**
 * The piano page: a full-area keyboard roll of the song.
 *
 * The page owns only the lifetime of the engine surface and the wiring between it and the stores.
 * The engine draws the legacy chrome and the canvas, reports gestures as plain intents, and this
 * component turns those intents into one document commit per gesture.
 *
 * The host element belongs to the page rather than to the document body: a page that mounts and
 * unmounts with the rail must not leave a stage behind, so the surface is built into a ref and
 * disposed with it.
 */

import './piano-window.css';
import { render } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { IconName } from '@/app/icons';
import { closePianoWindow } from '@/app/commands/piano-window';
import { t } from '@/app/i18n';
import { showRollHint } from '@/app/hint-format';
import { attachFocusSpot } from '@/app/store/hint';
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
import { setTool, tool, type Tool } from '@/app/store/tool';
import { playing, position } from '@/app/store/transport';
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
import { Icon } from '@/ui/primitives';

/** Draws the glyphs the engine's chrome named, which is the shell's side of the icon contract. */
function fillChromeIcons(root: HTMLElement): void {
	for (const slot of root.querySelectorAll<HTMLElement>('[data-icon]')) {
		render(<Icon name={slot.dataset.icon as IconName} />, slot);
	}
}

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
		back: t('piano.back'),
		close: t('common.close'),
		title: t('rail.piano'),
		track: t('piano.selectTracks'),
		instrument: t('nbs.selectInstrument'),
		onlyCurrent: t('piano.onlyCurrentInstrument'),
		allInstruments: t('piano.showAllInstruments'),
		velocity: t('piano.velocity'),
		measure: t('piano.bar'),
		draw: t('tool.brush'),
		erase: t('tool.eraser'),
		select: t('piano.select'),
		rowShorter: t('piano.smallerRows'),
		rowTaller: t('piano.tallerRows'),
		grid: [t('grid.oneTick'), t('grid.halfBar'), t('grid.oneBar')],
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

export function PianoPage() {
	const host = useRef<HTMLDivElement>(null);
	const handle = useRef<PianoWindowHandle | null>(null);

	useEffect(() => {
		if (!host.current) return;
		document.body.classList.add('view-piano');
		const instance = createPianoWindow(host.current, {
			song: song.value,
			selection: selectedNotes.value,
			activeLayer: activeLayer.value,
			activeInstrument: currentInstrument.value,
			playhead: position.value,
			playing: playing.value,
			tool: windowTool(tool.value),
			onlyCurrent: false,
			tracks: trackChoices(),
			instruments: instrumentChoices(),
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
			onHint(hint, source, spot) {
				showRollHint(hint, source, spot);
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
			onLayerChange(layer) {
				setActiveLayer(layer);
			},
			onInstrumentChange(instrument) {
				setCurrentInstrument(instrument);
			},
			onListenChange(filter) {
				setListenFilter({ instrument: filter.instrument, layers: null });
			},
			onClose() {
				// Both the back arrow and the close button leave the page; the rail is the other door.
				closePianoWindow();
			},
		});
		const releaseHintSpot = attachFocusSpot(() => instance.focusSpot());
		handle.current = instance;
		fillChromeIcons(host.current);
		return () => {
			releaseHintSpot();
			instance.dispose();
			document.body.classList.remove('view-piano');
			setListenFilter(null);
			handle.current = null;
		};
	}, []);

	useEffect(() => {
		handle.current?.setSong(song.value);
		handle.current?.setChoices(trackChoices(), instrumentChoices());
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
	useEffect(
		() =>
			onNoteHeard((instrument, key, soundingMs) =>
				handle.current?.flashNote(instrument, key, soundingMs),
			),
		[],
	);

	useEffect(() => {
		handle.current?.setPlayhead(position.value);
	}, [position.value]);

	return (
		<div class="page page-piano" data-page="piano">
			<div class="piano-window-host" id="piano-window-host" ref={host} />
		</div>
	);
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
		const tick = note.tick + deltaTick;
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
