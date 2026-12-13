/**
 * The top toolbar: file and save, the song title, undo and redo, the tempo field and the running
 * position readout, then the overflow buttons that open the feature panels.
 *
 * Every control is the previous editor's control: same icon, same title, same order, same metrics,
 * because the stylesheet that draws them is the stylesheet that drew them there.
 *
 * The component holds only the tempo field's editing draft; every other value is read from a store
 * and every other press is a command id.
 */

import { useState } from 'preact/hooks';
import { runCommand, isEnabled } from '@/app/commands';
import { commit, song } from '@/app/store/document';
import { assistOpen } from '@/app/store/assist';
import { position } from '@/app/store/transport';
import { openDialog } from '@/app/store/ui';
import { t } from '@/app/i18n';
import { FunctionsMenu } from './FunctionsMenu';
import { FileMenu } from './FileMenu';
import { AssistPanel } from './AssistPanel';
import { formatClock, formatBeatProgress } from './format';

export function Toolbar() {
	const [draft, setDraft] = useState<string | null>(null);
	const [menuOpen, setMenuOpen] = useState(false);
	const [fileOpen, setFileOpen] = useState(false);
	const document = song.value;
	const tempo = document.tempo;

	const commitTempo = (raw: string): void => {
		const value = Number.parseFloat(raw);
		setDraft(null);
		if (!Number.isFinite(value) || value <= 0) return;
		commit({ kind: 'set-metadata', patch: { tempo: Math.min(512, Math.max(0.01, value)) } });
	};

	const clock = formatClock(position.value / (tempo > 0 ? tempo : 1));
	const total = formatClock(durationTicks() / (tempo > 0 ? tempo : 1));
	const beat = formatBeatProgress(position.value);

	return (
		<div class="toolbar" id="toolbar">
			<div class="toolbar-section">
				<button
					class="toolbar-btn"
					id="btn-file"
					title={t('文件')}
					onClick={() => setFileOpen((open) => !open)}
				>
					<i class="fa-solid fa-file icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-save"
					title={t('保存 (Ctrl+S)')}
					onClick={() => runCommand('file.save')}
				>
					<i class="fa-solid fa-floppy-disk icon" />
				</button>
				<span class="toolbar-divider" />
				<span class="toolbar-title" id="toolbar-title">
					<span id="song-name">{document.name || 'webnbs'}</span>
				</span>
			</div>

			<div class="toolbar-section">
				<button
					class="toolbar-btn"
					id="btn-undo"
					title={t('撤销 (Ctrl+Z)')}
					disabled={!isEnabled('edit.undo')}
					onClick={() => runCommand('edit.undo')}
				>
					<i class="fa-solid fa-rotate-left icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-redo"
					title={t('重做 (Ctrl+Y)')}
					disabled={!isEnabled('edit.redo')}
					onClick={() => runCommand('edit.redo')}
				>
					<i class="fa-solid fa-rotate-right icon" />
				</button>
			</div>

			<div class="toolbar-section toolbar-tempo-section">
				<span
					style="font-size:12px;color:var(--text-secondary);margin-right:2px;white-space:nowrap"
				>
					{t('速度')}
				</span>
				<input
					type="number"
					id="tempo-value"
					value={draft ?? String(tempo)}
					min="0"
					max="512"
					step="0.01"
					placeholder="t/s"
					title={t('速度 (Tick/秒)')}
					style="width:60px;padding:2px 6px;font-size:12px;text-align:center;background:transparent;border:1px solid var(--ctrl-stroke-default);border-radius:4px;color:var(--text-primary);font-variant-numeric:tabular-nums"
					onInput={(event) => setDraft((event.target as HTMLInputElement).value)}
					onChange={(event) => commitTempo((event.target as HTMLInputElement).value)}
					onBlur={(event) => commitTempo((event.target as HTMLInputElement).value)}
				/>
			</div>

			<div class="mobile-bar-progress" id="mobile-bar-progress">
				<div class="mbp-group">
					<div class="mbp-time" id="mbp-time" title={t('实际时长 / 全长')}>
						<span class="mbp-time-current" id="mbp-time-current">
							{clock}
						</span>
						<span class="mbp-time-total" id="mbp-time-total">
							{'/ ' + total}
						</span>
					</div>
					<div class="mbp-chip mbp-tempo" id="mbp-tempo">
						<button type="button" class="mbp-tempo-readout" id="mbp-tempo-readout">
							<span id="mbp-tempo-value">{tempo.toFixed(2)}</span>
							<span class="mbp-tempo-unit">t/s</span>
						</button>
					</div>
					<div class="mbp-chip mbp-beat" id="mbp-beat" title={t('节拍进度: 全音 · 四分 · 十六分')}>
						<span id="mbp-beat-whole">{beat.whole}</span>
						<span class="mbp-beat-sep">·</span>
						<span id="mbp-beat-quarter">{beat.quarter}</span>
						<span class="mbp-beat-sep">·</span>
						<span id="mbp-beat-sixteenth">{beat.sixteenth}</span>
					</div>
				</div>
			</div>

			<div class="toolbar-section toolbar-right">
				<button
					class="toolbar-btn"
					id="btn-settings"
					title={t('设置')}
					onClick={() => openDialog('preferences')}
				>
					<i class="fa-solid fa-gear icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-about"
					title={t('关于')}
					onClick={() => openDialog('about')}
				>
					<i class="fa-solid fa-circle-info icon" />
				</button>
				<button
					class={`toolbar-btn${assistOpen.value ? ' active' : ''}`}
					id="btn-assist"
					title={t('创作辅助')}
					aria-pressed={assistOpen.value}
					onClick={() => runCommand(assistOpen.value ? 'assist.close' : 'assist.open')}
				>
					<i class="fa-solid fa-wand-magic-sparkles icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-custom-instruments"
					title={t('自定义音色')}
					onClick={() => openDialog('instruments')}
				>
					<i class="fa-solid fa-wave-square icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-functions"
					title={t('功能')}
					onClick={() => setMenuOpen((open) => !open)}
				>
					<i class="fa-solid fa-table-cells-large icon" />
				</button>
			</div>

			{fileOpen && <FileMenu onClose={() => setFileOpen(false)} />}
			{menuOpen && <FunctionsMenu onClose={() => setMenuOpen(false)} />}
			<AssistPanel />
		</div>
	);
}

/** Total length of the song in ticks, so the readout's denominator matches what playback covers. */
function durationTicks(): number {
	let end = 0;
	for (const note of song.value.notes) end = Math.max(end, note.tick);
	return Math.max(song.value.length, end + 1);
}
