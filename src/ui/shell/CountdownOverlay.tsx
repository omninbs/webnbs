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
import { Button, Icon } from '@/ui/primitives';

export function CountdownOverlay() {
	const phase = performancePhase.value;
	if (phase === 'idle') return null;
	if (phase === 'recording') return <RecordingStrip />;
	return <CountIn />;
}

function CountIn() {
	const downbeat = countdownDownbeat.value;
	return (
		<div class="countdown-overlay" aria-live="assertive">
			<Icon name="Music" size={26} class="countdown-icon" />
			<div class={`countdown-number${downbeat ? ' is-downbeat' : ''}`}>{countdown.value}</div>
			<div class="countdown-title">{t('shell.readyToRecord')}</div>
			<div class="countdown-hint">{t('shell.cancelHint')}</div>
		</div>
	);
}

function RecordingStrip() {
	return (
		<div class="recording-strip" aria-live="polite">
			<Icon name="Circle" size={9} class="recording-dot" />
			<span>{`${t('shell.recording')} | ${t('unit.note')} ${recordedNotes.value.length}`}</span>
			<Button size="sm" icon="Square" title={t('shell.stopRecording')} onClick={stopPerformance}>
				{t('shell.stopRecording')}
			</Button>
		</div>
	);
}
