/**
 * The canvas host of the editor surface.
 *
 * The surface is the previous editor's piano roll: a track panel on the left, a navigation strip
 * and a ruler on top, and the note grid under them, all painted on one canvas by `engine/roll`.
 * This component owns only the element and the lifetime of that surface; it feeds it the document,
 * the selection, the transport and the tool, and receives the intents a gesture produces.
 *
 * The engine is intentionally not mounted from a store subscriber: a surface repaints itself when
 * its host invalidates it, and the host invalidates on the signals the surface reads.
 */

import { useEffect, useRef } from 'preact/hooks';
import { t } from '@/app/i18n';
import { song } from '@/app/store/document';
import { activeLayer, selectedNotes } from '@/app/store/selection';
import { playing, position } from '@/app/store/transport';
import { tool } from '@/app/store/tool';
import { Icon } from '@/ui/primitives';
import { mountRoll, type RollHandle } from './roll-mount';

export function PianoRollView() {
	const canvas = useRef<HTMLCanvasElement>(null);
	const handle = useRef<RollHandle | null>(null);

	useEffect(() => {
		if (!canvas.current) return;
		handle.current = mountRoll(canvas.current);
		return () => {
			handle.current?.dispose();
		};
	}, []);

	useEffect(() => {
		handle.current?.setSong(song.value);
	}, [song.value]);

	useEffect(() => {
		handle.current?.setSelection(selectedNotes.value);
	}, [selectedNotes.value]);

	useEffect(() => {
		handle.current?.setActiveLayer(activeLayer.value);
	}, [activeLayer.value]);

	useEffect(() => {
		handle.current?.setTool(tool.value);
	}, [tool.value]);

	useEffect(() => {
		handle.current?.setPlaying(playing.value);
	}, [playing.value]);

	useEffect(() => {
		handle.current?.setPosition(position.value);
	}, [position.value]);

	return (
		<>
			<button
				class="track-panel-toggle"
				id="track-panel-toggle"
				title={t('perf.toggleTrackPanel')}
				aria-label={t('perf.toggleTrackPanel')}
				onClick={() => handle.current?.toggleTrackPanel()}
			>
				<Icon name="ChevronLeft" />
			</button>
			<canvas id="piano-roll" ref={canvas} style="display:block;width:100%;height:100%" />
		</>
	);
}
