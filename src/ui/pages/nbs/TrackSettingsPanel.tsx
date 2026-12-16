/**
 * Track view settings: identity, mix, visibility and the clip list of one track.
 *
 * The panel edits the document through `set-tracks`, `add-clips` and `remove-clips` so every change
 * is one reversible step. It lists only legal clip sources from the dependency model and refuses a
 * referenced delete with the referrers named. Controls use the shared primitive set.
 */

import { useEffect, useState } from 'preact/hooks';
import { commit, song } from '@/app/store/document';
import { setGlobalView, setTrackView } from '@/app/store/nbsView';
import { t } from '@/app/i18n';
import { deleteTrack } from '@/app/commands/tracks';
import { createClip } from '@/core/song/song';
import { extentOf } from '@/core/tracks/extent';
import { legalClipSources, referrersOf } from '@/core/tracks/dependency';
import { gainFromVolumeLevel, volumeLevelFromGain } from '@/core/music/gain';
import { clampPan, PAN_ANGLE_STEP, PAN_FRONT, PAN_MAX, PAN_MIN } from '@/core/music/pan';
import type { Track } from '@/core/song/types';
import { Button, Checkbox, FieldRow, IconButton, NumberField, Panel, Select, TextField } from '@/ui/primitives';
import { showHint } from '@/app/store/hint';
import { position } from '@/app/store/transport';
import { toast } from '@/app/store/ui';
import { trackDisplayName } from '@/app/track-label';

function patchTrack(source: Track[], id: number, patch: Partial<Track>): Track[] {
	return source.map((track) => (track.id === id ? { ...track, ...patch } : track));
}

export function TrackSettingsPanel({ trackId }: { trackId: number }) {
	const current = song.value.tracks.find((track) => track.id === trackId);
	const [name, setName] = useState(current?.name ?? '');
	const [clipTick, setClipTick] = useState(() => Math.round(position.value));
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
	}, [trackId, sourceId, song.value]);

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
			const names = referrers.map(trackDisplayName).join(', ');
			toast(t('toast.trackReferenced', { tracks: names }), 'error');
			return;
		}
		deleteTrack(trackId);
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
			showHint(
				{
					key: 'track.addClip',
					icon: 'Layers',
					label: t('track.addClip'),
					value: trackDisplayName(source),
					tone: 'increase',
				},
				'pointer',
			);
		} catch {
			toast(t('hint.blocked'), 'error');
		}
	}

	return (
		<aside class="track-settings-panel" id="track-settings-panel" aria-label={t('track.settings')}>
			<Panel title={t('track.settings')}>
				<div class="track-settings-body">
					<Button
						id="btn-back-global"
						class="track-view-link"
						variant="ghost"
						size="sm"
						icon="ChevronLeft"
						onClick={() => setGlobalView()}
					>
						{t('nbs.viewGlobal')}
					</Button>
					<FieldRow label={t('track.namePrompt')} htmlFor="track-name-input">
						<TextField
							id="track-name-input"
							value={name}
							ariaLabel={t('track.namePrompt')}
							onChange={setName}
							onBlur={commitName}
							onKeyDown={(event) => {
								if (event.key !== 'Enter') return;
								event.preventDefault();
								commitName();
								(event.currentTarget as HTMLInputElement).blur();
							}}
						/>
					</FieldRow>
					<FieldRow label={t('track.volume')} hint={t('track.volumeHint')}>
						<NumberField
							variant="slider"
							value={Math.round(volumeLevelFromGain(active.gain) * 100)}
							min={0}
							max={100}
							step={1}
							suffix="%"
							ariaLabel={t('track.volume')}
							onChange={(volumePercent) => commitTrack({ gain: gainFromVolumeLevel(volumePercent / 100) })}
						/>
					</FieldRow>
					<FieldRow label={t('track.pan')} hint={t('track.panHint')}>
						<NumberField
							variant="slider"
							value={active.pan}
							min={PAN_MIN}
							max={PAN_MAX}
							origin={PAN_FRONT}
							step={PAN_ANGLE_STEP}
							suffix={t('unit.rad')}
							ariaLabel={t('track.pan')}
							onChange={(panAngle) => commitTrack({ pan: clampPan(panAngle) })}
						/>
					</FieldRow>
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
					<Button variant="danger" icon="Trash2" onClick={removeTrack}>
						{t('track.remove')}
					</Button>
				</div>
			</Panel>
			<Panel title={t('track.clips')}>
				<div class="track-settings-body">
					<Select
						ariaLabel={t('track.clipSource')}
						value={sourceId}
						options={sources.map((source) => ({ value: String(source.id), label: trackDisplayName(source) }))}
						onChange={setSourceId}
						disabled={sources.length === 0}
						placeholder={t('track.noClips')}
					/>
					<FieldRow label={t('track.clipTick')}>
						<div class="track-settings-row">
							<NumberField
								value={clipTick}
								step={1}
								ariaLabel={t('track.clipTick')}
								onChange={setClipTick}
							/>
							<Button variant="primary" icon="Plus" disabled={!sourceId || sources.length === 0} onClick={addClip}>
								{t('track.addClip')}
							</Button>
						</div>
					</FieldRow>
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
										<Button
											variant="ghost"
											size="sm"
											class="track-clip-source"
											title={source ? trackDisplayName(source) : ''}
											onClick={() => source && setTrackView(source.id)}
										>
											{source ? trackDisplayName(source) : `#${clip.source}`}
										</Button>
										<span class="track-clip-meta">
											{`${clip.tick} | ${length} ${t('hint.tickUnit')}`}
										</span>
										<IconButton
											size="sm"
											variant="ghost"
											icon="X"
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
