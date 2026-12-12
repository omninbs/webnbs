/**
 * Performance setup: the previous editor's popup for a recording pass.
 *
 * Every row and every inline metric is the legacy popup's, so the surface keeps the same header,
 * rhythm and footer its users learned: the metronome and its time signature, the passing tempo,
 * the note snap, sustain recording, the armed track read-out the canvas feeds, and the external
 * MIDI switch. The values live in `app/performance.ts`, so reopening the dialog shows what the last
 * visit chose and only 开始演奏 starts a pass.
 *
 * The armed layers are the canvas selection projected through `armedLayers`; the dialog never keeps
 * a second copy. Starting hands the pass its snap and sustain policy too, so the count-in and the
 * captured notes follow exactly what the rows show.
 */

import { useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import {
	armedLayers,
	performanceSettings,
	startPerformance,
	TIME_SIGNATURES,
	updatePerformanceSettings,
} from '@/app/performance';
import { song } from '@/app/store/document';
import { TICKS_PER_BEAT } from '@/core/song/time';
import { Button, Dialog } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

const TPS_MIN = 0.01;
const TPS_MAX = 655.35;

export function PerformanceSetupDialog({ onClose }: DialogViewProps) {
	const settings = performanceSettings.value;
	const armed = armedLayers.value;
	const layers = song.value.layers;
	const [tempoText, setTempoText] = useState(() => String(settings.tempo > 0 ? settings.tempo : song.value.tempo));
	const [missingTrack, setMissingTrack] = useState(false);

	const tempoValue = Number.parseFloat(tempoText);
	const tempoValid = Number.isFinite(tempoValue) && tempoValue >= TPS_MIN && tempoValue <= TPS_MAX;
	const trackNames = armed.map((index) => layers[index]?.name || `${t('音轨')} ${index + 1}`);
	const snapStep = Math.max(1, Math.round((TICKS_PER_BEAT * 4) / settings.snapDivision));
	// The stored `0` means "follow the song", which the legacy select showed as its 4/4 default.
	const beatChoice = (TIME_SIGNATURES as readonly number[]).includes(settings.timeSignature)
		? settings.timeSignature
		: 4;

	function changeTempo(text: string): void {
		setTempoText(text);
		const parsed = Number.parseFloat(text);
		if (Number.isFinite(parsed) && parsed > 0) updatePerformanceSettings({ tempo: parsed });
	}

	function start(): void {
		if (armed.length === 0) {
			setMissingTrack(true);
			return;
		}
		startPerformance({
			layers: armed,
			metronome: settings.metronome,
			timeSignature: settings.timeSignature,
			tempo: tempoValid ? tempoValue : 0,
			snapEnabled: settings.snapEnabled,
			snapDivision: settings.snapDivision,
			sustainRecord: settings.sustainRecord,
			midiDevice: settings.midiDevice,
		});
		onClose();
	}

	return (
		<Dialog
			title={t('演奏模式设置')}
			icon="fa-music"
			width={480}
			onClose={onClose}
			closeLabel={t('关闭')}
			footer={
				<>
					<Button variant="ghost" onClick={onClose}>
						{t('取消')}
					</Button>
					<Button variant="primary" onClick={start}>
						{t('开始演奏')}
					</Button>
				</>
			}
		>
			<div class="settings-row">
				<label class="settings-label">节拍器:</label>
				<select
					id="perf-beat"
					aria-label={t('节拍器:')}
					style="padding:4px 8px;border:1px solid var(--ctrl-stroke-default);border-radius:4px;background:var(--ctrl-fill-default);color:var(--text-primary);font-size:12px;"
					value={String(beatChoice)}
					onChange={(event) =>
						updatePerformanceSettings({ timeSignature: Number.parseInt(event.currentTarget.value, 10) })
					}
				>
					{TIME_SIGNATURES.map((beats) => (
						<option key={beats} value={String(beats)}>
							{`${beats}/4`}
						</option>
					))}
				</select>
				<label style="display:flex;align-items:center;gap:4px;margin-left:12px;cursor:pointer;font-size:12px;">
					<input
						type="checkbox"
						id="perf-metronome-enabled"
						checked={settings.metronome}
						onChange={(event) => updatePerformanceSettings({ metronome: event.currentTarget.checked })}
					/>
					{t('启用')}
				</label>
			</div>

			<div class="settings-row">
				<label class="settings-label">速度:</label>
				<input
					type="number"
					id="perf-tempo"
					min="0"
					max="512"
					step="0.01"
					aria-label={t('速度')}
					style="width:70px;padding:4px 6px;font-size:12px;border:1px solid var(--ctrl-stroke-default);border-radius:4px;background:var(--ctrl-fill-default);color:var(--text-primary);text-align:center;"
					value={tempoText}
					onInput={(event) => changeTempo(event.currentTarget.value)}
					onBlur={() => {
						if (!tempoValid) setTempoText(String(settings.tempo > 0 ? settings.tempo : song.value.tempo));
					}}
				/>
				<span style="font-size:11px;color:var(--text-tertiary);">TPS</span>
			</div>

			<div class="settings-row" style="flex-direction:column;align-items:flex-start;gap:4px;">
				<label class="settings-label" style="display:flex;align-items:center;gap:6px;">
					<input
						type="checkbox"
						id="perf-snap-enabled"
						checked={settings.snapEnabled}
						onChange={(event) => updatePerformanceSettings({ snapEnabled: event.currentTarget.checked })}
					/>
					{t('音符吸附')}
				</label>
				<select
					id="perf-snap-beat"
					aria-label={t('音符吸附')}
					style="padding:4px 8px;border:1px solid var(--ctrl-stroke-default);border-radius:4px;background:var(--ctrl-fill-default);color:var(--text-primary);font-size:12px;"
					value={String(settings.snapDivision)}
					onChange={(event) =>
						updatePerformanceSettings({ snapDivision: Number.parseInt(event.currentTarget.value, 10) })
					}
				>
					{[2, 4, 8, 16, 32].map((division) => (
						<option key={division} value={String(division)}>
							{`1/${division}`}
						</option>
					))}
				</select>
				<span id="perf-snap-info" style="font-size:11px;color:var(--text-tertiary);">
					{settings.snapEnabled
						? `吸附到: 1/${settings.snapDivision}音符 (每${snapStep}tick)`
						: '未开启吸附，默认到各子'}
				</span>
			</div>

			<div
				class="settings-row"
				style="font-size:12px;padding:8px;background:var(--ctrl-fill-tertiary);border-radius:4px;flex-direction:column;align-items:flex-start;gap:4px;"
			>
				<label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
					<input
						type="checkbox"
						id="perf-sustain-record"
						checked={settings.sustainRecord}
						onChange={(event) => updatePerformanceSettings({ sustainRecord: event.currentTarget.checked })}
					/>
					{t('延音录制')}
				</label>
				<div style="font-size:11px;color:var(--text-tertiary);padding-left:22px;">按住琴键会按持续时长补齐音符</div>
			</div>

			<div
				class="settings-row"
				id="perf-track-info"
				style="font-size:12px;color:var(--text-secondary);padding:8px;background:var(--ctrl-fill-tertiary);border-radius:4px;flex-direction:column;align-items:flex-start;gap:4px;"
			>
				<div style="display:flex;align-items:center;gap:6px;">
					<i class="fa-solid fa-layer-group" />
					<span
						id="perf-track-name"
						style={trackNames.length === 0 ? 'color:#ff6b6b;' : undefined}
					>
						{trackNames.length > 0
							? `录制到: ${trackNames.join(', ')}`
							: missingTrack
								? '请先在画布中点击选择要录制的音轨！'
								: '请在画布中点击选择要录制的音轨'}
					</span>
				</div>
				<div style="font-size:11px;color:var(--text-tertiary);">提示: 在画布中点击音轨行可选择/取消选择，可多选</div>
			</div>

			<div
				class="settings-row"
				style="font-size:12px;padding:8px;background:var(--ctrl-fill-tertiary);border-radius:4px;flex-direction:column;align-items:flex-start;gap:6px;"
			>
				<label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
					<input
						type="checkbox"
						id="perf-midi-device"
						checked={settings.midiDevice}
						onChange={(event) => updatePerformanceSettings({ midiDevice: event.currentTarget.checked })}
					/>
					{t('外部 MIDI 设备输入')}
				</label>
				<div id="perf-midi-device-status" style="font-size:11px;color:var(--text-tertiary);padding-left:22px;">
					{t('未连接')}
				</div>
				<div style="font-size:11px;color:var(--text-tertiary);padding-left:22px;">
					勾选后可连接外部 MIDI 键盘/架子鼓进行输入
				</div>
			</div>
		</Dialog>
	);
}
