/**
 * The shared pitch-roll surface: one engine, two hosts.
 *
 * The piano page previews Global view read-only and edits the selected track when `nbsView` names
 * one. The NBS track view mounts the same surface embedded beside the track settings. All state is
 * read from stores and pushed into the engine; every intent commits through the document store.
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
import { song } from '@/app/store/document';
import { addNotesToTrack, deleteNotes as deleteTrackNotes, moveNotes as moveTrackNotes, setNoteFields } from '@/app/editing/notes';
import { setListenFilter } from '@/app/store/mixer';
import { nbsView, scopedTrackId, setGlobalView, setTrackView } from '@/app/store/nbsView';
import {
	activeTrack,
	addToSelection,
	currentInstrument,
	selectedNotes,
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
import { firstRowOf, viewSong, viewTrack, type ViewSong } from '@/core/tracks/view';
import { VANILLA_INSTRUMENT_COUNT } from '@/core/song/types';
import { Icon } from '@/ui/primitives';

export type PianoSurfaceVariant = 'page' | 'track';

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
function labels(variant: PianoSurfaceVariant): PianoWindowLabels {
	return {
		back: t('piano.back'),
		close: t('common.close'),
		title: variant === 'track' ? t('nbs.trackView') : t('rail.piano'),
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

interface SurfaceState {
	view: ViewSong;
	trackId: number | null;
	readOnly: boolean;
}

function surfaceState(): SurfaceState {
	const current = song.value;
	const state = nbsView.value;
	if (state.mode === 'track') {
		const track = current.tracks.find((item) => item.id === state.trackId);
		if (track) return { view: viewTrack(current, track.id), trackId: track.id, readOnly: false };
	}
	return { view: viewSong(current), trackId: null, readOnly: true };
}

/** One picker entry per visible track, addressed by its first derived row. */
function trackChoices(view: ViewSong): PianoWindowChoice[] {
	const seen = new Set<number>();
	const choices: PianoWindowChoice[] = [];
	for (const layer of view.layers) {
		if (layer.separator || seen.has(layer.track)) continue;
		seen.add(layer.track);
		choices.push({ value: layer.id, label: layer.name || `Track ${layer.track}` });
	}
	return choices;
}

function activeRow(view: ViewSong, trackId: number | null): number {
	return firstRowOf(view, trackId ?? activeTrack.value);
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

export function PianoSurface({ variant }: { variant: PianoSurfaceVariant }) {
	const host = useRef<HTMLDivElement>(null);
	const handle = useRef<PianoWindowHandle | null>(null);
	const listenInstrument = useRef<number | null>(null);

	useEffect(() => {
		if (!host.current) return;
		if (variant === 'page') document.body.classList.add('view-piano');
		const initial = surfaceState();
		const instance = createPianoWindow(host.current, {
			song: initial.view,
			selection: selectedNotes.value,
			activeLayer: activeRow(initial.view, initial.trackId),
			activeInstrument: currentInstrument.value,
			playhead: position.value,
			playing: playing.value,
			tool: windowTool(tool.value),
			onlyCurrent: false,
			readOnly: initial.readOnly,
			tracks: trackChoices(initial.view),
			instruments: instrumentChoices(),
			labels: labels(variant),
			onPlaceNotes(notes) {
				placeNotes(notes);
			},
			onMoveNotes(ids, deltaTick, deltaKey) {
				const trackId = viewTrackId();
				if (trackId !== null) moveTrackNotes(ids, deltaTick, deltaKey, trackId);
			},
			onDeleteNotes(ids) {
				const trackId = viewTrackId();
				if (trackId !== null) deleteTrackNotes(ids, trackId);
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
			onPreview(sound) {
				auditionPicked(sound);
			},
			onSetVelocity(ids, velocity) {
				const trackId = viewTrackId();
				if (trackId !== null) setNoteFields(ids, { velocity }, trackId);
			},
			onToolChange(next) {
				setTool(storeTool(next));
			},
			onLayerChange(layer) {
				const view = surfaceState().view;
				const picked = view.layers[layer];
				if (picked && !picked.separator) setTrackView(picked.track);
			},
			onInstrumentChange(instrument) {
				setCurrentInstrument(instrument);
			},
			onListenChange(filter) {
				listenInstrument.current = filter.instrument;
				applyListenFilter(filter.instrument);
			},
			onClose() {
				if (variant === 'track') setGlobalView();
				else closePianoWindow();
			},
		});
		const releaseHintSpot = attachFocusSpot(() => instance.focusSpot());
		handle.current = instance;
		fillChromeIcons(host.current);
		applyListenFilter(listenInstrument.current);
		return () => {
			releaseHintSpot();
			instance.dispose();
			if (variant === 'page') document.body.classList.remove('view-piano');
			setListenFilter(null);
			handle.current = null;
		};
	}, [variant]);

	useEffect(() => {
		const state = surfaceState();
		handle.current?.setSong(state.view);
		handle.current?.setChoices(trackChoices(state.view), instrumentChoices());
		handle.current?.setReadOnly(state.readOnly);
		handle.current?.setActiveLayer(activeRow(state.view, state.trackId));
		applyListenFilter(listenInstrument.current);
	}, [song.value, nbsView.value]);

	useEffect(() => {
		handle.current?.setSelection(selectedNotes.value);
	}, [selectedNotes.value]);

	useEffect(() => {
		handle.current?.setActiveLayer(activeRow(surfaceState().view, surfaceState().trackId));
	}, [activeTrack.value, song.value, nbsView.value]);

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

	return <div class="piano-window-host" id={variant === 'page' ? 'piano-window-host' : 'track-window-host'} ref={host} />;
}

/** Reports the audible slice to the mixer; a track view hears only its track. */
function applyListenFilter(instrument: number | null): void {
	const state = nbsView.value;
	setListenFilter({
		instrument,
		tracks: state.mode === 'track' ? [state.trackId] : null,
	});
}

/** The editable track in the current view state, or null for Global preview. */
function viewTrackId(): number | null {
	return scopedTrackId();
}

/** Turns the draw preview into notes on the viewed track; the track multiset never replaces a note. */
function placeNotes(placements: readonly PianoPlacement[]): void {
	const trackId = viewTrackId();
	if (trackId === null) return;
	const seen = new Set<string>();
	const drafts: { tick: number; key: number; instrument: number }[] = [];
	for (const placement of placements) {
		const cell = `${placement.tick}:${placement.key}`;
		if (seen.has(cell)) continue;
		seen.add(cell);
		drafts.push({ tick: placement.tick, key: placement.key, instrument: currentInstrument.value });
	}
	const created = addNotesToTrack(trackId, drafts);
	if (created.length === 0) return;
	setSelection(created.map((note) => note.id));
	auditionPicked(created[0]);
}
