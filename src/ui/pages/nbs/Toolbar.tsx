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
import { runCommand, isEnabled, isVisible } from '@/app/commands';
import { commit, song } from '@/app/store/document';
import { assistOpen } from '@/app/store/assist';
import { openDialog } from '@/app/store/ui';
import { t } from '@/app/i18n';
import { FunctionsMenu } from '@/ui/shell/FunctionsMenu';
import { setPage } from '@/app/store/page';
import { AssistPanel } from '@/ui/shell/AssistPanel';

export function Toolbar() {
	const [draft, setDraft] = useState<string | null>(null);
	const [menuOpen, setMenuOpen] = useState(false);
	const document = song.value;
	const tempo = document.tempo;

	const commitTempo = (raw: string): void => {
		const value = Number.parseFloat(raw);
		setDraft(null);
		if (!Number.isFinite(value) || value <= 0) return;
		commit({ kind: 'set-metadata', patch: { tempo: Math.min(512, Math.max(0.01, value)) } });
	};

	return (
		<div class="toolbar" id="toolbar">
			<div class="toolbar-section">
				{isVisible('file.save') ? (
					<button
						class="toolbar-btn"
						id="btn-save"
						title={t('toolbar.save')}
						onClick={() => runCommand('file.save')}
					>
						<i class="fa-solid fa-floppy-disk icon" />
					</button>
				) : null}
				<span class="toolbar-divider" />
				<span class="toolbar-title" id="toolbar-title">
					<span id="song-name">{document.name || 'webnbs'}</span>
				</span>
			</div>

			<div class="toolbar-section">
				<button
					class="toolbar-btn"
					id="btn-undo"
					title={t('nbs.undoCtrlZ')}
					disabled={!isEnabled('edit.undo')}
					onClick={() => runCommand('edit.undo')}
				>
					<i class="fa-solid fa-rotate-left icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-redo"
					title={t('nbs.redoCtrlY')}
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
					{t('dialog.tempo')}
				</span>
				<input
					type="number"
					id="tempo-value"
					value={draft ?? String(tempo)}
					min="0"
					max="512"
					step="0.01"
					placeholder="t/s"
					title={t('dialog.tempoTicksSec')}
					style="width:60px;padding:2px 6px;font-size:12px;text-align:center;background:transparent;border:1px solid var(--ctrl-stroke-default);border-radius:4px;color:var(--text-primary);font-variant-numeric:tabular-nums"
					onInput={(event) => setDraft((event.target as HTMLInputElement).value)}
					onChange={(event) => commitTempo((event.target as HTMLInputElement).value)}
					onBlur={(event) => commitTempo((event.target as HTMLInputElement).value)}
				/>
			</div>

			<div class="toolbar-section toolbar-right">
				<button
					class="toolbar-btn"
					id="btn-settings"
					title={t('common.settings')}
					onClick={() => setPage('settings')}
				>
					<i class="fa-solid fa-gear icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-about"
					title={t('nbs.about')}
					onClick={() => openDialog('about')}
				>
					<i class="fa-solid fa-circle-info icon" />
				</button>
				<button
					class={`toolbar-btn${assistOpen.value ? ' active' : ''}`}
					id="btn-assist"
					title={t('cmd.creationHelper')}
					aria-pressed={assistOpen.value}
					onClick={() => runCommand(assistOpen.value ? 'assist.close' : 'assist.open')}
				>
					<i class="fa-solid fa-wand-magic-sparkles icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-custom-instruments"
					title={t('dialog.customInstrument')}
					onClick={() => openDialog('instruments')}
				>
					<i class="fa-solid fa-wave-square icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-functions"
					title={t('nbs.tools')}
					onClick={() => setMenuOpen((open) => !open)}
				>
					<i class="fa-solid fa-table-cells-large icon" />
				</button>
			</div>

			{menuOpen && <FunctionsMenu onClose={() => setMenuOpen(false)} />}
			<AssistPanel />
		</div>
	);
}
