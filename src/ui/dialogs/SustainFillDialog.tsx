/**
 * The sustain-fill dialog: choose the fill interval, the gap before the next note and the volume policy.
 *
 * The preview meter is the legacy one — three notes with the gaps the chosen interval and tail look
 * like — and the apply button commits the whole fill as a single history step.
 */

import { useEffect, useState } from 'preact/hooks';
import { applySustainFill } from '@/app/commands/assist';
import { t, type TextKey } from '@/app/i18n';
import type { FillEase, FillVolumeMode } from '@/core/edits/assist';
import { Icon } from '@/ui/primitives';

export interface AssistDialogProps {
	onClose: () => void;
}

const EASES: readonly { value: FillEase; label: TextKey }[] = [
	{ value: 'linear', label: 'assist.ease.linear' },
	{ value: 'easeIn', label: 'assist.ease.easeIn' },
	{ value: 'easeOut', label: 'assist.ease.easeOut' },
	{ value: 'quadIn', label: 'assist.ease.quadIn' },
	{ value: 'quadOut', label: 'assist.ease.quadOut' },
];

const VOLUME_MODES: readonly { value: FillVolumeMode; label: TextKey }[] = [
	{ value: 'off', label: 'assist.volumeMode.none' },
	{ value: 'custom', label: 'assist.volumeMode.custom' },
	{ value: 'timbre', label: 'assist.volumeMode.timbre' },
];

const INTERVAL_PRESETS = [0, 1, 2, 3, 4] as const;

export function SustainFillDialog({ onClose }: AssistDialogProps) {
	const [interval, setInterval] = useState(0);
	const [gap, setGap] = useState(0);
	const [volumeMode, setVolumeMode] = useState<FillVolumeMode>('off');
	const [ease, setEase] = useState<FillEase>('linear');
	const [minVelocity, setMinVelocity] = useState(30);

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent): void {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			event.stopPropagation();
			onClose();
		}
		document.addEventListener('keydown', onKeyDown, true);
		return () => document.removeEventListener('keydown', onKeyDown, true);
	}, [onClose]);

	function preview() {
		const nodes = [];
		for (let group = 0; group < 3; group += 1) {
			nodes.push(<span key={`n${group}`} class={`m-note${group % 2 === 1 ? ' m-alt' : ''}`} />);
			const shown = Math.min(interval, 3);
			for (let index = 0; index < shown; index += 1) {
				nodes.push(
					<span
						key={`f${group}-${index}`}
						class="m-gap"
						style={volumeMode !== 'off' ? { opacity: String(1 - (index + 1) / (shown + 1)) } : undefined}
					/>,
				);
			}
			if (interval >= 4) {
				nodes.push(<span key={`more${group}`} class="m-gap-more">{`+${interval}`}</span>);
			}
			for (let index = 0; index < gap; index += 1) {
				nodes.push(<span key={`k${group}-${index}`} class="m-gap m-gap-keep" />);
			}
		}
		nodes.push(<span key="last" class="m-note" />);
		return nodes;
	}

	function apply(): void {
		applySustainFill({ interval, gap, volumeMode, ease, minVelocity });
		onClose();
	}

	return (
		<div
			class="popup active"
			id="sustain-fill-popup"
			role="dialog"
			aria-modal="true"
			aria-label={t('assist.sustainFill.title')}
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div class="popup-content">
				<div class="settings-header">
					<Icon name="AudioWaveform" />
					<h4>{t('assist.sustainFill.title')}</h4>
					<button class="settings-close-btn" id="sustain-fill-close-x" title={t('assist.close')} onClick={onClose}>
						&times;
					</button>
				</div>
				<div class="settings-body dlg-body">
					<div
						class="dlg-hint"
						title={t('assist.sustainFill.hint')}
					>
						<Icon name="Info" />
						<span>{t('assist.sustainFill.summary')}</span>
					</div>
					<div class="dlg-field">
						<span class="dlg-label">{t('assist.sustainFill.interval')}</span>
						<div class="dlg-slider-row">
							<input
								type="range"
								id="sustain-fill-interval"
								class="dlg-slider"
								min="0"
								max="64"
								step="1"
								value={interval}
								onInput={(event) => setInterval(clamp(Number(event.currentTarget.value), 0, 64))}
							/>
							<input
								type="number"
								id="sustain-fill-interval-num"
								class="dlg-input dlg-num"
								min="0"
								max="512"
								step="1"
								value={interval}
								onInput={(event) => setInterval(clamp(Number(event.currentTarget.value) || 0, 0, 512))}
							/>
							<span class="dlg-unit">{t('assist.sustainFill.gapUnit')}</span>
						</div>
						<div class="dlg-preset-row" id="sustain-fill-presets">
							{INTERVAL_PRESETS.map((value) => (
								<button
									type="button"
									class={`dlg-preset${interval === value ? ' active' : ''}`}
									data-value={String(value)}
									onClick={() => setInterval(value)}
								>
									{value === 0 ? t('assist.sustainFill.tight') : t('assist.sustainFill.space', { count: value })}
								</button>
							))}
						</div>
						<span class="dlg-footnote">{t('assist.sustainFill.intervalFootnote')}</span>
					</div>
					<div class="dlg-field">
						<span class="dlg-label">{t('assist.sustainFill.gap')}</span>
						<div class="dlg-slider-row">
							<input
								type="range"
								id="sustain-fill-gap"
								class="dlg-slider"
								min="0"
								max="64"
								step="1"
								value={gap}
								onInput={(event) => setGap(clamp(Number(event.currentTarget.value), 0, 64))}
							/>
							<input
								type="number"
								id="sustain-fill-gap-num"
								class="dlg-input dlg-num"
								min="0"
								max="512"
								step="1"
								value={gap}
								onInput={(event) => setGap(clamp(Number(event.currentTarget.value) || 0, 0, 512))}
							/>
							<span class="dlg-unit">{t('assist.sustainFill.gapUnit')}</span>
						</div>
						<span class="dlg-footnote">{t('assist.sustainFill.gapFootnote')}</span>
					</div>
					<div class="dlg-field">
						<span class="dlg-label">{t('assist.volumeMode')}</span>
						<div class="dlg-preset-row" id="sustain-fill-volmode">
							{VOLUME_MODES.map((entry) => (
								<button
									type="button"
									class={`dlg-preset${volumeMode === entry.value ? ' active' : ''}`}
									data-volmode={entry.value}
									onClick={() => setVolumeMode(entry.value)}
								>
									{t(entry.label)}
								</button>
							))}
						</div>
						{volumeMode === 'custom' ? (
							<div id="sustain-fill-custom-wrap">
								<div class="dlg-slider-row">
									<span class="dlg-sublabel">{t('assist.minVelocity')}</span>
									<input
										type="range"
										id="sustain-fill-minvel"
										class="dlg-slider"
										min="0"
										max="100"
										step="1"
										value={minVelocity}
										onInput={(event) => setMinVelocity(clamp(Number(event.currentTarget.value), 0, 100))}
									/>
									<span class="dlg-slider-value" id="sustain-fill-minvel-value">
										{`${minVelocity}%`}
									</span>
								</div>
								<div class="dlg-preset-row" id="sustain-fill-ease">
									{EASES.map((entry) => (
										<button
											type="button"
											class={`dlg-preset${ease === entry.value ? ' active' : ''}`}
											data-ease={entry.value}
											onClick={() => setEase(entry.value)}
										>
											{t(entry.label)}
										</button>
									))}
								</div>
							</div>
						) : null}
						<span class="dlg-footnote">{t('assist.sustainFill.timbreFootnote')}</span>
					</div>
					<div class="dlg-meter" id="sustain-fill-meter">
						{preview()}
					</div>
				</div>
				<div class="popup-actions">
					<button class="popup-btn popup-btn-cancel" id="sustain-cancel-btn" onClick={onClose}>
						{t('assist.cancel')}
					</button>
					<button class="popup-btn popup-btn-primary" id="sustain-ok-btn" onClick={apply}>
						{t('assist.apply')}
					</button>
				</div>
			</div>
		</div>
	);
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, Math.round(value)));
}
