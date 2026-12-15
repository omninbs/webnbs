/**
 * Quick add lyrics: the dialog that turns a selection into timed lyric clips.
 *
 * The surface offers the two granularities the reference editor's quick-add started from: one row
 * per note of the selection, or one row per bar. Each row owns one line of words, and applying the
 * dialog writes the non-empty rows onto the picked lane as one document revision.
 *
 * Rows are derived from the song and the selection; no lyric state is kept here beyond the draft
 * text while the dialog is open, so closing it never edits the document.
 */

import { useEffect, useMemo, useState } from 'preact/hooks';
import { activeTrack, selectedNotes } from '@/app/store/selection';
import { flatNotes } from '@/core/song/song';
import { contentLength } from '@/core/song/song';
import { barTicks } from '@/core/music';
import { song } from '@/app/store/document';
import {
	addLyricLane,
	lyricClips,
	lyricLanes,
	selectedLyricLane,
	writeQuickLyrics,
} from '@/app/store/lyrics';
import { position } from '@/app/store/transport';
import { toast } from '@/app/store/ui';
import { t } from '@/app/i18n';
import { Button, Dialog, Icon } from '@/ui/primitives';
import { LYRIC_DEFAULT_DURATION } from '@/core/lyrics/clips';
import type { DialogViewProps } from './DialogHost';

type Granularity = 'note' | 'bar';
type WriteMode = 'append' | 'replace';

/** One line the dialog can write: where it starts, how long it lasts and how it is labelled. */
interface QuickTarget {
	key: string;
	tick: number;
	duration: number;
	label: string;
}

export function LyricsQuickDialog({ entry, onClose }: DialogViewProps) {
	const [lane, setLane] = useState(() => initialLane(entry.payload));
	const [granularity, setGranularity] = useState<Granularity>('note');
	const [writeMode, setWriteMode] = useState<WriteMode>('append');
	const [bulk, setBulk] = useState('');

	const targets = useMemo(
		() => quickTargets(granularity),
		[granularity, song.value, selectedNotes.value, activeTrack.value, position.value],
	);
	const targetKey = `${granularity}|${lane}|${targets.map((target) => target.tick).join(',')}`;
	const [texts, setTexts] = useState<string[]>(() => draftTexts(targets, lane));

	// A new lane, granularity or selection replaces the draft; keeping old rows would write words
	// onto ticks that are no longer on screen.
	useEffect(() => {
		setTexts(draftTexts(targets, lane));
	}, [targetKey]);

	const laneOptions = useMemo(
		() =>
			lyricLanes.value.map((row, index) => ({
				value: String(index),
				label: row.name || `${t('store.lyrics')} ${index + 1}`,
			})),
		[lyricLanes.value],
	);
	const hasText = texts.some((text) => text.trim() !== '');
	const noteCount = targets.length;

	function addLane(): void {
		const created = addLyricLane();
		if (created < 0) {
			toast(t('lyrics.lyricLaneLimitReached'));
			return;
		}
		setLane(created);
	}

	function fillFromBulk(): void {
		const lines = bulk
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter((line) => line !== '');
		if (lines.length === 0) return;
		setTexts(targets.map((_, index) => lines[index] ?? ''));
	}

	function write(): void {
		const drafts = targets.flatMap((target, index) => {
			const text = (texts[index] ?? '').trim();
			return text === ''
				? []
				: [{ lane, tick: target.tick, text, duration: target.duration }];
		});
		if (drafts.length === 0) {
			toast(t('dialog.noLyricsToWrite'));
			return;
		}
		const written = writeQuickLyrics(drafts, writeMode);
		toast(`${t('dialog.lyricsWritten')}: ${written.length}`, 'success');
		onClose();
	}

	return (
		<Dialog
			title={t('lyrics.quickAddLyrics')}
			icon="Sparkles"
			width={640}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<>
					<Button variant="ghost" onClick={onClose}>
						{t('common.cancel')}
					</Button>
					<Button variant="primary" disabled={!hasText} onClick={write}>
						{t('dialog.writeLyrics')}
					</Button>
				</>
			}
		>
			<div class="lq-panel">
				<div class="lq-tabs">
					<button
						type="button"
						class={`lq-tab${granularity === 'note' ? ' is-active' : ''}`}
						onClick={() => setGranularity('note')}
					>
						{t('dialog.lyrics.byNote')}
					</button>
					<button
						type="button"
						class={`lq-tab${granularity === 'bar' ? ' is-active' : ''}`}
						onClick={() => setGranularity('bar')}
					>
						{t('dialog.lyrics.byBar')}
					</button>
				</div>

				<div class="lq-row">
					<label class="lq-field">
						{t('dialog.lyricLane')}
						<span class="settings-control">
							<select
								value={String(lane)}
								aria-label={t('dialog.lyricLane')}
								onChange={(event) => setLane(Number(event.currentTarget.value))}
							>
								{laneOptions.length === 0 ? (
									<option value={String(lane)} disabled>
										—
									</option>
								) : (
									laneOptions.map((option) => (
										<option key={option.value} value={option.value}>
											{option.label}
										</option>
									))
								)}
							</select>
						</span>
					</label>
					<button type="button" class="lq-btn" onClick={addLane}>
						<Icon name="Plus" />
						{t('lyrics.addLyricLane')}
					</button>
					<span class="lq-spacer" />
					<label class="lq-field">
						{t('dialog.writeLyrics')}
						<span class="settings-control">
							<select
								value={writeMode}
								aria-label={t('dialog.writeLyrics')}
								onChange={(event) =>
									setWriteMode(event.currentTarget.value === 'replace' ? 'replace' : 'append')
								}
							>
								<option value="append">{t('dialog.append')}</option>
								<option value="replace">{t('dialog.lyrics.replaceMode')}</option>
							</select>
						</span>
					</label>
				</div>

				<div class="lq-hint">
					{t('dialog.lyrics.modeHint')}
				</div>

				<textarea
					class="lq-textarea"
					style="min-height:76px;max-height:120px;white-space:pre-wrap;"
					value={bulk}
					placeholder={t('dialog.lyrics.orderHint')}
					onInput={(event) => setBulk(event.currentTarget.value)}
				/>
				<div class="lq-row">
					<button type="button" class="lq-btn" onClick={fillFromBulk}>
						<Icon name="ArrowDown" />
						{t('dialog.lyrics.fill')}
					</button>
					<span class="lq-stat-inline">
						{t('dialog.lyrics.lineCount', { count: noteCount })}
					</span>
				</div>

				<div class="lq-list">
					{targets.length === 0 ? (
						<div class="lq-list-empty">{t('dialog.lyrics.noNotes')}</div>
					) : (
						targets.map((target, index) => (
							<div class="lq-item" key={target.key}>
								<span class="lq-item-idx">{index + 1}</span>
								<span class="lq-item-note">{target.label}</span>
								<input
									class="lq-line-input"
									style="flex:1;min-width:0;"
									value={texts[index] ?? ''}
									placeholder={t('dialog.lyricText')}
									aria-label={t('dialog.lyricText')}
									onInput={(event) => {
										const value = event.currentTarget.value;
										setTexts((current) =>
											current.map((text, at) => (at === index ? value : text)),
										);
									}}
								/>
							</div>
						))
					)}
				</div>
			</div>
		</Dialog>
	);
}

/** The lane a command asked for, or the one the store is already pointing at. */
function initialLane(payload: unknown): number {
	const asked = (payload as { lane?: unknown } | null)?.lane;
	return typeof asked === 'number' && Number.isFinite(asked)
		? Math.max(0, Math.round(asked))
		: selectedLyricLane.value;
}


/** The rows the dialog edits, in tick order. */
function quickTargets(granularity: Granularity): QuickTarget[] {
	if (granularity === 'bar') return barTargets();
	return noteTargets();
}

/** One row per selected note, or per note of the active track when nothing is selected. */
function noteTargets(): QuickTarget[] {
	const picked = flatNotes(song.value).filter((note) => selectedNotes.value.has(note.id));
	const source = picked.length > 0
		? picked
		: song.value.tracks.find((track) => track.id === activeTrack.value)?.notes ?? [];
	const byTick = new Map<number, { tick: number; key: number }>();
	for (const note of source) {
		if (!byTick.has(note.tick)) byTick.set(note.tick, { tick: note.tick, key: note.key });
	}
	const notes = [...byTick.values()].sort((first, second) => first.tick - second.tick);
	return notes.map((note, index) => {
		const next = notes[index + 1];
		return {
			key: `note-${note.tick}`,
			tick: note.tick,
			duration: next ? Math.max(1, next.tick - note.tick) : LYRIC_DEFAULT_DURATION,
			label: `tick ${note.tick} · key ${note.key}`,
		};
	});
}

/** One row per bar covering the selection, or the whole song when nothing is selected. */
function barTargets(): QuickTarget[] {
	const range = selectionRange();
	const start = range?.start ?? 0;
	const end = range?.end ?? contentLength(song.value);
	const barLength = barTicks(song.value.timeSignature);
	const firstBar = Math.floor(start / barLength);
	const lastBar = Math.max(firstBar, Math.ceil(Math.max(end, start + 1) / barLength) - 1);
	const rows: QuickTarget[] = [];
	for (let bar = firstBar; bar <= lastBar; bar += 1) {
		const tick = bar * barLength;
		rows.push({
			key: `bar-${bar}`,
			tick,
			duration: barLength,
			label: `#${bar + 1} · tick ${tick}`,
		});
	}
	return rows;
}

/** The tick window the note selection covers, or `null` when nothing is selected. */
function selectionRange(): { start: number; end: number } | null {
	let start = Number.POSITIVE_INFINITY;
	let end = Number.NEGATIVE_INFINITY;
	for (const note of flatNotes(song.value)) {
		if (!selectedNotes.value.has(note.id)) continue;
		start = Math.min(start, note.tick);
		end = Math.max(end, note.tick + 1);
	}
	return start <= end ? { start, end } : null;
}

/** The words already on this lane at each target tick, so a reopen edits instead of duplicating. */
function draftTexts(targets: readonly QuickTarget[], lane: number): string[] {
	return targets.map((target) => {
		const clip = lyricClips.value.find(
			(candidate) =>
				candidate.lane === lane &&
				candidate.tick <= target.tick &&
				candidate.tick + candidate.duration > target.tick,
		);
		return clip?.text ?? '';
	});
}
