/**
 * Track view settings: identity, mix, visibility and the clip list of one track.
 *
 * The panel edits the document through `set-tracks`, `add-clips` and `remove-clips` so every change
 * is one reversible step. It lists only legal clip sources from the dependency model and refuses a
 * referenced delete with the referrers named.
 */

import { useEffect, useState } from 'preact/hooks';
import { commit, song } from '@/app/store/document';
import { setGlobalView, setTrackView } from '@/app/store/nbsView';
import { t } from '@/app/i18n';
import { deleteTrack } from '@/app/commands/tracks';
import { createClip } from '@/core/song/song';
import { extentOf } from '@/core/tracks/extent';
import { legalClipSources, referrersOf } from '@/core/tracks/dependency';
import type { Track } from '@/core/song/types';
import { Button, Checkbox, Icon, NumberField, Panel, Select, TextField } from '@/ui/primitives';
import { toast } from '@/app/store/ui';

function trackLabel(track: Track): string {
	return track.name.trim() || `Track ${track.id}`;
}

function patchTrack(source: Track[], id: number, patch: Partial<Track>): Track[] {
	return source.map((track) => (track.id === id ? { ...track, ...patch } : track));
}

export function TrackSettingsPanel({ trackId }: { trackId: number }) {
	const current = song.value.tracks.find((track) => track.id === trackId);
	const [name, setName] = useState(current?.name ?? '');
	const [clipTick, setClipTick] = useState(0);
	const [sourceId, setSourceId] = useState('');
	const track = current;

	useEffect(() => {
		setName(track?.name ?? '');
	}, [trackId, track?.name]);

	useEffect(() => {
		const sources = legalClipSources(song.value, trackId);
		if (!sources.some((source) => String(source.id) === sourceId)) {
			setSourceId(sources[0] ? String(sources[0].id) : '');
		}
	}, [trackId, song.value]);

	if (!track) return null;
	const active = track;

	const sources = legalClipSources(song.value, trackId);
	const referrers = referrersOf(song.value, trackId);
	const clips = active.clips;

	function commitTrack(patch: Partial<Track>): void {
		commit({ kind: 'set-tracks', tracks: patchTrack(song.value.tracks, trackId, patch) });
	}

	function commitName(): void {
		if (name !== active.name) commitTrack({ name });
	}

	function removeTrack(): void {
		if (referrers.length > 0) {
			const names = referrers.map(trackLabel).join(', ');
			toast(t('toast.trackReferenced', { tracks: names }), 'error');
			return;
		}
		if (!deleteTrack(trackId)) toast(t('toast.lastTrack'), 'error');
	}

	function addClip(): void {
		const source = sources.find((item) => String(item.id) === sourceId);
		if (!source) {
			toast(t('hint.blocked'), 'error');
			return;
		}
		try {
			commit({
				kind: 'add-clips',
				track: trackId,
				clips: [createClip(source.id, Math.round(clipTick))],
			});
		} catch {
			toast(t('hint.blocked'), 'error');
		}
	}

	return (
		<aside class="track-settings-panel" id="track-settings-panel" aria-label={t('track.settings')}>
			<Panel title={t('track.settings')} collapsible={false}>
				<div class="track-settings-body">
					<button
						type="button"
						class="track-view-link"
						id="btn-back-global"
						onClick={() => setGlobalView()}
					>
						<Icon name="ChevronLeft" />
						<span>{t('nbs.viewGlobal')}</span>
					</button>
					<TextField
						label={t('track.namePrompt')}
						value={name}
						onChange={setName}
						onBlur={commitName}
						onKeyDown={(event) => {
							if (event.key !== 'Enter') return;
							event.preventDefault();
							commitName();
							(event.currentTarget as HTMLInputElement).blur();
						}}
					/>
					<NumberField
						label={t('track.volume')}
						value={active.volume}
						min={0}
						max={100}
						step={1}
						suffix="%"
						onChange={(volume) => commitTrack({ volume })}
					/>
					<NumberField
						label={t('track.pan')}
						value={active.pan}
						min={0}
						max={200}
						step={1}
						onChange={(pan) => commitTrack({ pan })}
					/>
					<div class="track-settings-checks">
						<Checkbox
							label={t('track.mute')}
							checked={active.muted}
							onChange={(muted) => commitTrack({ muted })}
						/>
						<Checkbox
							label={t('track.exposed')}
							checked={active.exposed}
							onChange={(exposed) => commitTrack({ exposed })}
						/>
					</div>
					<Button variant="danger" size="sm" icon={<Icon name="Trash2" />} onClick={removeTrack}>
						{t('track.remove')}
					</Button>
				</div>
			</Panel>
			<Panel title={t('track.clips')} collapsible={true}>
				<div class="track-settings-body">
					<Select
						ariaLabel={t('track.clipSource')}
						value={sourceId}
						options={sources.map((source) => ({ value: String(source.id), label: trackLabel(source) }))}
						onChange={setSourceId}
						disabled={sources.length === 0}
						placeholder={t('track.noClips')}
					/>
					<div class="track-settings-row">
						<NumberField
							label={t('track.clipTick')}
							value={clipTick}
							step={1}
							onChange={setClipTick}
						/>
						<Button size="sm" variant="primary" icon={<Icon name="Plus" />} disabled={sources.length === 0} onClick={addClip}>
							{t('track.addClip')}
						</Button>
					</div>
					{clips.length === 0 ? (
						<span class="track-settings-empty">{t('track.noClips')}</span>
					) : (
						<ul class="track-clip-list">
							{clips.map((clip) => {
								const source = song.value.tracks.find((item) => item.id === clip.source);
								const extent = source ? extentOf(song.value, source.id) : null;
								const length = extent ? Math.max(1, extent.end - extent.start) : 0;
								return (
									<li class="track-clip-item" key={clip.id}>
										<button
											type="button"
											class="track-clip-source"
											title={source ? trackLabel(source) : ''}
											onClick={() => source && setTrackView(source.id)}
										>
											{source ? trackLabel(source) : `#${clip.source}`}
										</button>
										<span class="track-clip-meta">
											{`${clip.tick} · ${length} ${t('hint.tickUnit')}`}
										</span>
										<Button
											size="sm"
											variant="ghost"
											icon={<Icon name="X" />}
											title={t('common.delete')}
											onClick={() => commit({ kind: 'remove-clips', ids: [clip.id] })}
										/>
									</li>
								);
							})}
						</ul>
					)}
				</div>
			</Panel>
		</aside>
	);
}
