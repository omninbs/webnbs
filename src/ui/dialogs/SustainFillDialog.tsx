/**
 * 延音填充 dialog: choose the fill interval, the gap before the next note and the volume policy.
 *
 * The preview meter is the legacy one — three notes with the gaps the chosen interval and tail look
 * like — and the apply button commits the whole fill as a single history step.
 */

import { useEffect, useState } from 'preact/hooks';
import { applySustainFill } from '@/app/commands/assist';
import type { FillEase, FillVolumeMode } from '@/core/edits/assist';

export interface AssistDialogProps {
	onClose: () => void;
}

const EASES: readonly { value: FillEase; label: string }[] = [
	{ value: 'linear', label: '线性' },
	{ value: 'easeIn', label: '缓入' },
	{ value: 'easeOut', label: '缓出' },
	{ value: 'quadIn', label: '二次缓入' },
	{ value: 'quadOut', label: '二次缓出' },
];

const VOLUME_MODES: readonly { value: FillVolumeMode; label: string }[] = [
	{ value: 'off', label: '无' },
	{ value: 'custom', label: '自定义淡出' },
	{ value: 'timbre', label: '使用音色数据' },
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
			aria-label="延音填充"
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div class="popup-content">
				<div class="settings-header">
					<i class="fa-solid fa-wave-square" />
					<h4>延音填充</h4>
					<button class="settings-close-btn" id="sustain-fill-close-x" title="关闭" onClick={onClose}>
						&times;
					</button>
				</div>
				<div class="settings-body dlg-body">
					<div
						class="dlg-hint"
						title="按行处理选中的多个音符，在每行中从选择区间开始点往后填充；填充的音符使用上一个原音符的音调与音色。"
					>
						<i class="fa-solid fa-circle-info" />
						<span>按行补齐选中区间，复用前一个音符的音调与音色</span>
					</div>
					<div class="dlg-field">
						<span class="dlg-label">音符间隔</span>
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
							<span class="dlg-unit">空位</span>
						</div>
						<div class="dlg-preset-row" id="sustain-fill-presets">
							{INTERVAL_PRESETS.map((value) => (
								<button
									type="button"
									class={`dlg-preset${interval === value ? ' active' : ''}`}
									data-value={String(value)}
									onClick={() => setInterval(value)}
								>
									{value === 0 ? '紧贴' : `留空 ${value}`}
								</button>
							))}
						</div>
						<span class="dlg-footnote">0 = 紧贴，数值越大越稀疏</span>
					</div>
					<div class="dlg-field">
						<span class="dlg-label">延音间隔</span>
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
							<span class="dlg-unit">空位</span>
						</div>
						<span class="dlg-footnote">上一段延音末尾到下一个音符的空位</span>
					</div>
					<div class="dlg-field">
						<span class="dlg-label">带音量延音</span>
						<div class="dlg-preset-row" id="sustain-fill-volmode">
							{VOLUME_MODES.map((entry) => (
								<button
									type="button"
									class={`dlg-preset${volumeMode === entry.value ? ' active' : ''}`}
									data-volmode={entry.value}
									onClick={() => setVolumeMode(entry.value)}
								>
									{entry.label}
								</button>
							))}
						</div>
						{volumeMode === 'custom' ? (
							<div id="sustain-fill-custom-wrap">
								<div class="dlg-slider-row">
									<span class="dlg-sublabel">最小音量</span>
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
											{entry.label}
										</button>
									))}
								</div>
							</div>
						) : null}
						<span class="dlg-footnote">音色数据：按 NBS 音色反推 MIDI 包络</span>
					</div>
					<div class="dlg-meter" id="sustain-fill-meter">
						{preview()}
					</div>
				</div>
				<div class="popup-actions">
					<button class="popup-btn popup-btn-cancel" id="sustain-cancel-btn" onClick={onClose}>
						取消
					</button>
					<button class="popup-btn popup-btn-primary" id="sustain-ok-btn" onClick={apply}>
						应用
					</button>
				</div>
			</div>
		</div>
	);
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, Math.round(value)));
}
