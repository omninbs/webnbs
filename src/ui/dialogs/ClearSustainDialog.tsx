/**
 * The clear-sustain dialog: keep the first N notes of each consecutive run and drop the rest.
 *
 * The meter shows what survives a run; the apply button commits every removal as one undo step.
 * Controls use the shared `Dialog`, `FieldRow`, `SegmentedControl` and `NumberField`.
 */

import { useState } from 'preact/hooks';
import { applyClearSustain } from '@/app/commands/assist';
import { t } from '@/app/i18n';
import { Button, Dialog, FieldRow, Icon, NumberField, SegmentedControl } from '@/ui/primitives';

export interface AssistDialogProps {
	onClose: () => void;
}

const KEEP_PRESETS = [1, 2, 3, 4, 6] as const;

export function ClearSustainDialog({ onClose }: AssistDialogProps) {
	const [keep, setKeep] = useState(2);

	function preview() {
		const nodes = [];
		for (let group = 0; group < 3; group += 1) {
			const shown = Math.min(keep, 3);
			for (let index = 0; index < shown; index += 1) {
				nodes.push(
					<span key={`n${group}-${index}`} class={`m-note${group % 2 === 1 ? ' m-alt' : ''}`} />,
				);
			}
			if (keep >= 4) {
				nodes.push(
					<span key={`more${group}`} class="m-gap-more">
						<Icon name="Copy" size={9} />
						{keep}
					</span>,
				);
			}
			if (group < 2) {
				nodes.push(<span key={`cut${group}`} class="m-gap m-gap-cut" />);
			}
		}
		return nodes;
	}

	function apply(): void {
		applyClearSustain(keep);
		onClose();
	}

	return (
		<Dialog
			id="clear-sustain-popup"
			closeId="clear-sustain-close-x"
			title={t('assist.clearSustain.title')}
			icon="Eraser"
			width={460}
			onClose={onClose}
			closeLabel={t('assist.close')}
			footer={
				<>
					<Button id="clear-sustain-cancel-btn" onClick={onClose}>
						{t('assist.cancel')}
					</Button>
					<Button id="clear-sustain-ok-btn" variant="primary" onClick={apply}>
						{t('assist.apply')}
					</Button>
				</>
			}
		>
			<div class="dlg-body">
				<div class="dlg-hint" title={t('assist.clearSustain.hint')}>
					<Icon name="Info" />
					<span>{t('assist.clearSustain.summary')}</span>
				</div>
				<FieldRow layout="stacked" label={t('assist.clearSustain.keepLength')}>
					<NumberField
						variant="slider"
						min={1}
						max={512}
						step={1}
						suffix={t('assist.clearSustain.unit')}
						value={Math.min(keep, 512)}
						ariaLabel={t('assist.clearSustain.keepLength')}
						onChange={(value) => setKeep(clamp(value, 1, 512))}
					/>
					<SegmentedControl
						id="clear-sustain-presets"
						size="sm"
						ariaLabel={t('assist.clearSustain.keepLength')}
						value={String(keep)}
						onChange={(value) => setKeep(Number(value))}
						options={KEEP_PRESETS.map((value) => ({
							value: String(value),
							label: t('assist.clearSustain.keep', { count: value }),
							attrs: { 'data-value': String(value) },
						}))}
					/>
					<span class="p-row-hint">{t('assist.clearSustain.footnote')}</span>
				</FieldRow>
				<div class="dlg-meter" id="clear-sustain-meter">
					{preview()}
				</div>
			</div>
		</Dialog>
	);
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, Math.round(value)));
}
