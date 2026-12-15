/**
 * Find and replace surface over the open song.
 *
 * The dialog is the legacy panel's row ladder: instrument, pitch, track, time and velocity filters,
 * a result bar that steps the transport, and an optional replacement half. Every condition reads
 * and writes the shared query in `app/commands/find.ts`, so the panel and `find.next` never keep
 * two different cursors.
 *
 * The layout and ids are the legacy ones, so a user coming from MiauNoteBlock finds the same rows
 * and a future stylesheet can address the same elements.
 */

import { useEffect, useMemo, useState } from 'preact/hooks';
import {
	clearFindCriteria,
	clearFindHighlight,
	findIndex,
	findQuery,
	findResults,
	replaceAllMatches,
	replaceCurrentMatch,
	replaceValues,
	resetFind,
	runFind,
	selectAllMatches,
	setFindQuery,
	setReplaceValues,
	stepFind,
} from '@/app/commands/find';
import { t } from '@/app/i18n';
import { vanillaInstrumentLabel } from '@/app/i18n/instruments';
import { song } from '@/app/store/document';
import { flatNotes } from '@/core/song/song';
import { instrumentColor } from '@/core/song/palette';
import { KEY_MAX, KEY_MIN, VANILLA_INSTRUMENTS, type Song } from '@/core/song/types';
import { Button, Dialog, Icon } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

type Mode = 'find' | 'replace';

type PickerKind = 'instrument' | 'key' | 'keyFrom' | 'keyTo' | 'replaceInstrument' | 'replaceKey';

interface InstrumentChoice {
	id: number;
	label: string;
	color: string;
}

const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

/** The pitch spelling the legacy find picker showed: pitch class plus NBS octave. */
function keyLabel(key: number): string {
	const midi = key + 21;
	return `${PITCH_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

/** Every instrument the document can address, vanilla first and custom slots after it. */
function instrumentChoices(source: Song): InstrumentChoice[] {
	const ids = new Set<number>();
	for (let id = 0; id < VANILLA_INSTRUMENTS.length; id += 1) ids.add(id);
	for (const note of flatNotes(source)) ids.add(note.instrument);
	for (const instrument of source.instruments) ids.add(instrument.id);
	return [...ids]
		.sort((left, right) => left - right)
		.map((id) => {
			const declared = source.instruments.find((instrument) => instrument.id === id);
			const label =
				id < VANILLA_INSTRUMENTS.length
					? vanillaInstrumentLabel(id)
					: declared?.name || `${t('dialog.timbre')} ${id}`;
			return { id, label, color: instrumentColor(id) };
		});
}

function readMode(payload: unknown): Mode {
	const request = payload as { mode?: unknown } | null | undefined;
	return request?.mode === 'replace' ? 'replace' : 'find';
}

function parseNumber(input: string): number | null {
	if (input.trim() === '') return null;
	const value = Number.parseInt(input, 10);
	return Number.isFinite(value) ? value : null;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

export function FindDialog({ entry, onClose }: DialogViewProps) {
	const [mode, setMode] = useState<Mode>(() => readMode(entry.payload));
	const [picker, setPicker] = useState<PickerKind | null>(null);
	const query = findQuery.value;
	const results = findResults.value;
	const index = findIndex.value;
	const replacement = replaceValues.value;
	const choices = useMemo(() => instrumentChoices(song.value), [song.value]);
	const choiceById = useMemo(() => new Map(choices.map((choice) => [choice.id, choice])), [choices]);

	useEffect(() => {
		runFind();
		return () => clearFindHighlight();
	}, []);

	const count = results.length > 0 ? `${index + 1}/${results.length}` : '0/0';
	const canReplace =
		replacement.instrument !== null || replacement.key !== null || replacement.velocity !== null;

	function close(): void {
		clearFindHighlight();
		onClose();
	}

	function togglePicker(kind: PickerKind): void {
		setPicker((current) => (current === kind ? null : kind));
	}

	function chooseInstrument(id: number | null): void {
		if (picker === 'instrument') {
			if (id === null) {
				setFindQuery({ instruments: [] });
				return;
			}
			const current = query.instruments;
			const next = current.includes(id)
				? current.filter((value) => value !== id)
				: [...current, id].sort((left, right) => left - right);
			setFindQuery({ instruments: next });
			return;
		}
		setReplaceValues({ instrument: id });
		setPicker(null);
	}

	function chooseKey(key: number | null): void {
		if (picker === 'key') setFindQuery({ key });
		else if (picker === 'keyFrom') setFindQuery({ keyFrom: key });
		else if (picker === 'keyTo') setFindQuery({ keyTo: key });
		else setReplaceValues({ key });
		setPicker(null);
	}

	function pickerEmptyActive(kind: PickerKind): boolean {
		if (kind === 'instrument') return query.instruments.length === 0;
		if (kind === 'key') return query.key === null;
		if (kind === 'keyFrom') return query.keyFrom === null;
		if (kind === 'keyTo') return query.keyTo === null;
		if (kind === 'replaceInstrument') return replacement.instrument === null;
		return replacement.key === null;
	}

	function emptyLabel(kind: PickerKind): string {
		if (kind === 'instrument') return t('dialog.all');
		return kind === 'replaceInstrument' || kind === 'replaceKey' ? t('dialog.unchanged') : t('dialog.noLimit');
	}

	function instrumentCells(kind: PickerKind) {
		return choices.map((choice) => {
			const active =
				kind === 'instrument'
					? query.instruments.includes(choice.id)
					: replacement.instrument === choice.id;
			return (
				<button
					key={choice.id}
					type="button"
					class={`find-pick-cell${active ? ' active' : ''}`}
					data-v={String(choice.id)}
					title={choice.label}
					onClick={() => chooseInstrument(choice.id)}
				>
					<span class="find-pick-ic" style={`background:${choice.color}`} />
					<span class="find-pick-name">{choice.label}</span>
				</button>
			);
		});
	}

	function keyCells() {
		const cells = [];
		for (let key = KEY_MIN; key <= KEY_MAX; key += 1) {
			const active =
				picker === 'key'
					? query.key === key
					: picker === 'keyFrom'
						? query.keyFrom === key
						: picker === 'keyTo'
							? query.keyTo === key
							: replacement.key === key;
			cells.push(
				<button
					key={key}
					type="button"
					class={`find-pick-cell${active ? ' active' : ''}`}
					data-v={String(key)}
					title={`${keyLabel(key)} (${key})`}
					onClick={() => chooseKey(key)}
				>
					<span class="find-pick-name">{keyLabel(key)}</span>
					<span class="find-pick-sub">{key}</span>
				</button>,
			);
		}
		return cells;
	}

	function renderPicker() {
		if (picker === null) return null;
		const instrumentPicker = picker === 'instrument' || picker === 'replaceInstrument';
		const multi = picker === 'instrument';
		return (
			<>
				<div
					style="position:fixed;inset:0;z-index:9"
					onClick={() => setPicker(null)}
				/>
				<div
					class="find-pick-pop"
					id="find-pick-pop"
					style="position:absolute;left:0;top:calc(100% + 4px);z-index:10;min-width:240px;max-width:320px"
				>
					<div class="find-pick-pop-head">
						<span class="find-pick-pop-title">
							{instrumentPicker ? t('dialog.selectTimbre') : t('dialog.selectPitch')}
						</span>
						{multi ? (
							<button
								type="button"
								class="find-pick-pop-tool"
								onClick={() => setFindQuery({ instruments: choices.map((choice) => choice.id) })}
							>
								{t('dialog.find.selectAll')}
							</button>
						) : null}
						{multi ? (
							<button
								type="button"
								class="find-pick-pop-tool"
								onClick={() => setFindQuery({ instruments: [] })}
							>
								{t('dialog.find.clearFields')}
							</button>
						) : null}
						<button type="button" class="find-pick-pop-close" onClick={() => setPicker(null)}>
							×
						</button>
					</div>
					<div class={`find-pick-pop-grid${instrumentPicker ? '' : ' is-key'}`}>
						<button
							type="button"
							class={`find-pick-cell find-pick-cell-empty${pickerEmptyActive(picker) ? ' active' : ''}`}
							onClick={() => (instrumentPicker ? chooseInstrument(null) : chooseKey(null))}
						>
							{emptyLabel(picker)}
						</button>
						{instrumentPicker ? instrumentCells(picker) : keyCells()}
					</div>
				</div>
			</>
		);
	}

	function instrumentSummary(): string {
		if (query.instruments.length === 0) return t('dialog.all');
		return query.instruments
			.map((id) => choiceById.get(id)?.label ?? `${t('dialog.timbre')} ${id}`)
			.join(', ');
	}

	function setTickBound(field: 'tickFrom' | 'tickTo', input: string): void {
		const parsed = parseNumber(input);
		if (field === 'tickFrom') setFindQuery({ tickFrom: parsed });
		else setFindQuery({ tickTo: parsed });
	}

	function setVelocity(field: 'velocity' | 'velocityFrom' | 'velocityTo', input: string): void {
		const parsed = parseNumber(input);
		if (field === 'velocity') {
			setFindQuery({ velocity: parsed === null ? null : clamp(parsed, 0, 100) });
			return;
		}
		const value = parsed === null ? (field === 'velocityFrom' ? 0 : 100) : clamp(parsed, 0, 100);
		if (field === 'velocityFrom') setFindQuery({ velocityFrom: value });
		else setFindQuery({ velocityTo: value });
	}

	return (
		<Dialog
			title={t('dialog.find.title')}
			icon="Search"
			width={560}
			onClose={close}
			closeLabel={t('common.close')}
			footer={<Button onClick={close}>{t('common.close')}</Button>}
		>
			<div class="find-modes" role="tablist" aria-label={t('dialog.find.title')}>
				<button
					type="button"
					class={`find-mode${mode === 'find' ? ' active' : ''}`}
					data-find-mode="find"
					role="tab"
					aria-selected={mode === 'find'}
					onClick={() => {
						setMode('find');
						setPicker(null);
					}}
				>
					{t('dialog.find')}
				</button>
				<button
					type="button"
					class={`find-mode${mode === 'replace' ? ' active' : ''}`}
					data-find-mode="replace"
					role="tab"
					aria-selected={mode === 'replace'}
					onClick={() => {
						setMode('replace');
						setPicker(null);
					}}
				>
					{t('dialog.replace')}
				</button>
			</div>

			<div class="find-row" style="position:relative">
				<span class="find-row-label">{t('dialog.timbre')}</span>
				<button
					type="button"
					class="find-pick-btn"
					id="find-inst-btn"
					onClick={() => togglePicker('instrument')}
				>
					<Icon name="Sliders" />
					<span>{t('dialog.selectTimbre')}</span>
				</button>
				<span
					class={`find-pick-sum${query.instruments.length === 0 ? ' is-default' : ''}`}
					id="find-inst-sum"
					title={instrumentSummary()}
				>
					{instrumentSummary()}
				</span>
				{picker === 'instrument' ? renderPicker() : null}
			</div>

			<div class="find-row">
				<span class="find-row-label">{t('dialog.pitch')}</span>
				<div class="find-seg find-key-mode-seg">
					<button
						type="button"
						class={`find-seg-btn${query.keyMode === 'single' ? ' active' : ''}`}
						data-key-mode="single"
						onClick={() => setFindQuery({ keyMode: 'single' })}
					>
						{t('dialog.single')}
					</button>
					<button
						type="button"
						class={`find-seg-btn${query.keyMode === 'range' ? ' active' : ''}`}
						data-key-mode="range"
						onClick={() => setFindQuery({ keyMode: 'range' })}
					>
						{t('dialog.range')}
					</button>
				</div>
			</div>

			{query.keyMode === 'single' ? (
				<div class="find-row find-row-sub find-key-single" id="find-key-single" style="position:relative">
					<button
						type="button"
						class="find-pick-btn"
						id="find-key-single-btn"
						onClick={() => togglePicker('key')}
					>
						<span>{t('dialog.selectPitch')}</span>
					</button>
					<span
						class={`find-pick-sum${query.key === null ? ' is-default' : ''}`}
						id="find-key-single-sum"
					>
						{query.key === null ? t('dialog.noLimit') : keyLabel(query.key)}
					</span>
					{picker === 'key' ? renderPicker() : null}
				</div>
			) : (
				<div class="find-row find-row-sub find-key-range" id="find-key-range" style="position:relative">
					<button
						type="button"
						class="find-pick-btn find-pick-btn-sm"
						id="find-key-range-start-btn"
						onClick={() => togglePicker('keyFrom')}
					>
						<span>{t('dialog.from')}</span>
					</button>
					<span
						class={`find-pick-sum find-pick-sum-sm${query.keyFrom === null ? ' is-default' : ''}`}
						id="find-key-range-start-sum"
					>
						{query.keyFrom === null ? t('dialog.noLimit') : keyLabel(query.keyFrom)}
					</span>
					<span class="find-range-tilde">~</span>
					<button
						type="button"
						class="find-pick-btn find-pick-btn-sm"
						id="find-key-range-end-btn"
						onClick={() => togglePicker('keyTo')}
					>
						<span>{t('dialog.to')}</span>
					</button>
					<span
						class={`find-pick-sum find-pick-sum-sm${query.keyTo === null ? ' is-default' : ''}`}
						id="find-key-range-end-sum"
					>
						{query.keyTo === null ? t('dialog.noLimit') : keyLabel(query.keyTo)}
					</span>
					{picker === 'keyFrom' || picker === 'keyTo' ? renderPicker() : null}
				</div>
			)}

			<div class="find-row">
				<span class="find-row-label">{t('dialog.find.track')}</span>
				<select
					class="find-num"
					id="find-track"
					style="flex:1 1 auto;width:auto"
					aria-label={t('dialog.find.track')}
					value={query.track === null ? '' : String(query.track)}
					onChange={(event) => {
						const value = event.currentTarget.value;
						setFindQuery({ track: value === '' ? null : Number(value) });
					}}
				>
					<option value="">{t('dialog.all')}</option>
					{song.value.tracks.map((track, trackIndex) => (
						<option key={track.id} value={String(track.id)}>
							{track.name || `${t('dialog.find.track')} ${trackIndex + 1}`}
						</option>
					))}
				</select>
			</div>

			<div class="find-row">
				<span class="find-row-label">{t('dialog.time')}</span>
				<input
					class="assist-number find-num"
					type="number"
					id="find-tick-min"
					step="1"
					placeholder={t('dialog.noLimit')}
					aria-label={`${t('dialog.time')} ${t('dialog.from')}`}
					value={query.tickFrom === null ? '' : String(query.tickFrom)}
					onInput={(event) => setTickBound('tickFrom', event.currentTarget.value)}
				/>
				<span class="find-range-tilde">~</span>
				<input
					class="assist-number find-num"
					type="number"
					id="find-tick-max"
					step="1"
					placeholder={t('dialog.noLimit')}
					aria-label={`${t('dialog.time')} ${t('dialog.to')}`}
					value={query.tickTo === null ? '' : String(query.tickTo)}
					onInput={(event) => setTickBound('tickTo', event.currentTarget.value)}
				/>
			</div>

			<div class="find-row">
				<span class="find-row-label">{t('dialog.volume')}</span>
				<div class="find-seg find-vel-mode-seg">
					<button
						type="button"
						class={`find-seg-btn${query.velocityMode === 'single' ? ' active' : ''}`}
						data-vel-mode="single"
						onClick={() => setFindQuery({ velocityMode: 'single' })}
					>
						{t('dialog.value')}
					</button>
					<button
						type="button"
						class={`find-seg-btn${query.velocityMode === 'range' ? ' active' : ''}`}
						data-vel-mode="range"
						onClick={() => setFindQuery({ velocityMode: 'range' })}
					>
						{t('dialog.range')}
					</button>
				</div>
			</div>

			{query.velocityMode === 'single' ? (
				<div class="find-row find-row-sub find-vel-single" id="find-vel-single">
					<input
						class="assist-number find-num"
						type="number"
						id="find-vel-eq"
						min="0"
						max="100"
						step="1"
						placeholder={t('dialog.noLimit')}
						aria-label={t('dialog.volume')}
						value={query.velocity === null ? '' : String(query.velocity)}
						onInput={(event) => setVelocity('velocity', event.currentTarget.value)}
					/>
				</div>
			) : (
				<div class="find-row find-row-sub find-vel-range" id="find-vel-range">
					<input
						class="assist-number find-num"
						type="number"
						id="find-vel-min"
						min="0"
						max="100"
						step="1"
						aria-label={`${t('dialog.volume')} ${t('dialog.from')}`}
						value={String(query.velocityFrom)}
						onInput={(event) => setVelocity('velocityFrom', event.currentTarget.value)}
					/>
					<span class="find-range-tilde">~</span>
					<input
						class="assist-number find-num"
						type="number"
						id="find-vel-max"
						min="0"
						max="100"
						step="1"
						aria-label={`${t('dialog.volume')} ${t('dialog.to')}`}
						value={String(query.velocityTo)}
						onInput={(event) => setVelocity('velocityTo', event.currentTarget.value)}
					/>
				</div>
			)}

			<div class="find-result-bar">
				<button
					type="button"
					class="find-nav-btn"
					id="find-prev"
					title={t('find.previous')}
					aria-disabled={results.length < 2 || undefined}
					onClick={() => {
						if (results.length >= 2) stepFind(-1);
					}}
				>
					↑
				</button>
				<span class="find-count" id="find-result-count">
					{count}
				</span>
				<button
					type="button"
					class="find-nav-btn"
					id="find-next"
					title={t('find.next')}
					aria-disabled={results.length < 2 || undefined}
					onClick={() => {
						if (results.length >= 2) stepFind(1);
					}}
				>
					↓
				</button>
				<button
					type="button"
					class="find-mini-btn find-select-all"
					id="find-select-all"
					aria-disabled={results.length === 0 || undefined}
					onClick={() => {
						if (results.length > 0) selectAllMatches();
					}}
				>
					{t('dialog.find.scopeAll')}
				</button>
				<button type="button" class="find-mini-btn" id="find-reset" onClick={() => resetFind()}>
					{t('dialog.reset')}
				</button>
				<button type="button" class="find-mini-btn" id="find-clear-all" onClick={() => clearFindCriteria()}>
					{t('dialog.find.clearResults')}
				</button>
			</div>

			{mode === 'replace' ? (
				<div class="find-replace-area" id="find-replace-area">
					<div class="find-sec-title">{t('dialog.replaceWith')}</div>

					<div class="find-row" style="position:relative">
						<span class="find-row-label">{t('dialog.timbre')}</span>
						<button
							type="button"
							class="find-pick-btn"
							id="find-replace-inst-btn"
							onClick={() => togglePicker('replaceInstrument')}
						>
							<span>{t('dialog.selectTimbre')}</span>
						</button>
						<span
							class={`find-pick-sum${replacement.instrument === null ? ' is-default' : ''}`}
							id="find-replace-inst-sum"
						>
							{replacement.instrument === null
								? t('dialog.unchanged')
								: choiceById.get(replacement.instrument)?.label ?? `${t('dialog.timbre')} ${replacement.instrument}`}
						</span>
						{picker === 'replaceInstrument' ? renderPicker() : null}
					</div>

					<div class="find-row" style="position:relative">
						<span class="find-row-label">{t('dialog.pitch')}</span>
						<button
							type="button"
							class="find-pick-btn"
							id="find-replace-key-btn"
							onClick={() => togglePicker('replaceKey')}
						>
							<span>{t('dialog.selectPitch')}</span>
						</button>
						<span
							class={`find-pick-sum${replacement.key === null ? ' is-default' : ''}`}
							id="find-replace-key-sum"
						>
							{replacement.key === null ? t('dialog.unchanged') : keyLabel(replacement.key)}
						</span>
						{picker === 'replaceKey' ? renderPicker() : null}
					</div>

					<div class="find-row">
						<span class="find-row-label">{t('dialog.volume')}</span>
						<input
							class="assist-number find-num"
							type="number"
							id="find-replace-velocity"
							min="1"
							max="100"
							step="1"
							placeholder={t('dialog.unchanged')}
							aria-label={t('dialog.volume')}
							value={replacement.velocity === null ? '' : String(replacement.velocity)}
							onInput={(event) => {
								const value = parseNumber(event.currentTarget.value);
								setReplaceValues({ velocity: value === null ? null : clamp(value, 1, 100) });
							}}
						/>
					</div>

					<div class="find-actions">
						<button
							type="button"
							class="find-mini-btn"
							id="find-replace-current"
							aria-disabled={results.length === 0 || !canReplace || undefined}
							onClick={() => {
								if (results.length > 0 && canReplace) replaceCurrentMatch();
							}}
						>
							{t('dialog.replaceCurrent')}
						</button>
						<button
							type="button"
							class="find-mini-btn find-primary"
							id="find-replace-all"
							aria-disabled={results.length === 0 || !canReplace || undefined}
							onClick={() => {
								if (results.length > 0 && canReplace) replaceAllMatches();
							}}
						>
							{t('dialog.replaceAll')}
						</button>
					</div>
				</div>
			) : null}
		</Dialog>
	);
}
