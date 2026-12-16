/**
 * The sustain-fill dialog: choose the fill interval, the gap before the next note and the volume
 * policy.
 *
 * The preview meter draws three notes with the gaps the chosen interval and tail look like, and
 * the apply button commits the whole fill as a single history step. Fields use the shared
 * `FieldRow`, `SegmentedControl` and `NumberField` primitives.
 */

import { useState } from 'preact/hooks';
import { applySustainFill } from '@/app/commands/assist';
import { t, type TextKey } from '@/app/i18n';
import type { FillEase, FillVolumeMode } from '@/core/edits/assist';
import { Button, Dialog, FieldRow, Icon, NumberField, SegmentedControl } from '@/ui/primitives';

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
	const [minVolumePercent, setMinVolumePercent] = useState(30);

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
				nodes.push(
					<span key={`more${group}`} class="m-gap-more">
						<Icon name="Plus" size={9} />
						{interval}
					</span>,
				);
			}
			for (let index = 0; index < gap; index += 1) {
				nodes.push(<span key={`k${group}-${index}`} class="m-gap m-gap-keep" />);
			}
		}
		nodes.push(<span key="last" class="m-note" />);
		return nodes;
	}

	function apply(): void {
		applySustainFill({ interval, gap, volumeMode, ease, minVolumePercent });
		onClose();
	}

	return (
		<Dialog
			id="sustain-fill-popup"
			closeId="sustain-fill-close-x"
			title={t('assist.sustainFill.title')}
			icon="AudioWaveform"
			width={460}
			onClose={onClose}
			closeLabel={t('assist.close')}
			footer={
				<>
					<Button id="sustain-cancel-btn" onClick={onClose}>
						{t('assist.cancel')}
					</Button>
					<Button id="sustain-ok-btn" variant="primary" onClick={apply}>
						{t('assist.apply')}
					</Button>
				</>
			}
		>
			<div class="dlg-body">
				<div class="dlg-hint" title={t('assist.sustainFill.hint')}>
					<Icon name="Info" />
					<span>{t('assist.sustainFill.summary')}</span>
				</div>
				<FieldRow layout="stacked" label={t('assist.sustainFill.interval')}>
					<NumberField
						variant="slider"
						min={0}
						max={512}
						step={1}
						suffix={t('assist.sustainFill.gapUnit')}
						value={interval}
						ariaLabel={t('assist.sustainFill.interval')}
						onChange={(value) => setInterval(clamp(value, 0, 512))}
					/>
					<SegmentedControl
						id="sustain-fill-presets"
						size="sm"
						ariaLabel={t('assist.sustainFill.interval')}
						value={String(interval)}
						onChange={(value) => setInterval(Number(value))}
						options={INTERVAL_PRESETS.map((value) => ({
							value: String(value),
							label: value === 0 ? t('assist.sustainFill.tight') : t('assist.sustainFill.space', { count: value }),
							attrs: { 'data-value': String(value) },
						}))}
					/>
					<span class="p-row-hint">{t('assist.sustainFill.intervalFootnote')}</span>
				</FieldRow>
				<FieldRow layout="stacked" label={t('assist.sustainFill.gap')}>
					<NumberField
						variant="slider"
						min={0}
						max={512}
						step={1}
						suffix={t('assist.sustainFill.gapUnit')}
						value={gap}
						ariaLabel={t('assist.sustainFill.gap')}
						onChange={(value) => setGap(clamp(value, 0, 512))}
					/>
					<span class="p-row-hint">{t('assist.sustainFill.gapFootnote')}</span>
				</FieldRow>
				<FieldRow layout="stacked" label={t('assist.volumeMode')}>
					<SegmentedControl
						id="sustain-fill-volmode"
						size="sm"
						ariaLabel={t('assist.volumeMode')}
						value={volumeMode}
						onChange={(value) => setVolumeMode(value as FillVolumeMode)}
						options={VOLUME_MODES.map((entry) => ({
							value: entry.value,
							label: t(entry.label),
							attrs: { 'data-volmode': entry.value },
						}))}
					/>
					{volumeMode === 'custom' ? (
						<div id="sustain-fill-custom-wrap" class="dlg-subgroup">
							<FieldRow label={t('assist.minVolume')}>
								<NumberField
									id="sustain-fill-minvel-value"
									variant="slider"
									min={0}
									max={100}
									step={1}
									suffix="%"
									value={minVolumePercent}
									ariaLabel={t('assist.minVolume')}
									onChange={(value) => setMinVolumePercent(clamp(value, 0, 100))}
								/>
							</FieldRow>
							<FieldRow layout="stacked" label={t('assist.brush.fadeStyle')}>
								<SegmentedControl
									id="sustain-fill-ease"
									size="sm"
									wrap
									ariaLabel={t('assist.brush.fadeStyle')}
									value={ease}
									onChange={(value) => setEase(value as FillEase)}
									options={EASES.map((entry) => ({
										value: entry.value,
										label: t(entry.label),
										attrs: { 'data-ease': entry.value },
									}))}
								/>
							</FieldRow>
						</div>
					) : null}
					<span class="p-row-hint">{t('assist.sustainFill.timbreFootnote')}</span>
				</FieldRow>
				<div class="dlg-meter" id="sustain-fill-meter">
					{preview()}
				</div>
			</div>
		</Dialog>
	);
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, Math.round(value)));
}
