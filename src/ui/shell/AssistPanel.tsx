/**
 * The creation-assist panel: placement, eraser and selection settings for the current tool.
 *
 * Only the section for the active tool is shown. Settings are projections of the assist store;
 * every control writes through its clamped setter. The panel is draggable by its header, closes on
 * Escape or its close button, and on narrow screens dims the page behind it.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { runCommand } from '@/app/commands';
import { assistDialog, closeAssistDialog, closeAssistPanel, registerAssistCommands } from '@/app/commands/assist';
import { t, type TextKey } from '@/app/i18n';
import {
	assistConfig,
	assistOpen,
	setAreaRadius,
	setAreaShape,
	setBrushMode,
	setChainLimit,
	setChainSimilarity,
	setEraserMode,
	setNormalVolumePercent,
	setSustainEase,
	setSustainGap,
	setSustainLength,
	setSustainMinVolumePercent,
	setSustainOverlap,
	setSustainPreview,
	setSustainVolumeMode,
	type ChainSimilarityKey,
	type SustainEase,
} from '@/app/store/assist';
import type { IconName } from '@/app/icons';
import { tool } from '@/app/store/tool';
import { ArpeggioDialog } from '@/ui/dialogs/ArpeggioDialog';
import { ClearSustainDialog } from '@/ui/dialogs/ClearSustainDialog';
import { PitchShiftDialog } from '@/ui/dialogs/PitchShiftDialog';
import { SustainFillDialog } from '@/ui/dialogs/SustainFillDialog';
import { Button, Checkbox, FieldRow, Icon, IconButton, NumberField, SegmentedControl } from '@/ui/primitives';
import './assist.css';

registerAssistCommands();

const CHAIN_FIELDS: readonly { key: ChainSimilarityKey; label: TextKey }[] = [
	{ key: 'instrument', label: 'assist.chain.timbre' },
	{ key: 'key', label: 'assist.chain.pitch' },
	{ key: 'gain', label: 'assist.chain.volume' },
];

const EASES: readonly { value: SustainEase; label: TextKey }[] = [
	{ value: 'linear', label: 'assist.ease.linear' },
	{ value: 'easeIn', label: 'assist.ease.easeIn' },
	{ value: 'easeOut', label: 'assist.ease.easeOut' },
	{ value: 'quadIn', label: 'assist.ease.quadIn' },
	{ value: 'quadOut', label: 'assist.ease.quadOut' },
];

const OVERLAP_MODES = [
	['overwrite', 'assist.overlap.overwrite'],
	['shrink', 'assist.overlap.shrink'],
	['skip', 'assist.overlap.skip'],
] as const;

const VOLUME_MODES = [
	['off', 'assist.volumeMode.off'],
	['custom', 'assist.volumeMode.custom'],
	['timbre', 'assist.volumeMode.timbre'],
] as const;

const SHAPES = [
	['circle', 'assist.shape.circle'],
	['square', 'assist.shape.square'],
] as const;

export function AssistPanel() {
	const open = assistOpen.value;
	const dialog = assistDialog.value;
	const config = assistConfig.value;
	const brush = config.brush;
	const sustain = brush.sustain;
	const eraser = config.eraser;
	const currentTool = tool.value;
	const panel = useRef<HTMLDivElement>(null);
	const header = useRef<HTMLDivElement>(null);
	const drag = useRef<{ dx: number; dy: number } | null>(null);
	const [position, setPosition] = useState({ left: 0, top: 0 });
	const [narrow, setNarrow] = useState(() => window.innerWidth <= 768);

	useLayoutEffect(() => {
		if (!open) return;
		const place = (): void => {
			const node = panel.current;
			const button = document.getElementById('btn-assist');
			if (!node || !button) return;
			const width = node.offsetWidth || 300;
			const height = node.offsetHeight || 200;
			const rect = button.getBoundingClientRect();
			const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
			const top = Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - Math.min(height, 60) - 8));
			setPosition({ left, top });
		};
		place();
		window.addEventListener('resize', place);
		return () => window.removeEventListener('resize', place);
	}, [open]);

	useEffect(() => {
		const query = window.matchMedia('(max-width: 768px)');
		const sync = (): void => setNarrow(query.matches);
		sync();
		query.addEventListener('change', sync);
		return () => query.removeEventListener('change', sync);
	}, []);

	useEffect(() => {
		if (!open) return;
		function onKeyDown(event: KeyboardEvent): void {
			if (event.key !== 'Escape') return;
			closeAssistPanel();
		}
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [open]);

	function onHeaderPointerDown(event: PointerEvent): void {
		const target = event.target instanceof Element ? event.target : null;
		if (target?.closest('.assist-close')) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		const node = panel.current;
		if (!node) return;
		drag.current = { dx: event.clientX - node.offsetLeft, dy: event.clientY - node.offsetTop };
		header.current?.setPointerCapture(event.pointerId);
		event.preventDefault();
	}

	function onHeaderPointerMove(event: PointerEvent): void {
		if (!drag.current) return;
		const width = panel.current?.offsetWidth ?? 300;
		const height = panel.current?.offsetHeight ?? 200;
		setPosition({
			left: Math.max(4, Math.min(window.innerWidth - width - 4, event.clientX - drag.current.dx)),
			top: Math.max(4, Math.min(window.innerHeight - height - 4, event.clientY - drag.current.dy)),
		});
	}

	function onHeaderPointerUp(event: PointerEvent): void {
		if (!drag.current) return;
		drag.current = null;
		if (header.current?.hasPointerCapture(event.pointerId)) {
			header.current.releasePointerCapture(event.pointerId);
		}
	}

	const showBrush = currentTool === 'brush' || currentTool === 'default';
	const showEraser = currentTool === 'eraser';
	const showSelect = currentTool === 'select';
	const showEmpty = currentTool === 'performance';

	if (!open && !dialog) return null;

	return createPortal(
		<>
			{open && narrow ? (
				<div class="assist-mask" onClick={closeAssistPanel} />
			) : null}
			{open ? (
				<div
					class="assist-panel"
					id="assist-panel"
					ref={panel}
					aria-hidden="false"
					style={`left:${position.left}px;top:${position.top}px`}
				>
					<div
						class="assist-head"
						id="assist-panel-header"
						ref={header}
						onPointerDown={onHeaderPointerDown}
						onPointerMove={onHeaderPointerMove}
						onPointerUp={onHeaderPointerUp}
						onPointerCancel={onHeaderPointerUp}
					>
						<Icon name="Sparkles" class="assist-head-icon" />
						<span class="assist-head-title">{t('assist.title')}</span>
						<IconButton
							id="assist-panel-close"
							class="assist-close"
							size="sm"
							variant="ghost"
							title={t('assist.close')}
							icon="X"
							onClick={(event) => {
								event.stopPropagation();
								closeAssistPanel();
							}}
						/>
					</div>
					<div class="assist-body">
						<section class="assist-section" id="assist-section-brush" hidden={!showBrush}>
							<SegmentedControl
								size="sm"
								fill
								ariaLabel={t('assist.title')}
								value={brush.mode}
								onChange={(value) => setBrushMode(value as typeof brush.mode)}
								options={[
									{ value: 'normal', label: t('assist.brush.normal') },
									{ value: 'sustain', label: t('assist.brush.sustain') },
								]}
							/>
							<div class="assist-pane" id="assist-tab-normal" hidden={brush.mode !== 'normal'}>
								<FieldRow class="assist-row" label={t('assist.brush.noteVolume')}>
									<NumberField
										variant="slider"
										id="assist-normal-velocity"
										class="assist-field"
										min={0}
										max={100}
										step={1}
										suffix="%"
										value={brush.normal.volumePercent}
										ariaLabel={t('assist.brush.noteVolume')}
										onChange={setNormalVolumePercent}
									/>
								</FieldRow>
							</div>
							<div class="assist-pane" id="assist-tab-sustain" hidden={brush.mode !== 'sustain'}>
								<FieldRow class="assist-row" label={t('assist.brush.showPreview')}>
									<Checkbox
										id="assist-sustain-preview"
										checked={sustain.preview}
										ariaLabel={t('assist.brush.showPreview')}
										onChange={setSustainPreview}
									/>
								</FieldRow>
								<FieldRow class="assist-row" label={t('assist.brush.sustainLength')}>
									<NumberField
										variant="slider"
										id="assist-sustain-length"
										class="assist-field"
										min={0}
										max={64}
										step={1}
										value={sustain.length}
										ariaLabel={t('assist.brush.sustainLength')}
										onChange={setSustainLength}
									/>
								</FieldRow>
								<FieldRow class="assist-choice-row" layout="stacked" label={t('assist.brush.overlap')}>
									<SegmentedControl
										id="assist-overwrite-seg"
										size="sm"
										fill
										ariaLabel={t('assist.brush.overlap')}
										value={sustain.overlap}
										onChange={(value) => setSustainOverlap(value as typeof sustain.overlap)}
										options={OVERLAP_MODES.map(([value, label]) => ({ value, label: t(label) }))}
									/>
								</FieldRow>
								<FieldRow
									id="assist-shrink-gap-row"
									class="assist-row"
									label={t('assist.brush.gapLength')}
									hidden={sustain.overlap !== 'shrink'}
								>
									<NumberField
										variant="slider"
										id="assist-sustain-gap"
										class="assist-field"
										min={0}
										max={64}
										step={1}
										value={sustain.gap}
										ariaLabel={t('assist.brush.gapLength')}
										onChange={setSustainGap}
									/>
								</FieldRow>
								<FieldRow class="assist-choice-row" layout="stacked" label={t('assist.volumeMode')}>
									<SegmentedControl
										id="assist-volmode-seg"
										size="sm"
										fill
										ariaLabel={t('assist.volumeMode')}
										value={sustain.volumeMode}
										onChange={(value) => setSustainVolumeMode(value as typeof sustain.volumeMode)}
										options={VOLUME_MODES.map(([value, label]) => ({ value, label: t(label) }))}
									/>
								</FieldRow>
								<div id="assist-fade-options" hidden={sustain.volumeMode !== 'custom'}>
									<FieldRow class="assist-row" label={t('assist.minVolume')}>
										<NumberField
											id="assist-sustain-minvel"
											class="assist-field"
											min={0}
											max={100}
											step={1}
											suffix="%"
											value={sustain.minVolumePercent}
											ariaLabel={t('assist.minVolume')}
											onChange={setSustainMinVolumePercent}
										/>
									</FieldRow>
									<FieldRow class="assist-choice-row" layout="stacked" label={t('assist.brush.fadeStyle')}>
										<SegmentedControl
											id="assist-ease-seg"
											size="sm"
											wrap
											ariaLabel={t('assist.brush.fadeStyle')}
											value={sustain.ease}
											onChange={(value) => setSustainEase(value as typeof sustain.ease)}
											options={EASES.map((entry) => ({ value: entry.value, label: t(entry.label) }))}
										/>
									</FieldRow>
								</div>
							</div>
						</section>

						<section class="assist-section" id="assist-section-eraser" hidden={!showEraser}>
							<SegmentedControl
								size="sm"
								fill
								ariaLabel={t('tool.eraser')}
								value={eraser.mode}
								onChange={(value) => setEraserMode(value as typeof eraser.mode)}
								options={[
									{ value: 'single', label: t('assist.eraser.single') },
									{ value: 'area', label: t('assist.eraser.area') },
									{ value: 'chain', label: t('assist.eraser.chain') },
								]}
							/>
							<div class="assist-pane" id="assist-tab-single" hidden={eraser.mode !== 'single'}>
								<p class="assist-note">{t('assist.eraser.singleHint')}</p>
							</div>
							<div class="assist-pane" id="assist-tab-area" hidden={eraser.mode !== 'area'}>
								<FieldRow class="assist-row" label={t('assist.eraser.radius')}>
									<NumberField
										variant="slider"
										id="assist-area-radius"
										class="assist-field"
										min={0}
										max={32}
										step={1}
										value={eraser.area.radius}
										ariaLabel={t('assist.eraser.radius')}
										onChange={setAreaRadius}
									/>
								</FieldRow>
								<FieldRow class="assist-choice-row" layout="stacked" label={t('assist.eraser.shape')}>
									<SegmentedControl
										id="assist-area-shape-seg"
										size="sm"
										fill
										ariaLabel={t('assist.eraser.shape')}
										value={eraser.area.shape}
										onChange={(value) => setAreaShape(value as typeof eraser.area.shape)}
										options={SHAPES.map(([value, label]) => ({ value, label: t(label) }))}
									/>
								</FieldRow>
							</div>
							<div class="assist-pane" id="assist-tab-chain" hidden={eraser.mode !== 'chain'}>
								<FieldRow class="assist-choice-row" layout="stacked" label={t('assist.chain.matchFields')}>
									<div class="assist-check-group" id="assist-chain-similar-seg">
										{CHAIN_FIELDS.map((field) => (
											<Checkbox
												key={field.key}
												checked={eraser.chain.sim[field.key]}
												label={t(field.label)}
												onChange={(on) => setChainSimilarity(field.key, on)}
											/>
										))}
									</div>
								</FieldRow>
								<FieldRow class="assist-row" label={t('assist.chain.limit')}>
									<NumberField
										variant="slider"
										id="assist-chain-limit"
										class="assist-field"
										min={1}
										max={1024}
										step={1}
										value={eraser.chain.limit}
										ariaLabel={t('assist.chain.limit')}
										onChange={setChainLimit}
									/>
								</FieldRow>
							</div>
						</section>

						<section class="assist-section" id="assist-section-select" hidden={!showSelect}>
							{SELECT_FUNCTIONS.map((entry) => (
								<div class="assist-func" key={entry.id}>
									<div class="assist-func-head">
										<Icon name={entry.icon} class="assist-func-icon" />
										<span class="assist-func-title">{t(entry.title)}</span>
									</div>
									<p class="assist-func-desc">{t(entry.desc)}</p>
									<Button
										id={entry.id}
										size="sm"
										class="assist-action"
										onClick={() => runCommand(entry.command)}
									>
										{t('assist.openSettings')}
									</Button>
								</div>
							))}
							<Button
								id="assist-find-btn"
								size="sm"
								class="assist-find"
								icon="Search"
								onClick={() => {
									closeAssistPanel();
									runCommand('find.open');
								}}
							>
								{t('assist.findNotes')}
							</Button>
						</section>

						<section class="assist-section" id="assist-section-empty" hidden={!showEmpty}>
							<p class="assist-empty">{t('assist.empty')}</p>
						</section>
					</div>
				</div>
			) : null}
			<AssistDialogHost />
		</>,
		document.body,
	);
}

const SELECT_FUNCTIONS: readonly { id: string; title: TextKey; desc: TextKey; command: string; icon: IconName }[] = [
	{
		id: 'assist-open-sustain-fill',
		title: 'assist.sustainFill.title',
		desc: 'assist.sustainFill.desc',
		command: 'assist.sustainFill',
		icon: 'PaintBucket',
	},
	{
		id: 'assist-open-clear-sustain',
		title: 'assist.clearSustain.title',
		desc: 'assist.clearSustain.desc',
		command: 'assist.clearSustain',
		icon: 'Eraser',
	},
	{
		id: 'assist-open-pitch-shift',
		title: 'assist.pitchShift.title',
		desc: 'assist.pitchShift.desc',
		command: 'assist.pitchShift',
		icon: 'Music',
	},
	{
		id: 'assist-open-arpeggio',
		title: 'assist.arpeggio.title',
		desc: 'assist.arpeggio.desc',
		command: 'assist.arpeggio',
		icon: 'ArrowUpDown',
	},
];

function AssistDialogHost() {
	const kind = assistDialog.value;
	if (kind === null) return null;
	const close = (): void => closeAssistDialog();
	if (kind === 'sustain-fill') return <SustainFillDialog onClose={close} />;
	if (kind === 'clear-sustain') return <ClearSustainDialog onClose={close} />;
	if (kind === 'pitch-shift') return <PitchShiftDialog onClose={close} />;
	return <ArpeggioDialog onClose={close} />;
}
