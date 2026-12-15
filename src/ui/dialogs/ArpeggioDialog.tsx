/**
 * The arpeggio-motion dialog: a step × layer matrix that sends each selected note to the layer its column names.
 *
 * The pattern repeats after the last column, column one is the topmost selected layer, and layers
 * the pattern needs beyond the song are created on apply. The whole assignment is one undo step.
 */

import { useState } from 'preact/hooks';
import { applyArpeggioTracks, selectedNoteList } from '@/app/commands/assist';
import { t, type TextKey } from '@/app/i18n';
import { Button, Dialog, Icon } from '@/ui/primitives';

export interface AssistDialogProps {
	onClose: () => void;
}

interface ArpeggioState {
	steps: number;
	lanes: number;
	pattern: number[];
}

const PRESETS: readonly { label: TextKey; build: (state: ArpeggioState) => number[] }[] = [
	{
		label: 'assist.arpeggio.presetUp',
		build: (state) => Array.from({ length: state.steps }, (_, index) => (index % state.lanes) + 1),
	},
	{
		label: 'assist.arpeggio.presetDown',
		build: (state) => Array.from({ length: state.steps }, (_, index) => state.lanes - (index % state.lanes)),
	},
	{
		label: 'assist.arpeggio.presetAlternate',
		build: (state) => Array.from(
			{ length: state.steps },
			(_, index) => (index % 2 === 0 ? 1 : Math.min(2, state.lanes)),
		),
	},
];

export function ArpeggioDialog({ onClose }: AssistDialogProps) {
	const [state, setState] = useState<ArpeggioState>({ steps: 4, lanes: 4, pattern: [1, 2, 1, 3] });
	const selectedCount = selectedNoteList().length;


	function change(next: ArpeggioState): void {
		setState(normalize(next));
	}

	function setStep(index: number, lane: number): void {
		const pattern = state.pattern.slice();
		pattern[index] = lane;
		change({ ...state, pattern });
	}

	function apply(): void {
		applyArpeggioTracks(state.pattern.slice(0, state.steps));
		onClose();
	}

	const columns = [];
	for (let step = 0; step < state.steps; step += 1) {
		const lanes = [];
		for (let lane = 1; lane <= state.lanes; lane += 1) {
			const active = state.pattern[step] === lane;
			lanes.push(
				<button
					key={lane}
					type="button"
					class={`arp-lane-btn${active ? ' on' : ''}`}
					title={t('assist.arpeggio.cellTitle', { step: step + 1, lane })}
					onClick={() => setStep(step, lane)}
				>
					{lane}
				</button>,
			);
		}
		columns.push(
			<div class="arp-col" key={step}>
				<div class="arp-step-head">{step + 1}</div>
				{lanes}
			</div>,
		);
	}

	return (
		<Dialog
			id="arpeggio-tracks-popup"
			closeId="arpeggio-tracks-close-x"
			title={t('assist.arpeggio.title')}
			icon="ArrowUpRight"
			width={520}
			onClose={onClose}
			closeLabel={t('assist.close')}
			footer={
				<>
					<Button id="arpeggio-tracks-cancel-btn" variant="ghost" onClick={onClose}>
						{t('assist.cancel')}
					</Button>
					<Button id="arpeggio-tracks-ok-btn" variant="primary" onClick={apply}>
						{t('assist.apply')}
					</Button>
				</>
			}
		>
			<div class="dlg-body arp-dialog">
					<div
						class="dlg-hint"
						title={t('assist.arpeggio.hint')}
					>
						<Icon name="Info" />
						<span>{t('assist.arpeggio.selection', { count: selectedCount })}</span>
					</div>
					<div class="dlg-field">
						<div class="dlg-toolbar-row">
							<span class="dlg-count">
								{t('assist.arpeggio.steps')} <b id="arp-step-count">{state.steps}</b>
							</span>
							<div class="dlg-step-btns">
								<button
									type="button"
									class="dlg-step-btn"
									id="arp-step-minus"
									title={t('assist.arpeggio.removeStep')}
									onClick={() => change({ ...state, steps: state.steps - 1 })}
								>
									−
								</button>
								<button
									type="button"
									class="dlg-step-btn"
									id="arp-step-plus"
									title={t('assist.arpeggio.addStep')}
									onClick={() => change({ ...state, steps: state.steps + 1 })}
								>
									+
								</button>
							</div>
						</div>
						<div class="dlg-toolbar-row">
							<span class="dlg-count">
								{t('assist.arpeggio.lanes')} <b id="arp-lane-count">{state.lanes}</b>
							</span>
							<div class="dlg-step-btns">
								<button
									type="button"
									class="dlg-step-btn"
									id="arp-lane-minus"
									title={t('assist.arpeggio.removeLane')}
									onClick={() => change({ ...state, lanes: state.lanes - 1 })}
								>
									−
								</button>
								<button
									type="button"
									class="dlg-step-btn"
									id="arp-lane-plus"
									title={t('assist.arpeggio.addLane')}
									onClick={() => change({ ...state, lanes: state.lanes + 1 })}
								>
									+
								</button>
							</div>
						</div>
						<div class="arp-editor" id="arp-editor">
							{columns}
						</div>
						<div class="arp-pattern-text" id="arp-pattern-text">
							{t('assist.arpeggio.pattern', { pattern: state.pattern.join(' → ') })}
						</div>
						<div class="dlg-preset-row" id="arp-presets">
							{PRESETS.map((preset) => (
								<button
									type="button"
									class="dlg-preset"
									onClick={() => change({ ...state, pattern: preset.build(state) })}
								>
									{t(preset.label)}
								</button>
							))}
						</div>
						<span class="dlg-footnote">{t('assist.arpeggio.footnote')}</span>
					</div>
			</div>
		</Dialog>
	);
}

/** Keeps the matrix rectangular and every cell inside the lane count. */
function normalize(state: ArpeggioState): ArpeggioState {
	const steps = Math.min(16, Math.max(2, Math.round(state.steps)));
	const lanes = Math.min(6, Math.max(2, Math.round(state.lanes)));
	const pattern = state.pattern.slice(0, steps);
	while (pattern.length < steps) pattern.push(1);
	for (let index = 0; index < pattern.length; index += 1) {
		pattern[index] = Math.min(lanes, Math.max(1, Math.round(pattern[index])));
	}
	return { steps, lanes, pattern };
}
