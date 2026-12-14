/**
 * The performance session's overlay: the full-screen count-in and the recording status strip.
 *
 * The number is the beat the metronome is clicking, and the accent it takes marks the first beat of
 * a bar so a player can hear and see the same count. Recording replaces the full-screen shade with
 * a small strip that reports how many notes the pass has captured and offers the stop control.
 *
 * It is mounted once by the shell and reads the session alone; a dialog, a tool or a song change
 * cannot hide a count-in that is already running.
 */

import { t } from '@/app/i18n';
import {
	countdown,
	countdownDownbeat,
	performancePhase,
	recordedNotes,
	stopPerformance,
} from '@/app/performance';
import { Icon } from '@/ui/primitives';

export function CountdownOverlay() {
	const phase = performancePhase.value;
	if (phase === 'idle') return null;
	if (phase === 'recording') return <RecordingStrip />;
	return <CountIn />;
}

function CountIn() {
	const color = countdownDownbeat.value ? 'var(--accent)' : '#ffffff';
	return (
		<div
			style="position:fixed;inset:0;z-index:10002;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;background:rgba(0,0,0,0.7);pointer-events:none"
			aria-live="assertive"
		>
			<Icon name="Music" size={26} style="color:var(--accent)" />
			<div
				style={`font-size:120px;font-weight:700;line-height:1;color:${color};text-shadow:0 0 40px rgba(111,169,230,0.6);font-family:var(--font-family)`}
			>
				{countdown.value}
			</div>
			<div style="font-size:13px;color:var(--text-secondary)">{t('shell.readyToRecord')}</div>
			<div style="font-size:11px;color:var(--text-tertiary)">{t('shell.cancelHint')}</div>
		</div>
	);
}

function RecordingStrip() {
	return (
		<div
			style="position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:10002;display:flex;align-items:center;gap:8px;padding:5px 8px;border:1px solid var(--ctrl-stroke-default);border-radius:6px;background:rgba(17,17,17,0.94);box-shadow:0 6px 20px rgba(0,0,0,0.45);color:var(--text-primary);font-size:12px"
			aria-live="polite"
		>
			<Icon name="Circle" size={9} style="color:#f04040" />
			<span>{`${t('shell.recording')} · ${t('unit.note')} ${recordedNotes.value.length}`}</span>
			<button
				type="button"
				style="display:inline-flex;align-items:center;gap:5px;padding:2px 7px;border:1px solid var(--ctrl-stroke-default);border-radius:4px;background:var(--ctrl-fill-default);color:var(--text-primary);font-size:11px;cursor:pointer"
				title={t('shell.stopRecording')}
				onClick={stopPerformance}
			>
				<Icon name="Square" />
				{t('shell.stopRecording')}
			</button>
		</div>
	);
}
