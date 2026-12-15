/**
 * The creation-assist panel: placement, eraser and selection settings for the current tool.
 *
 * Only the section for the active tool is shown. Settings are projections of the assist store;
 * every control writes through its clamped setter. The panel is draggable by its header, closes on
 * Escape or its close button, and on narrow screens dims the page behind it.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import type { ComponentChildren } from 'preact';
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
	setNormalVelocity,
	setSustainEase,
	setSustainGap,
	setSustainLength,
	setSustainMinVelocity,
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
import { Button, Icon, IconButton, NumberField, Tabs, Toggle } from '@/ui/primitives';
import './assist.css';

registerAssistCommands();

const CHAIN_FIELDS: readonly { key: ChainSimilarityKey; label: TextKey }[] = [
	{ key: 'instrument', label: 'assist.chain.timbre' },
	{ key: 'key', label: 'assist.chain.pitch' },
	{ key: 'velocity', label: 'assist.chain.velocity' },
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
		const node = panel.current;
		const button = document.getElementById('btn-assist');
		if (!node || !button) return;
		const width = node.offsetWidth || 300;
		const rect = button.getBoundingClientRect();
		const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
		const top = Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - 60));
		setPosition({ left, top });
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
							icon={<Icon name="X" />}
							onClick={(event) => {
								event.stopPropagation();
								closeAssistPanel();
							}}
						/>
					</div>
					<div class="assist-body">
						<section class="assist-section" id="assist-section-brush" hidden={!showBrush}>
							<Tabs
								ariaLabel={t('assist.title')}
								value={brush.mode}
								onChange={(id) => setBrushMode(id as typeof brush.mode)}
								tabs={[
									{ id: 'normal', label: t('assist.brush.normal') },
									{ id: 'sustain', label: t('assist.brush.sustain') },
								]}
							/>
							<div class="assist-pane" id="assist-tab-normal" hidden={brush.mode !== 'normal'}>
								<SettingRow label={t('assist.brush.velocity')}>
									<NumberField
										id="assist-normal-velocity"
										class="assist-field"
										min={1}
										max={100}
										step={1}
										value={brush.normal.velocity}
										ariaLabel={t('assist.brush.velocity')}
										onChange={setNormalVelocity}
									/>
								</SettingRow>
							</div>
							<div class="assist-pane" id="assist-tab-sustain" hidden={brush.mode !== 'sustain'}>
								<SettingRow label={t('assist.brush.showPreview')}>
									<Toggle
										id="assist-sustain-preview"
										checked={sustain.preview}
										ariaLabel={t('assist.brush.showPreview')}
										onChange={setSustainPreview}
									/>
								</SettingRow>
								<SettingRow label={t('assist.brush.sustainLength')}>
									<NumberField
										id="assist-sustain-length"
										class="assist-field"
										min={0}
										max={64}
										step={1}
										value={sustain.length}
										ariaLabel={t('assist.brush.sustainLength')}
										onChange={setSustainLength}
									/>
								</SettingRow>
								<ChoiceLabel label={t('assist.brush.overlap')} />
								<div class="assist-choices" id="assist-overwrite-seg">
									{OVERLAP_MODES.map(([value, label]) => (
										<Button
											key={value}
											size="sm"
											variant={sustain.overlap === value ? 'primary' : 'ghost'}
											pressed={sustain.overlap === value}
											onClick={() => setSustainOverlap(value)}
										>
											{t(label)}
										</Button>
									))}
								</div>
								<SettingRow id="assist-shrink-gap-row" label={t('assist.brush.gapLength')} hidden={sustain.overlap !== 'shrink'}>
									<NumberField
										id="assist-sustain-gap"
										class="assist-field"
										min={0}
										max={64}
										step={1}
										value={sustain.gap}
										ariaLabel={t('assist.brush.gapLength')}
										onChange={setSustainGap}
									/>
								</SettingRow>
								<ChoiceLabel label={t('assist.volumeMode')} />
								<div class="assist-choices" id="assist-volmode-seg">
									{VOLUME_MODES.map(([value, label]) => (
										<Button
											key={value}
											size="sm"
											variant={sustain.volumeMode === value ? 'primary' : 'ghost'}
											pressed={sustain.volumeMode === value}
											onClick={() => setSustainVolumeMode(value)}
										>
											{t(label)}
										</Button>
									))}
								</div>
								<div id="assist-fade-options" hidden={sustain.volumeMode !== 'custom'}>
									<SettingRow label={t('assist.minVelocity')}>
										<NumberField
											id="assist-sustain-minvel"
											class="assist-field"
											min={1}
											max={100}
											step={1}
											value={sustain.minVel}
											ariaLabel={t('assist.minVelocity')}
											onChange={setSustainMinVelocity}
										/>
									</SettingRow>
									<ChoiceLabel label={t('assist.brush.fadeStyle')} />
									<div class="assist-choices" id="assist-ease-seg">
										{EASES.map((entry) => (
											<Button
												key={entry.value}
												size="sm"
												variant={sustain.ease === entry.value ? 'primary' : 'ghost'}
												pressed={sustain.ease === entry.value}
												onClick={() => setSustainEase(entry.value)}
											>
												{t(entry.label)}
											</Button>
										))}
									</div>
								</div>
							</div>
						</section>

						<section class="assist-section" id="assist-section-eraser" hidden={!showEraser}>
							<Tabs
								ariaLabel={t('tool.eraser')}
								value={eraser.mode}
								onChange={(id) => setEraserMode(id as typeof eraser.mode)}
								tabs={[
									{ id: 'single', label: t('assist.eraser.single') },
									{ id: 'area', label: t('assist.eraser.area') },
									{ id: 'chain', label: t('assist.eraser.chain') },
								]}
							/>
							<div class="assist-pane" id="assist-tab-single" hidden={eraser.mode !== 'single'}>
								<p class="assist-note">{t('assist.eraser.singleHint')}</p>
							</div>
							<div class="assist-pane" id="assist-tab-area" hidden={eraser.mode !== 'area'}>
								<SettingRow label={t('assist.eraser.radius')}>
									<NumberField
										id="assist-area-radius"
										class="assist-field"
										min={0}
										max={32}
										step={1}
										value={eraser.area.radius}
										ariaLabel={t('assist.eraser.radius')}
										onChange={setAreaRadius}
									/>
								</SettingRow>
								<ChoiceLabel label={t('assist.eraser.shape')} />
								<div class="assist-choices" id="assist-area-shape-seg">
									{SHAPES.map(([value, label]) => (
										<Button
											key={value}
											size="sm"
											variant={eraser.area.shape === value ? 'primary' : 'ghost'}
											pressed={eraser.area.shape === value}
											onClick={() => setAreaShape(value)}
										>
											{t(label)}
										</Button>
									))}
								</div>
							</div>
							<div class="assist-pane" id="assist-tab-chain" hidden={eraser.mode !== 'chain'}>
								<ChoiceLabel label={t('assist.chain.matchFields')} />
								<div class="assist-choices assist-chain" id="assist-chain-similar-seg">
									{CHAIN_FIELDS.map((field) => (
										<Button
											key={field.key}
											size="sm"
											variant={eraser.chain.sim[field.key] ? 'primary' : 'ghost'}
											pressed={eraser.chain.sim[field.key]}
											onClick={() => setChainSimilarity(field.key, !eraser.chain.sim[field.key])}
										>
											{t(field.label)}
										</Button>
									))}
								</div>
								<SettingRow label={t('assist.chain.limit')}>
									<NumberField
										id="assist-chain-limit"
										class="assist-field"
										min={1}
										max={1024}
										step={1}
										value={eraser.chain.limit}
										ariaLabel={t('assist.chain.limit')}
										onChange={setChainLimit}
									/>
								</SettingRow>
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
								icon={<Icon name="Search" />}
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

function SettingRow(props: {
	id?: string;
	label: string;
	hidden?: boolean;
	children: ComponentChildren;
}) {
	return (
		<div class="assist-row" id={props.id} hidden={props.hidden}>
			<span class="assist-label">{props.label}</span>
			{props.children}
		</div>
	);
}

function ChoiceLabel(props: { label: string }) {
	return <div class="assist-choice-label">{props.label}</div>;
}

function AssistDialogHost() {
	const kind = assistDialog.value;
	if (kind === null) return null;
	const close = (): void => closeAssistDialog();
	if (kind === 'sustain-fill') return <SustainFillDialog onClose={close} />;
	if (kind === 'clear-sustain') return <ClearSustainDialog onClose={close} />;
	if (kind === 'pitch-shift') return <PitchShiftDialog onClose={close} />;
	return <ArpeggioDialog onClose={close} />;
}
