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
import { song } from '@/app/store/document';
import { activeLayer, selectedNotes } from '@/app/store/selection';
import { playing, position } from '@/app/store/transport';
import { tool } from '@/app/store/tool';
import { viewMode } from '@/app/store/viewmode';
import { attachSegmentSurface, enterSegments, exitSegments } from '@/app/segments-scene';
import { mountRoll, type RollHandle } from './roll-mount';

export function PianoRollView() {
	const canvas = useRef<HTMLCanvasElement>(null);
	const handle = useRef<RollHandle | null>(null);

	useEffect(() => {
		if (!canvas.current) return;
		handle.current = mountRoll(canvas.current);
		attachSegmentSurface(handle.current.roll);
		return () => {
			attachSegmentSurface(null);
			handle.current?.dispose();
		};
	}, []);

	// The 片段 view is a mode of the same canvas: the scene is built on entry and composed on exit.
	useEffect(() => {
		const segments = viewMode.value === 'segment';
		handle.current?.setSegmentMode(segments);
		if (segments) enterSegments();
		else exitSegments();
	}, [viewMode.value]);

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
				title="折叠音轨列表"
				aria-label="折叠音轨列表"
				onClick={() => handle.current?.toggleTrackPanel()}
			>
				<i class="fa-solid fa-chevron-left" />
			</button>
			<canvas id="piano-roll" ref={canvas} style="display:block;width:100%;height:100%" />
		</>
	);
}
