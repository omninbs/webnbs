/**
 * 上下起伏 dialog: a step × layer matrix that sends each selected note to the layer its column names.
 *
 * The pattern repeats after the last column, column one is the topmost selected layer, and layers
 * the pattern needs beyond the song are created on apply. The whole assignment is one undo step.
 */

import { useEffect, useState } from 'preact/hooks';
import { applyArpeggioTracks, selectedNoteList } from '@/app/commands/assist';

export interface AssistDialogProps {
	onClose: () => void;
}

interface ArpeggioState {
	steps: number;
	lanes: number;
	pattern: number[];
}

const PRESETS: readonly { label: string; build: (state: ArpeggioState) => number[] }[] = [
	{
		label: '上行',
		build: (state) => Array.from({ length: state.steps }, (_, index) => (index % state.lanes) + 1),
	},
	{
		label: '下行',
		build: (state) => Array.from({ length: state.steps }, (_, index) => state.lanes - (index % state.lanes)),
	},
	{
		label: '交替',
		build: (state) => Array.from(
			{ length: state.steps },
			(_, index) => (index % 2 === 0 ? 1 : Math.min(2, state.lanes)),
		),
	},
];

export function ArpeggioDialog({ onClose }: AssistDialogProps) {
	const [state, setState] = useState<ArpeggioState>({ steps: 4, lanes: 4, pattern: [1, 2, 1, 3] });
	const selectedCount = selectedNoteList().length;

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
					title={`第 ${step + 1} 个音符 → 第 ${lane} 轨`}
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
		<div
			class="popup active"
			id="arpeggio-tracks-popup"
			role="dialog"
			aria-modal="true"
			aria-label="上下起伏"
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div class="popup-content arp-dialog">
				<div class="settings-header">
					<i class="fa-solid fa-arrow-up-right-dots" />
					<h4>上下起伏</h4>
					<button class="settings-close-btn" id="arpeggio-tracks-close-x" title="关闭" onClick={onClose}>
						&times;
					</button>
				</div>
				<div class="settings-body dlg-body">
					<div
						class="dlg-hint"
						title={'按时间顺序把选中的音符依次分配到不同音轨；矩阵每一列代表一个音符，点亮第几行就放到第几轨，然后循环。\n例如 1 → 2 → 1 → 3：第 1 个音符放到第 1 轨，第 2 个放到第 2 轨，第 3 个回到第 1 轨，第 4 个放到第 3 轨。'}
					>
						<i class="fa-solid fa-circle-info" />
						<span>{`已选择 ${selectedCount} 个音符 · 按列选择每个音符要放置的音轨`}</span>
					</div>
					<div class="dlg-field">
						<div class="dlg-toolbar-row">
							<span class="dlg-count">
								步骤 <b id="arp-step-count">{state.steps}</b>
							</span>
							<div class="dlg-step-btns">
								<button
									type="button"
									class="dlg-step-btn"
									id="arp-step-minus"
									title="减少一个步骤"
									onClick={() => change({ ...state, steps: state.steps - 1 })}
								>
									−
								</button>
								<button
									type="button"
									class="dlg-step-btn"
									id="arp-step-plus"
									title="增加一个步骤"
									onClick={() => change({ ...state, steps: state.steps + 1 })}
								>
									＋
								</button>
							</div>
						</div>
						<div class="dlg-toolbar-row">
							<span class="dlg-count">
								可用音轨 <b id="arp-lane-count">{state.lanes}</b>
							</span>
							<div class="dlg-step-btns">
								<button
									type="button"
									class="dlg-step-btn"
									id="arp-lane-minus"
									title="减少一条可用音轨"
									onClick={() => change({ ...state, lanes: state.lanes - 1 })}
								>
									−
								</button>
								<button
									type="button"
									class="dlg-step-btn"
									id="arp-lane-plus"
									title="增加一条可用音轨"
									onClick={() => change({ ...state, lanes: state.lanes + 1 })}
								>
									＋
								</button>
							</div>
						</div>
						<div class="arp-editor" id="arp-editor">
							{columns}
						</div>
						<div class="arp-pattern-text" id="arp-pattern-text">
							{`规律: ${state.pattern.join(' → ')}`}
						</div>
						<div class="dlg-preset-row" id="arp-presets">
							{PRESETS.map((preset) => (
								<button
									type="button"
									class="dlg-preset"
									onClick={() => change({ ...state, pattern: preset.build(state) })}
								>
									{preset.label}
								</button>
							))}
						</div>
						<span class="dlg-footnote">第 1 轨为选择区域的最上面的音轨；编号更大的音轨会自动创建</span>
					</div>
				</div>
				<div class="popup-actions">
					<button class="popup-btn popup-btn-cancel" id="arpeggio-tracks-cancel-btn" onClick={onClose}>
						取消
					</button>
					<button class="popup-btn popup-btn-primary" id="arpeggio-tracks-ok-btn" onClick={apply}>
						应用
					</button>
				</div>
			</div>
		</div>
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
