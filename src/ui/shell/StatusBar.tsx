/**
 * The bottom status bar: the editor-type switch, transport controls, position and note count, then
 * the current instrument at the right edge.
 *
 * It is the same strip in all three editor views, which is why the switch lives here rather than in
 * the toolbar: the view it changes is the thing the bar sits under.
 *
 * Playback presses are command ids and the readouts are store projections; the only local state is
 * nothing at all.
 */

import { runCommand } from '@/app/commands';
import { openPianoWindow } from '@/app/commands/piano-window';
import { t } from '@/app/i18n';
import { song } from '@/app/store/document';
import { playing, position } from '@/app/store/transport';
import { viewMode, setViewMode, VIEW_MODES } from '@/app/store/viewmode';
import { currentInstrument } from '@/app/store/selection';
import { instrumentIconUrl, vanillaInstrumentLabel } from '@/app/i18n/instruments';
import { instrumentColor } from '@/core/song/palette';
import { openDialog } from '@/app/store/ui';

export function StatusBar() {
	const document = song.value;
	const mode = viewMode.value;
	const instrument = currentInstrument.value;
	const name = vanillaInstrumentLabel(instrument);

	return (
		<div
			class="status-bar"
			id="status-bar"
			style="display:flex;align-items:center;padding:0 8px;background:rgba(0,0,0,0.3);border-top:1px solid var(--ctrl-stroke-default);flex-shrink:0;gap:10px;font-size:12px;color:var(--text-secondary)"
		>
			<div class="edit-mode-switch" id="edit-mode-switch" role="tablist" title={t('切换编辑模式')}>
				{VIEW_MODES.map((entry) => (
					<span
						key={entry.mode}
						class={`ems-opt ${entry.cls}${entry.mode === mode ? ' active' : ''}`}
						data-mode={entry.mode}
						role="tab"
						aria-selected={entry.mode === mode}
						onClick={() => {
							// 钢琴窗永远从整曲打开; 只看某一段就从片段视图里双击那个片段.
							if (entry.mode === 'piano') openPianoWindow(null);
							else setViewMode(entry.mode);
						}}
					>
						{t(entry.label)}
					</span>
				))}
			</div>

			<div class="status-controls" style="display:flex;align-items:center;gap:8px">
				<button
					class="toolbar-btn play-btn"
					id="btn-play"
					title={t('播放/暂停 (Space)')}
					style="min-width:28px;min-height:24px;font-size:11px;border-radius:4px"
					onClick={() => runCommand('transport.toggle')}
				>
					<i class={playing.value ? 'fa-solid fa-pause' : 'fa-solid fa-play'} />
				</button>
				<button
					class="toolbar-btn"
					id="btn-stop"
					title={t('停止 (Esc)')}
					style="min-width:24px;min-height:24px;font-size:11px"
					onClick={() => runCommand('transport.stop')}
				>
					<i class="fa-solid fa-stop" />
				</button>
				<span id="progress-time" style="font-family:var(--font-family-mono);font-size:11px;white-space:nowrap">
					{`${position.value.toFixed(2)} / ${document.length} tick`}
				</span>
				<span id="note-count" style="font-size:11px;color:var(--text-tertiary)">
					{`${t('音符')}: ${document.notes.length}`}
				</span>
			</div>

			<div style="margin-left:auto;display:flex;align-items:center;gap:8px">
				<button
					class="status-control-btn"
					id="btn-instrument-selector"
					title={t('选择乐器')}
					style="display:flex;align-items:center;gap:4px;background:none;border:none;color:var(--text-secondary);cursor:pointer;font-size:12px;padding:2px 6px;border-radius:4px"
					onClick={() => openDialog('instruments')}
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
