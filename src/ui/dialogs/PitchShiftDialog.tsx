/**
 * 音调偏移 dialog: a draggable semitone rail, an octave mode and presets.
 *
 * The rail is the legacy one — every cell is a semitone, black keys are darker, zero is centred —
 * and the readout spells an example pitch so the number has a sound before it is applied. Apply
 * commits the shift as one undo step.
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import { applyPitchShift } from '@/app/commands/assist';
import type { PitchMode } from '@/core/edits/assist';

export interface AssistDialogProps {
	onClose: () => void;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

export function PitchShiftDialog({ onClose }: AssistDialogProps) {
	const [mode, setMode] = useState<PitchMode>('semitones');
	const [value, setValue] = useState(1);
	const track = useRef<HTMLDivElement>(null);
	const dragging = useRef(false);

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

	const limits = mode === 'octaves' ? { min: -4, max: 4 } : { min: -24, max: 24 };
	const unit = mode === 'octaves' ? ' 个八度' : ' 个半音';
	const delta = mode === 'octaves' ? value * 12 : value;
	const newKey = clamp(60 + delta, 0, 87);
	const percentage = ((value - limits.min) / (limits.max - limits.min)) * 100;
	const example = `示例 ${noteName(60)} → ${noteName(newKey)}`;
	const presets = mode === 'octaves' ? [-2, -1, 1, 2] : [-12, -5, -2, -1, 1, 2, 5, 12];

	function changeMode(next: PitchMode): void {
		if (next === mode) return;
		const converted = next === 'octaves'
			? (value > 0 ? 1 : (value < 0 ? -1 : 0))
			: value * 12;
		const bound = next === 'octaves' ? { min: -4, max: 4 } : { min: -24, max: 24 };
		setMode(next);
		setValue(clamp(converted, bound.min, bound.max));
	}

	function setFromPointer(event: PointerEvent): void {
		const rect = track.current?.getBoundingClientRect();
		if (!rect || rect.width === 0) return;
		const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
		setValue(Math.round(limits.min + ratio * (limits.max - limits.min)));
	}

	function onPointerDown(event: PointerEvent): void {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		dragging.current = true;
		track.current?.setPointerCapture(event.pointerId);
		setFromPointer(event);
		event.preventDefault();
	}

	function onPointerMove(event: PointerEvent): void {
		if (dragging.current) setFromPointer(event);
	}

	function endDrag(): void {
		dragging.current = false;
	}

	function onKeyDown(event: KeyboardEvent): void {
		const step = event.shiftKey ? (mode === 'octaves' ? 2 : 12) : 1;
		if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
			setValue((current) => clamp(current + step, limits.min, limits.max));
			event.preventDefault();
		} else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
			setValue((current) => clamp(current - step, limits.min, limits.max));
			event.preventDefault();
		} else if (event.key === 'Home') {
			setValue(limits.min);
			event.preventDefault();
		} else if (event.key === 'End') {
			setValue(limits.max);
			event.preventDefault();
		}
	}

	function apply(): void {
		if (value !== 0) applyPitchShift(mode, value);
		onClose();
	}

	const cells = [];
	for (let offset = limits.min; offset <= limits.max; offset += 1) {
		const pitchClass = ((offset % 12) + 12) % 12;
		const classes = ['pitch-cell'];
		if (BLACK_KEYS.has(pitchClass)) classes.push('is-black');
		if (offset === 0) classes.push('is-center');
		cells.push(<span key={offset} class={classes.join(' ')} />);
	}

	return (
		<div
			class="popup active"
			id="pitch-shift-popup"
			role="dialog"
			aria-modal="true"
			aria-label="音调偏移"
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div class="popup-content pitch-dialog">
				<div class="settings-header">
					<i class="fa-solid fa-music" />
					<h4>音调偏移</h4>
					<button class="settings-close-btn" id="pitch-shift-close-x" title="关闭" onClick={onClose}>
						&times;
					</button>
				</div>
				<div class="settings-body dlg-body">
					<div class="dlg-hint" title="只改变选中音符的音高，不改变时间位置；正数升高，负数降低。">
						<i class="fa-solid fa-circle-info" />
						<span>只改变音高，不改变节奏</span>
					</div>
					<div class="dlg-field">
						<span class="dlg-label">偏移方式</span>
						<div class="assist-seg" id="pitch-mode-seg" role="tablist">
							<button
								type="button"
								class={`assist-seg-btn${mode === 'semitones' ? ' active' : ''}`}
								data-mode="semitones"
								onClick={() => changeMode('semitones')}
							>
								按半音
							</button>
							<button
								type="button"
								class={`assist-seg-btn${mode === 'octaves' ? ' active' : ''}`}
								data-mode="octaves"
								onClick={() => changeMode('octaves')}
							>
								按八度
							</button>
						</div>
					</div>
					<div class="dlg-field">
						<span class="dlg-label">拖动选择偏移量</span>
						<div
							class="pitch-roller"
							id="pitch-roller"
							tabIndex={0}
							role="slider"
							aria-label="音调偏移量"
							aria-valuemin={limits.min}
							aria-valuemax={limits.max}
							aria-valuenow={value}
							onKeyDown={onKeyDown}
						>
							<div
								class="pitch-roller-track"
								id="pitch-track"
								ref={track}
								onPointerDown={onPointerDown}
								onPointerMove={onPointerMove}
								onPointerUp={endDrag}
								onPointerCancel={endDrag}
							>
								<div class="pitch-rail" id="pitch-rail">
									{cells}
								</div>
								<div class="pitch-knob" id="pitch-knob" style={{ left: `${percentage}%` }} />
							</div>
							<div class="pitch-scale" id="pitch-scale">
								{(mode === 'octaves' ? [-4, -2, 0, 2, 4] : [-24, -12, 0, 12, 24]).map((mark) => (
									<span
										key={mark}
										style={{ left: `${((mark - limits.min) / (limits.max - limits.min)) * 100}%` }}
									>
										{`${mark > 0 ? '+' : ''}${mark}`}
									</span>
								))}
							</div>
							<div class="pitch-readout">
								<span id="pitch-delta">
									<b>{`${value > 0 ? '+' : ''}${value}`}</b>
									{unit}
								</span>
								<span class="pitch-example" id="pitch-example">
									{example}
								</span>
							</div>
						</div>
						<div class="dlg-preset-row" id="pitch-presets">
							{presets.map((preset) => (
								<button
									type="button"
									class={`dlg-preset${value === preset ? ' active' : ''}`}
									onClick={() => setValue(preset)}
								>
									{`${preset > 0 ? '+' : ''}${preset}`}
								</button>
							))}
						</div>
						<span class="dlg-footnote">选中的音符可直接用鼠标滚轮调整音高，按住 Alt 按八度跳</span>
					</div>
				</div>
				<div class="popup-actions">
					<button class="popup-btn popup-btn-cancel" id="pitch-shift-cancel-btn" onClick={onClose}>
						取消
					</button>
					<button class="popup-btn popup-btn-primary" id="pitch-shift-ok-btn" onClick={apply}>
						应用
					</button>
				</div>
			</div>
		</div>
	);
}

function noteName(key: number): string {
	return `${NOTE_NAMES[((key % 12) + 12) % 12]}${Math.floor(key / 12) - 1}`;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, Math.round(value)));
}
