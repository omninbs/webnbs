/**
 * The clear-sustain dialog: keep the first N notes of each consecutive run and drop the rest.
 *
 * The meter shows what survives a run; the apply button commits every removal as one undo step.
 */

import { useEffect, useState } from 'preact/hooks';
import { applyClearSustain } from '@/app/commands/assist';
import { t } from '@/app/i18n';
import { Icon } from '@/ui/primitives';

export interface AssistDialogProps {
	onClose: () => void;
}

const KEEP_PRESETS = [1, 2, 3, 4, 6] as const;

export function ClearSustainDialog({ onClose }: AssistDialogProps) {
	const [keep, setKeep] = useState(2);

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
			const shown = Math.min(keep, 3);
			for (let index = 0; index < shown; index += 1) {
				nodes.push(
					<span key={`n${group}-${index}`} class={`m-note${group % 2 === 1 ? ' m-alt' : ''}`} />,
				);
			}
			if (keep >= 4) {
				nodes.push(<span key={`more${group}`} class="m-gap-more">{`×${keep}`}</span>);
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
		<div
			class="popup active"
			id="clear-sustain-popup"
			role="dialog"
			aria-modal="true"
			aria-label={t('assist.clearSustain.title')}
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div class="popup-content">
				<div class="settings-header">
					<Icon name="Eraser" />
					<h4>{t('assist.clearSustain.title')}</h4>
					<button class="settings-close-btn" id="clear-sustain-close-x" title={t('assist.close')} onClick={onClose}>
						&times;
					</button>
				</div>
				<div class="settings-body dlg-body">
					<div
						class="dlg-hint"
						title={t('assist.clearSustain.hint')}
					>
						<Icon name="Info" />
						<span>{t('assist.clearSustain.summary')}</span>
					</div>
					<div class="dlg-field">
						<span class="dlg-label">{t('assist.clearSustain.keepLength')}</span>
						<div class="dlg-slider-row">
							<input
								type="range"
								id="clear-sustain-keep"
								class="dlg-slider"
								min="1"
								max="64"
								step="1"
								value={Math.min(keep, 64)}
								onInput={(event) => setKeep(clamp(Number(event.currentTarget.value) || 1, 1, 64))}
							/>
							<input
								type="number"
								id="clear-sustain-keep-num"
								class="dlg-input dlg-num"
								min="1"
								max="512"
								step="1"
								value={keep}
								onInput={(event) => setKeep(clamp(Number(event.currentTarget.value) || 1, 1, 512))}
							/>
							<span class="dlg-unit">{t('assist.clearSustain.unit')}</span>
						</div>
						<div class="dlg-preset-row" id="clear-sustain-presets">
							{KEEP_PRESETS.map((value) => (
								<button
									type="button"
									class={`dlg-preset${keep === value ? ' active' : ''}`}
									data-value={String(value)}
									onClick={() => setKeep(value)}
								>
									{t('assist.clearSustain.keep', { count: value })}
								</button>
							))}
						</div>
						<span class="dlg-footnote">{t('assist.clearSustain.footnote')}</span>
					</div>
					<div class="dlg-meter" id="clear-sustain-meter">
						{preview()}
					</div>
				</div>
				<div class="popup-actions">
					<button class="popup-btn popup-btn-cancel" id="clear-sustain-cancel-btn" onClick={onClose}>
						{t('assist.cancel')}
					</button>
					<button class="popup-btn popup-btn-primary" id="clear-sustain-ok-btn" onClick={apply}>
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
