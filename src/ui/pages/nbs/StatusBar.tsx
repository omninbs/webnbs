/**
 * The NBS footer: transport controls and the time/note readouts on the left, the active
 * instrument on the right.
 *
 * Every press is a command id and every readout is a store projection; the bar keeps no state.
 */

import { runCommand } from '@/app/commands';
import { t } from '@/app/i18n';
import { song } from '@/app/store/document';
import { contentLength, flatNotes } from '@/core/song/song';
import { playing, position } from '@/app/store/transport';
import { currentInstrument } from '@/app/store/selection';
import { instrumentIconUrl, vanillaInstrumentLabel } from '@/app/i18n/instruments';
import { instrumentColor } from '@/core/song/palette';
import { Button, Icon, IconButton } from '@/ui/primitives';

function formatTick(tick: number): string {
	const text = tick.toFixed(2);
	return Number(text) === 0 ? '0.00' : text;
}

export function StatusBar() {
	const document = song.value;
	const instrument = currentInstrument.value;
	const name = vanillaInstrumentLabel(instrument);

	return (
		<div class="status-bar" id="status-bar">
			<div class="status-controls">
				<IconButton
					id="btn-play"
					class="status-play"
					variant="ghost"
					title={t('nbs.playPauseSpace')}
					icon={<Icon name={playing.value ? 'Pause' : 'Play'} solid />}
					onClick={() => runCommand('transport.toggle')}
				/>
				<IconButton
					id="btn-stop"
					class="status-stop"
					variant="ghost"
					title={t('nbs.stopEsc')}
					icon={<Icon name="Square" solid />}
					onClick={() => runCommand('transport.stop')}
				/>
				<span class="status-time" id="progress-time">
					{`${formatTick(position.value)} / ${contentLength(document)} tick`}
				</span>
				<span class="status-note-count" id="note-count">
					{`${t('unit.note')}: ${flatNotes(document).length}`}
				</span>
			</div>

			<div class="status-right">
				<Button
					id="btn-instrument-selector"
					variant="ghost"
					class="status-instrument"
					title={t('nbs.selectInstrument')}
					onClick={() => runCommand('app.instruments')}
				>
					<span
						id="inst-color-dot"
						class="status-inst-dot"
						style={`background:${instrumentColor(instrument)}`}
					>
						<img src={instrumentIconUrl(instrument)} alt="" aria-hidden="true" />
					</span>
					<span id="inst-name-text" class="status-inst-name">
						{name}
					</span>
				</Button>
			</div>
		</div>
	);
}
