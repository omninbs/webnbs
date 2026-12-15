/**
 * The bottom status bar: transport controls, position and note count, then the current instrument.
 *
 * The bar is the same strip in every page, so it carries no page switch any more: the left rail is
 * the only navigation, and a second control would be a second truth about which page is showing.
 *
 * Playback presses are command ids and the readouts are store projections; the component keeps no
 * state at all.
 */

import { runCommand } from '@/app/commands';
import { t } from '@/app/i18n';
import { song } from '@/app/store/document';
import { contentLength, flatNotes } from '@/core/song/song';
import { playing, position } from '@/app/store/transport';
import { currentInstrument } from '@/app/store/selection';
import { instrumentIconUrl, vanillaInstrumentLabel } from '@/app/i18n/instruments';
import { instrumentColor } from '@/core/song/palette';
import { Icon } from '@/ui/primitives';

/**
 * The position readout: a negative tick keeps its sign, and a fraction under half a hundredth
 * prints as plain `0.00` instead of the signed zero `-0.00`.
 */
function formatTick(tick: number): string {
	const text = tick.toFixed(2);
	return Number(text) === 0 ? '0.00' : text;
}

export function StatusBar() {
	const document = song.value;
	const instrument = currentInstrument.value;
	const name = vanillaInstrumentLabel(instrument);

	return (
		<div
			class="status-bar"
			id="status-bar"
			style="display:flex;align-items:center;padding:0 8px;background:rgba(0,0,0,0.3);border-top:1px solid var(--ctrl-stroke-default);flex-shrink:0;gap:10px;font-size:12px;color:var(--text-secondary)"
		>
			<div class="status-controls" style="display:flex;align-items:center;gap:8px">
				<button
					class="toolbar-btn play-btn"
					id="btn-play"
					title={t('nbs.playPauseSpace')}
					style="min-width:28px;min-height:24px;font-size:11px;border-radius:4px"
					onClick={() => runCommand('transport.toggle')}
				>
					<Icon name={playing.value ? 'Pause' : 'Play'} solid />
				</button>
				<button
					class="toolbar-btn"
					id="btn-stop"
					title={t('nbs.stopEsc')}
					style="min-width:24px;min-height:24px;font-size:11px"
					onClick={() => runCommand('transport.stop')}
				>
					<Icon name="Square" solid />
				</button>
				<span id="progress-time" style="font-family:var(--font-family-mono);font-size:11px;white-space:nowrap">
					{`${formatTick(position.value)} / ${contentLength(document)} tick`}
				</span>
				<span id="note-count" style="font-size:11px;color:var(--text-tertiary)">
					{`${t('unit.note')}: ${flatNotes(document).length}`}
				</span>
			</div>

			<div style="margin-left:auto;display:flex;align-items:center;gap:8px">
				<button
					class="status-control-btn"
					id="btn-instrument-selector"
					title={t('nbs.selectInstrument')}
					style="display:flex;align-items:center;gap:4px;background:none;border:none;color:var(--text-secondary);cursor:pointer;font-size:12px;padding:2px 6px;border-radius:4px"
					onClick={() => runCommand('app.instruments')}
				>
					<span
						id="inst-color-dot"
						style={`display:inline-block;width:16px;height:16px;border-radius:3px;background:${instrumentColor(instrument)};position:relative;overflow:hidden;vertical-align:middle`}
					>
						<img
							src={instrumentIconUrl(instrument)}
							alt=""
							aria-hidden="true"
							style="width:100%;height:100%;object-fit:contain"
						/>
					</span>
					<span id="inst-name-text" style="vertical-align:middle">
						{name}
					</span>
				</button>
			</div>
		</div>
	);
}
