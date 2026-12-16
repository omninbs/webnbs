/**
 * Find and replace surface over the open song.
 *
 * The dialog lays out the instrument, pitch, track, time and volume filters on the dialog row
 * ladder, followed by a result bar that steps the transport and an optional replacement half.
 * Every condition reads and writes the shared query in `app/commands/find.ts`, so the panel and
 * `find.next` never keep two different cursors.
 *
 * The ids stay stable so probes and stylesheets can address the same rows.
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
import { showHint } from '@/app/store/hint';
import { flatNotes } from '@/core/song/song';
import { instrumentColor } from '@/core/song/palette';
import { KEY_MAX, KEY_MIN, VANILLA_INSTRUMENTS, type Song } from '@/core/song/types';
import {
	Button,
	Dialog,
	FieldRow,
	Icon,
	IconButton,
	Section,
	SegmentedControl,
	Select,
	TextField,
} from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

type Mode = 'find' | 'replace';

type PickerKind = 'instrument' | 'key' | 'keyFrom' | 'keyTo' | 'replaceInstrument' | 'replaceKey';

interface InstrumentChoice {
	id: number;
	label: string;
	color: string;
}

const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

/** Pitch spelling for the find picker: pitch class plus NBS octave. */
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
		replacement.instrument !== null || replacement.key !== null || replacement.volumePercent !== null;

	function close(): void {
		clearFindHighlight();
		onClose();
	}

	function refuse(label: string): void {
		showHint({ key: 'find.blocked', icon: 'Ban', label, value: t('hint.blocked'), tone: 'error' }, 'pointer');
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
				<Button
					key={choice.id}
					class="find-pick-cell"
					pressed={active}
					title={choice.label}
					attrs={{ 'data-v': String(choice.id) }}
					onClick={() => chooseInstrument(choice.id)}
				>
					<span class="find-pick-ic" style={`background:${choice.color}`} />
					<span class="find-pick-name">{choice.label}</span>
				</Button>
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
				<Button
					key={key}
					class="find-pick-cell"
					pressed={active}
					title={`${keyLabel(key)} (${key})`}
					attrs={{ 'data-v': String(key) }}
					onClick={() => chooseKey(key)}
				>
					<span class="find-pick-name">{keyLabel(key)}</span>
					<span class="find-pick-sub">{key}</span>
				</Button>,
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
				<div class="find-picker-backdrop" onClick={() => setPicker(null)} />
				<div class="find-pick-pop" id="find-pick-pop">
					<div class="find-pick-pop-head">
						<span class="find-pick-pop-title">
							{instrumentPicker ? t('dialog.selectTimbre') : t('dialog.selectPitch')}
						</span>
						{multi ? (
							<Button
								size="sm"
								variant="ghost"
								onClick={() => setFindQuery({ instruments: choices.map((choice) => choice.id) })}
							>
								{t('dialog.find.selectAll')}
							</Button>
						) : null}
						{multi ? (
							<Button
								size="sm"
								variant="ghost"
								onClick={() => setFindQuery({ instruments: [] })}
							>
								{t('dialog.find.clearFields')}
							</Button>
						) : null}
						<IconButton
							size="sm"
							variant="ghost"
							icon="X"
							title={t('common.close')}
							onClick={() => setPicker(null)}
						/>
					</div>
					<div class={`find-pick-pop-grid${instrumentPicker ? '' : ' is-key'}`}>
						<Button
							class="find-pick-cell find-pick-cell-empty"
							pressed={pickerEmptyActive(picker)}
							onClick={() => (instrumentPicker ? chooseInstrument(null) : chooseKey(null))}
						>
							{emptyLabel(picker)}
						</Button>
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

	function setVolumePercent(field: 'volumePercent' | 'volumeFromPercent' | 'volumeToPercent', input: string): void {
		const parsed = parseNumber(input);
		if (field === 'volumePercent') {
			setFindQuery({ volumePercent: parsed === null ? null : clamp(parsed, 0, 100) });
			return;
		}
		const percent = parsed === null ? (field === 'volumeFromPercent' ? 0 : 100) : clamp(parsed, 0, 100);
		if (field === 'volumeFromPercent') setFindQuery({ volumeFromPercent: percent });
		else setFindQuery({ volumeToPercent: percent });
	}

	return (
		<Dialog
			title={t('dialog.find.title')}
			icon="Search"
			width={560}
			bodyClass="find-dialog"
			onClose={close}
			closeLabel={t('common.close')}
			footer={<Button variant="primary" onClick={close}>{t('common.close')}</Button>}
		>
			<SegmentedControl
				class="find-modes"
				fill
				ariaLabel={t('dialog.find.title')}
				value={mode}
				onChange={(value) => {
					setMode(value as Mode);
					setPicker(null);
				}}
				options={[
					{ value: 'find', label: t('dialog.find'), attrs: { 'data-find-mode': 'find' } },
					{ value: 'replace', label: t('dialog.replace'), attrs: { 'data-find-mode': 'replace' } },
				]}
			/>

			<FieldRow class="find-row" label={t('dialog.timbre')}>
				<Button
					class="find-pick-btn"
					id="find-inst-btn"
					icon="Sliders"
					onClick={() => togglePicker('instrument')}
				>
					{t('dialog.selectTimbre')}
				</Button>
				<span
					class={`find-pick-sum${query.instruments.length === 0 ? ' is-default' : ''}`}
					id="find-inst-sum"
					title={instrumentSummary()}
				>
					{instrumentSummary()}
				</span>
				{picker === 'instrument' ? renderPicker() : null}
			</FieldRow>

			<FieldRow class="find-row" label={t('dialog.pitch')}>
				<SegmentedControl
					class="find-key-mode-seg"
					size="sm"
					ariaLabel={t('dialog.pitch')}
					value={query.keyMode}
					onChange={(value) => setFindQuery({ keyMode: value as typeof query.keyMode })}
					options={[
						{ value: 'single', label: t('dialog.single'), attrs: { 'data-key-mode': 'single' } },
						{ value: 'range', label: t('dialog.range'), attrs: { 'data-key-mode': 'range' } },
					]}
				/>
			</FieldRow>

			{query.keyMode === 'single' ? (
				<FieldRow class="find-row find-row-sub find-key-single" id="find-key-single">
					<Button
						class="find-pick-btn"
						id="find-key-single-btn"
						onClick={() => togglePicker('key')}
					>
						{t('dialog.selectPitch')}
					</Button>
					<span
						class={`find-pick-sum${query.key === null ? ' is-default' : ''}`}
						id="find-key-single-sum"
					>
						{query.key === null ? t('dialog.noLimit') : keyLabel(query.key)}
					</span>
					{picker === 'key' ? renderPicker() : null}
				</FieldRow>
			) : (
				<FieldRow class="find-row find-row-sub find-key-range" id="find-key-range">
					<Button
						size="sm"
						class="find-pick-btn-sm"
						id="find-key-range-start-btn"
						onClick={() => togglePicker('keyFrom')}
					>
						{t('dialog.from')}
					</Button>
					<span
						class={`find-pick-sum find-pick-sum-sm${query.keyFrom === null ? ' is-default' : ''}`}
						id="find-key-range-start-sum"
					>
						{query.keyFrom === null ? t('dialog.noLimit') : keyLabel(query.keyFrom)}
					</span>
					<Icon name="ArrowRight" size={11} class="find-range-sep" />
					<Button
						size="sm"
						class="find-pick-btn-sm"
						id="find-key-range-end-btn"
						onClick={() => togglePicker('keyTo')}
					>
						{t('dialog.to')}
					</Button>
					<span
						class={`find-pick-sum find-pick-sum-sm${query.keyTo === null ? ' is-default' : ''}`}
						id="find-key-range-end-sum"
					>
						{query.keyTo === null ? t('dialog.noLimit') : keyLabel(query.keyTo)}
					</span>
					{picker === 'keyFrom' || picker === 'keyTo' ? renderPicker() : null}
				</FieldRow>
			)}

			<FieldRow class="find-row" label={t('dialog.find.track')}>
				<Select
					id="find-track"
					class="find-track-select"
					ariaLabel={t('dialog.find.track')}
					value={query.track === null ? '' : String(query.track)}
					options={[
						{ value: '', label: t('dialog.all') },
						...song.value.tracks.map((track, trackIndex) => ({
							value: String(track.id),
							label: track.name || `${t('dialog.find.track')} ${trackIndex + 1}`,
						})),
					]}
					onChange={(value) => setFindQuery({ track: value === '' ? null : Number(value) })}
				/>
			</FieldRow>

			<FieldRow class="find-row" label={t('dialog.time')}>
				<TextField
					class="find-num"
					mono
					inputMode="numeric"
					id="find-tick-min"
					placeholder={t('dialog.noLimit')}
					ariaLabel={`${t('dialog.time')} ${t('dialog.from')}`}
					value={query.tickFrom === null ? '' : String(query.tickFrom)}
					onChange={(value) => setTickBound('tickFrom', value)}
				/>
				<Icon name="ArrowRight" size={11} class="find-range-sep" />
				<TextField
					class="find-num"
					mono
					inputMode="numeric"
					id="find-tick-max"
					placeholder={t('dialog.noLimit')}
					ariaLabel={`${t('dialog.time')} ${t('dialog.to')}`}
					value={query.tickTo === null ? '' : String(query.tickTo)}
					onChange={(value) => setTickBound('tickTo', value)}
				/>
			</FieldRow>

			<FieldRow class="find-row" label={t('dialog.volume')}>
				<SegmentedControl
					class="find-vel-mode-seg"
					size="sm"
					ariaLabel={t('dialog.volume')}
					value={query.volumeMode}
					onChange={(value) => setFindQuery({ volumeMode: value as typeof query.volumeMode })}
					options={[
						{ value: 'single', label: t('dialog.value'), attrs: { 'data-vel-mode': 'single' } },
						{ value: 'range', label: t('dialog.range'), attrs: { 'data-vel-mode': 'range' } },
					]}
				/>
			</FieldRow>

			{query.volumeMode === 'single' ? (
				<FieldRow class="find-row find-row-sub find-vel-single" id="find-vel-single">
					<TextField
						class="find-num"
						mono
						inputMode="numeric"
						id="find-vel-eq"
						placeholder={t('dialog.noLimit')}
						ariaLabel={t('dialog.volume')}
						value={query.volumePercent === null ? '' : String(query.volumePercent)}
						onChange={(value) => setVolumePercent('volumePercent', value)}
					/>
				</FieldRow>
			) : (
				<FieldRow class="find-row find-row-sub find-vel-range" id="find-vel-range">
					<TextField
						class="find-num"
						mono
						inputMode="numeric"
						id="find-vel-min"
						ariaLabel={`${t('dialog.volume')} ${t('dialog.from')}`}
						value={String(query.volumeFromPercent)}
						onChange={(value) => setVolumePercent('volumeFromPercent', value)}
					/>
					<Icon name="ArrowRight" size={11} class="find-range-sep" />
					<TextField
						class="find-num"
						mono
						inputMode="numeric"
						id="find-vel-max"
						ariaLabel={`${t('dialog.volume')} ${t('dialog.to')}`}
						value={String(query.volumeToPercent)}
						onChange={(value) => setVolumePercent('volumeToPercent', value)}
					/>
				</FieldRow>
			)}

			<div class="find-result-bar">
				<IconButton
					id="find-prev"
					size="sm"
					variant="default"
					icon="ArrowUp"
					title={t('find.previous')}
					softDisabled={results.length < 2}
					onClick={() => {
						if (results.length >= 2) stepFind(-1);
						else refuse(t('find.previous'));
					}}
				/>
				<span class="find-count" id="find-result-count">
					{count}
				</span>
				<IconButton
					id="find-next"
					size="sm"
					variant="default"
					icon="ArrowDown"
					title={t('find.next')}
					softDisabled={results.length < 2}
					onClick={() => {
						if (results.length >= 2) stepFind(1);
						else refuse(t('find.next'));
					}}
				/>
				<Button
					class="find-select-all"
					id="find-select-all"
					size="sm"
					softDisabled={results.length === 0}
					onClick={() => {
						if (results.length > 0) selectAllMatches();
						else refuse(t('dialog.find.scopeAll'));
					}}
				>
					{t('dialog.find.scopeAll')}
				</Button>
				<Button size="sm" id="find-reset" onClick={() => resetFind()}>
					{t('dialog.reset')}
				</Button>
				<Button size="sm" id="find-clear-all" onClick={() => clearFindCriteria()}>
					{t('dialog.find.clearResults')}
				</Button>
			</div>

			{mode === 'replace' ? (
				<Section class="find-replace-area" id="find-replace-area" title={t('dialog.replaceWith')}>
					<FieldRow class="find-row" label={t('dialog.timbre')}>
						<Button
							class="find-pick-btn"
							id="find-replace-inst-btn"
							onClick={() => togglePicker('replaceInstrument')}
						>
							{t('dialog.selectTimbre')}
						</Button>
						<span
							class={`find-pick-sum${replacement.instrument === null ? ' is-default' : ''}`}
							id="find-replace-inst-sum"
						>
							{replacement.instrument === null
								? t('dialog.unchanged')
								: choiceById.get(replacement.instrument)?.label ?? `${t('dialog.timbre')} ${replacement.instrument}`}
						</span>
						{picker === 'replaceInstrument' ? renderPicker() : null}
					</FieldRow>

					<FieldRow class="find-row" label={t('dialog.pitch')}>
						<Button
							class="find-pick-btn"
							id="find-replace-key-btn"
							onClick={() => togglePicker('replaceKey')}
						>
							{t('dialog.selectPitch')}
						</Button>
						<span
							class={`find-pick-sum${replacement.key === null ? ' is-default' : ''}`}
							id="find-replace-key-sum"
						>
							{replacement.key === null ? t('dialog.unchanged') : keyLabel(replacement.key)}
						</span>
						{picker === 'replaceKey' ? renderPicker() : null}
					</FieldRow>

					<FieldRow class="find-row" label={t('dialog.volume')}>
						<TextField
							class="find-num"
							mono
							inputMode="numeric"
							id="find-replace-velocity"
							placeholder={t('dialog.unchanged')}
							ariaLabel={t('dialog.volume')}
							value={replacement.volumePercent === null ? '' : String(replacement.volumePercent)}
							onChange={(input) => {
								const value = parseNumber(input);
								setReplaceValues({ volumePercent: value === null ? null : clamp(value, 0, 100) });
							}}
						/>
					</FieldRow>

					<div class="find-actions">
						<Button
							size="sm"
							id="find-replace-current"
							softDisabled={results.length === 0 || !canReplace}
							onClick={() => {
								if (results.length === 0 || !canReplace) return refuse(t('dialog.replaceCurrent'));
								if (!replaceCurrentMatch()) refuse(t('dialog.replaceCurrent'));
							}}
						>
							{t('dialog.replaceCurrent')}
						</Button>
						<Button
							size="sm"
							variant="primary"
							id="find-replace-all"
							softDisabled={results.length === 0 || !canReplace}
							onClick={() => {
								if (results.length === 0 || !canReplace) return refuse(t('dialog.replaceAll'));
								const changed = replaceAllMatches();
								if (changed === 0) {
									showHint({ key: 'find.replace', icon: 'ArrowLeftRight', label: t('dialog.replaceAll'), value: t('hint.noChange'), tone: 'warning' }, 'pointer');
								}
							}}
						>
							{t('dialog.replaceAll')}
						</Button>
					</div>
				</Section>
			) : null}
		</Dialog>
	);
}
