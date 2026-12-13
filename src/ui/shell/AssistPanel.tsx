/**
 * The creation-assist floating panel: the settings each pointer tool reads while placing or erasing.
 *
 * The markup keeps the legacy ids and classes, so the ported stylesheet draws the same panel, tabs,
 * segmented rows and function blocks. Only the section for the current tool is shown: brush and
 * default share the placement settings, eraser has its own, select has the four operations and find,
 * and performance has the legacy empty state.
 *
 * Settings are store projections; every control writes through a clamped store setter, which saves
 * and hands the object to the roll. The panel is draggable by its header, closes on Escape or its
 * own button, and shows the legacy mask below 769 px. Dialogs are portalled with the panel so the
 * fixed positioning is never relative to the blurred toolbar.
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
import { tool } from '@/app/store/tool';
import { ArpeggioDialog } from '@/ui/dialogs/ArpeggioDialog';
import { ClearSustainDialog } from '@/ui/dialogs/ClearSustainDialog';
import { PitchShiftDialog } from '@/ui/dialogs/PitchShiftDialog';
import { SustainFillDialog } from '@/ui/dialogs/SustainFillDialog';

// The toolbar mounts this module before the first render; registering here keeps the ids usable
// even when the shell's boot list has not been updated yet. main.tsx may call it again harmlessly.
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
		if (target?.closest('.assist-panel-close')) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		const node = panel.current;
		if (!node) return;
		drag.current = { dx: event.clientX - node.offsetLeft, dy: event.clientY - node.offsetTop };
		header.current?.setPointerCapture(event.pointerId);
		event.preventDefault();
	}

	function onHeaderPointerMove(event: PointerEvent): void {
		const session = drag.current;
		if (!session) return;
		setPosition({
			left: Math.max(0, event.clientX - session.dx),
			top: Math.max(0, event.clientY - session.dy),
		});
	}

	function onHeaderPointerUp(event: PointerEvent): void {
		drag.current = null;
		if (header.current?.hasPointerCapture(event.pointerId)) {
			header.current.releasePointerCapture(event.pointerId);
		}
	}

	function readNumber(event: Event, min: number, max: number, fallback: number, apply: (value: number) => void): void {
		const parsed = Number.parseInt((event.target as HTMLInputElement).value, 10);
		apply(Number.isNaN(parsed) ? fallback : Math.max(min, Math.min(max, parsed)));
	}

	const showBrush = currentTool === 'brush' || currentTool === 'default';
	const showEraser = currentTool === 'eraser';
	const showSelect = currentTool === 'select';
	const showEmpty = currentTool === 'performance';

	if (!open && !dialog) return null;

	return createPortal(
		<>
			{open && narrow ? (
				<div
					class="assist-panel-mask"
					id="assist-panel-mask"
					style="display:block !important;position:fixed;inset:0;z-index:100299;background:rgba(0,0,0,0.32)"
					onClick={closeAssistPanel}
				/>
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
						class="assist-panel-header"
						id="assist-panel-header"
						ref={header}
						onPointerDown={onHeaderPointerDown}
						onPointerMove={onHeaderPointerMove}
						onPointerUp={onHeaderPointerUp}
						onPointerCancel={onHeaderPointerUp}
					>
						<i class="fa-solid fa-wand-magic-sparkles" style="margin-right:6px;" />
						<span>{t('assist.title')}</span>
						<button
							class="assist-panel-close"
							id="assist-panel-close"
							title={t('assist.close')}
							onClick={(event) => {
								event.stopPropagation();
								closeAssistPanel();
							}}
						>
							&times;
						</button>
					</div>
					<div class="assist-panel-body">
						<div
							class="assist-section"
							id="assist-section-brush"
							style={showBrush ? undefined : 'display:none;'}
						>
							<div class="assist-tabs">
								<button
									class={`assist-tab${brush.mode === 'normal' ? ' active' : ''}`}
									data-assist-tab="normal"
									onClick={() => setBrushMode('normal')}
								>
									{t('assist.brush.normal')}
								</button>
								<button
									class={`assist-tab${brush.mode === 'sustain' ? ' active' : ''}`}
									data-assist-tab="sustain"
									onClick={() => setBrushMode('sustain')}
								>
									{t('assist.brush.sustain')}
								</button>
							</div>
							<div
								class="assist-tab-body"
								id="assist-tab-normal"
								style={brush.mode === 'normal' ? undefined : 'display:none;'}
							>
								<div class="assist-row">
									<label>{t('assist.brush.velocity')}</label>
									<input
										class="assist-number"
										type="number"
										id="assist-normal-velocity"
										min="1"
										max="100"
										step="1"
										value={String(brush.normal.velocity)}
										onInput={(event) => readNumber(event, 1, 100, 100, setNormalVelocity)}
									/>
								</div>
							</div>
							<div
								class="assist-tab-body"
								id="assist-tab-sustain"
								style={brush.mode === 'sustain' ? undefined : 'display:none;'}
							>
								<div class="assist-row">
									<label>{t('assist.brush.showPreview')}</label>
									<button
										class={`assist-toggle${sustain.preview ? ' active' : ''}`}
										id="assist-sustain-preview"
										type="button"
										onClick={() => setSustainPreview(!sustain.preview)}
									>
										{sustain.preview ? t('assist.toggleOn') : t('assist.toggleOff')}
									</button>
								</div>
								<div class="assist-row">
									<label>{t('assist.brush.sustainLength')}</label>
									<input
										class="assist-number"
										type="number"
										id="assist-sustain-length"
										min="0"
										max="64"
										step="1"
										value={String(sustain.length)}
										onInput={(event) => readNumber(event, 0, 64, 5, setSustainLength)}
									/>
								</div>
								<div class="assist-row">
									<label>{t('assist.brush.overlap')}</label>
								</div>
								<div class="assist-seg" id="assist-overwrite-seg">
									{([
										['overwrite', 'assist.overlap.overwrite'],
										['shrink', 'assist.overlap.shrink'],
										['skip', 'assist.overlap.skip'],
									] as const).map(([value, label]) => (
										<button
											key={value}
											class={`assist-seg-btn${sustain.overlap === value ? ' active' : ''}`}
											data-assist-overwrite={value}
											onClick={() => setSustainOverlap(value as typeof sustain.overlap)}
										>
											{t(label)}
										</button>
									))}
								</div>
								<div
									class="assist-row"
									id="assist-shrink-gap-row"
									style={sustain.overlap === 'shrink' ? undefined : 'display:none;'}
								>
									<label>{t('assist.brush.gapLength')}</label>
									<input
										class="assist-number"
										type="number"
										id="assist-sustain-gap"
										min="0"
										max="64"
										step="1"
										value={String(sustain.gap)}
										onInput={(event) => readNumber(event, 0, 64, 0, setSustainGap)}
									/>
								</div>
								<div class="assist-row">
									<label>{t('assist.volumeMode')}</label>
								</div>
								<div class="assist-seg" id="assist-volmode-seg">
									{([
										['off', 'assist.volumeMode.off'],
										['custom', 'assist.volumeMode.custom'],
										['timbre', 'assist.volumeMode.timbre'],
									] as const).map(([value, label]) => (
										<button
											key={value}
											class={`assist-seg-btn${sustain.volumeMode === value ? ' active' : ''}`}
											data-assist-volmode={value}
											onClick={() => setSustainVolumeMode(value as typeof sustain.volumeMode)}
										>
											{t(label)}
										</button>
									))}
								</div>
								<div
									class="assist-fade-options"
									id="assist-fade-options"
									style={sustain.volumeMode === 'custom' ? undefined : 'display:none;'}
								>
									<div class="assist-row">
										<label>{t('assist.minVelocity')}</label>
										<input
											class="assist-number"
											type="number"
											id="assist-sustain-minvel"
											min="1"
											max="100"
											step="1"
											value={String(sustain.minVel)}
											onInput={(event) => readNumber(event, 1, 100, 10, setSustainMinVelocity)}
										/>
									</div>
									<div class="assist-row">
										<label>{t('assist.brush.fadeStyle')}</label>
									</div>
									<div class="assist-seg" id="assist-ease-seg">
										{EASES.map((entry) => (
											<button
												key={entry.value}
												class={`assist-seg-btn${sustain.ease === entry.value ? ' active' : ''}`}
												data-assist-ease={entry.value}
												onClick={() => setSustainEase(entry.value)}
											>
												{t(entry.label)}
											</button>
										))}
									</div>
								</div>
							</div>
						</div>

						<div
							class="assist-section"
							id="assist-section-eraser"
							style={showEraser ? undefined : 'display:none;'}
						>
							<div class="assist-tabs">
								<button
									class={`assist-tab${eraser.mode === 'single' ? ' active' : ''}`}
									data-assist-tab="single"
									onClick={() => setEraserMode('single')}
								>
									{t('assist.eraser.single')}
								</button>
								<button
									class={`assist-tab${eraser.mode === 'area' ? ' active' : ''}`}
									data-assist-tab="area"
									onClick={() => setEraserMode('area')}
								>
									{t('assist.eraser.area')}
								</button>
								<button
									class={`assist-tab${eraser.mode === 'chain' ? ' active' : ''}`}
									data-assist-tab="chain"
									onClick={() => setEraserMode('chain')}
								>
									{t('assist.eraser.chain')}
								</button>
							</div>
							<div
								class="assist-tab-body"
								id="assist-tab-single"
								style={eraser.mode === 'single' ? undefined : 'display:none;'}
							>
								<div class="assist-row">
									<label>{t('assist.eraser.singleHint')}</label>
								</div>
							</div>
							<div
								class="assist-tab-body"
								id="assist-tab-area"
								style={eraser.mode === 'area' ? undefined : 'display:none;'}
							>
								<div class="assist-row">
									<label>{t('assist.eraser.radius')}</label>
									<input
										class="assist-number"
										type="number"
										id="assist-area-radius"
										min="0"
										max="32"
										step="1"
										value={String(eraser.area.radius)}
										onInput={(event) => readNumber(event, 0, 32, 3, setAreaRadius)}
									/>
								</div>
								<div class="assist-row">
									<label>{t('assist.eraser.shape')}</label>
								</div>
								<div class="assist-seg" id="assist-area-shape-seg">
									{([
										['circle', 'assist.shape.circle'],
										['square', 'assist.shape.square'],
									] as const).map(([value, label]) => (
										<button
											key={value}
											class={`assist-seg-btn${eraser.area.shape === value ? ' active' : ''}`}
											data-assist-shape={value}
											onClick={() => setAreaShape(value as typeof eraser.area.shape)}
										>
											{t(label)}
										</button>
									))}
								</div>
							</div>
							<div
								class="assist-tab-body"
								id="assist-tab-chain"
								style={eraser.mode === 'chain' ? undefined : 'display:none;'}
							>
								<div class="assist-row">
									<label>{t('assist.chain.matchFields')}</label>
								</div>
								<div class="assist-seg assist-chain-seg" id="assist-chain-similar-seg">
									{CHAIN_FIELDS.map((field) => (
										<button
											key={field.key}
											class={`assist-seg-btn${eraser.chain.sim[field.key] ? ' active' : ''}`}
											data-assist-similar={field.key}
											onClick={() => setChainSimilarity(field.key, !eraser.chain.sim[field.key])}
										>
											{t(field.label)}
										</button>
									))}
								</div>
								<div class="assist-row">
									<label>{t('assist.chain.limit')}</label>
									<input
										class="assist-number"
										type="number"
										id="assist-chain-limit"
										min="1"
										max="1024"
										step="1"
										value={String(eraser.chain.limit)}
										onInput={(event) => readNumber(event, 1, 1024, 64, setChainLimit)}
									/>
								</div>
							</div>
						</div>

						<div
							class="assist-section"
							id="assist-section-select"
							style={showSelect ? undefined : 'display:none;'}
						>
							<div class="assist-func-block">
								<div class="assist-func-title">
									<i class="fa-solid fa-fill-drip" /> {t('assist.sustainFill.title')}
								</div>
								<div class="assist-func-desc">{t('assist.sustainFill.desc')}</div>
								<button
									class="assist-apply-btn"
									id="assist-open-sustain-fill"
									type="button"
									onClick={() => runCommand('assist.sustainFill')}
								>
									{t('assist.openSettings')}
								</button>
							</div>
							<div class="assist-func-block">
								<div class="assist-func-title">
									<i class="fa-solid fa-eraser" /> {t('assist.clearSustain.title')}
								</div>
								<div class="assist-func-desc">{t('assist.clearSustain.desc')}</div>
								<button
									class="assist-apply-btn"
									id="assist-open-clear-sustain"
									type="button"
									onClick={() => runCommand('assist.clearSustain')}
								>
									{t('assist.openSettings')}
								</button>
							</div>
							<div class="assist-func-block">
								<div class="assist-func-title">
									<i class="fa-solid fa-music" /> {t('assist.pitchShift.title')}
								</div>
								<div class="assist-func-desc">{t('assist.pitchShift.desc')}</div>
								<button
									class="assist-apply-btn"
									id="assist-open-pitch-shift"
									type="button"
									onClick={() => runCommand('assist.pitchShift')}
								>
									{t('assist.openSettings')}
								</button>
							</div>
							<div class="assist-func-block">
								<div class="assist-func-title">
									<i class="fa-solid fa-arrows-up-down" /> {t('assist.arpeggio.title')}
								</div>
								<div class="assist-func-desc">{t('assist.arpeggio.desc')}</div>
								<button
									class="assist-apply-btn"
									id="assist-open-arpeggio"
									type="button"
									onClick={() => runCommand('assist.arpeggio')}
								>
									{t('assist.openSettings')}
								</button>
							</div>
							<button
								class="assist-find-btn"
								id="assist-find-btn"
								type="button"
								onClick={() => {
									closeAssistPanel();
									runCommand('find.open');
								}}
							>
								<i class="fa-solid fa-magnifying-glass" style="margin-right:6px;" />{t('assist.findNotes')}
							</button>
						</div>

						<div
							class="assist-section"
							id="assist-section-empty"
							style={showEmpty ? undefined : 'display:none;'}
						>
							<div class="assist-empty">{t('assist.empty')}</div>
						</div>
					</div>
				</div>
			) : null}
			<AssistDialogHost />
		</>,
		document.body,
	);
}

function AssistDialogHost() {
	const kind = assistDialog.value;
	if (kind === null) return null;
	const close = (): void => {
		closeAssistDialog();
	};
	if (kind === 'sustain-fill') return <SustainFillDialog onClose={close} />;
	if (kind === 'clear-sustain') return <ClearSustainDialog onClose={close} />;
	if (kind === 'pitch-shift') return <PitchShiftDialog onClose={close} />;
	return <ArpeggioDialog onClose={close} />;
}
