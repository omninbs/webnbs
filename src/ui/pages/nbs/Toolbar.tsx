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
import { nbsView, nbsViewTracks, setGlobalView, setTrackView } from '@/app/store/nbsView';
import { showHint } from '@/app/store/hint';
import { t } from '@/app/i18n';
import { FunctionsMenu } from '@/ui/shell/FunctionsMenu';
import { AssistPanel } from '@/ui/shell/AssistPanel';
import { Icon } from '@/ui/primitives';

export function Toolbar() {
	const [draft, setDraft] = useState<string | null>(null);
	const [menuOpen, setMenuOpen] = useState(false);
	const document = song.value;
	const tempo = document.tempo;

	const commitTempo = (raw: string): void => {
		const value = Number.parseFloat(raw);
		setDraft(null);
		if (!Number.isFinite(value) || value <= 0) {
			showHint(
				{ key: 'tempo', icon: 'Clock', label: t('dialog.tempo'), value: t('hint.blocked'), tone: 'error' },
				'pointer',
			);
			return;
		}
		const previous = song.value.tempo;
		const next = Math.min(512, Math.max(0.01, value));
		commit({ kind: 'set-metadata', patch: { tempo: next } });
		showHint(
			{
				key: 'tempo',
				icon: 'Clock',
				label: t('dialog.tempo'),
				value: String(next),
				tone: next > previous ? 'increase' : next < previous ? 'decrease' : 'normal',
			},
			'pointer',
		);
	};

	return (
		<div class="toolbar" id="toolbar">
			<div class="toolbar-section">
				<button
					class="toolbar-btn"
					id="btn-save"
					title={t('toolbar.save')}
					onClick={() => runCommand('file.save')}
				>
					<Icon name="Save" class="icon" />
				</button>
				<span class="toolbar-divider" />
				<span class="toolbar-title" id="toolbar-title">
					<span id="song-name">{document.name || 'webnbs'}</span>
				</span>
				<span class="toolbar-divider" />
				<select
					id="nbs-view-select"
					class="toolbar-view-select"
					aria-label={t('nbs.view')}
					title={t('nbs.view')}
					value={nbsView.value.mode === 'track' ? `track:${nbsView.value.trackId}` : 'global'}
					onChange={(event) => {
						const value = event.currentTarget.value;
						const label = event.currentTarget.selectedOptions[0]?.textContent ?? '';
						if (value === 'global') setGlobalView();
						else setTrackView(Number(value.slice('track:'.length)));
						showHint(
							{ key: 'nbs.view', icon: 'Layers', label: t('nbs.view'), value: label, tone: 'normal' },
							'pointer',
						);
					}}
				>
					<option value="global">{t('nbs.viewGlobal')}</option>
					{nbsViewTracks.value.map((track) => (
						<option key={track.id} value={`track:${track.id}`}>
							{track.name || `Track ${track.id}`}
						</option>
					))}
				</select>
			</div>

			<div class="toolbar-section">
				<button
					class={`toolbar-btn${isEnabled('edit.undo') ? '' : ' disabled'}`}
					id="btn-undo"
					title={t('nbs.undoCtrlZ')}
					aria-disabled={!isEnabled('edit.undo')}
					onClick={() => runCommand('edit.undo')}
				>
					<Icon name="RotateCcw" class="icon" />
				</button>
				<button
					class={`toolbar-btn${isEnabled('edit.redo') ? '' : ' disabled'}`}
					id="btn-redo"
					title={t('nbs.redoCtrlY')}
					aria-disabled={!isEnabled('edit.redo')}
					onClick={() => runCommand('edit.redo')}
				>
					<Icon name="RotateCw" class="icon" />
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
					onClick={() => runCommand('view.page.settings')}
				>
					<Icon name="Settings" class="icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-about"
					title={t('nbs.about')}
					onClick={() => runCommand('help.about')}
				>
					<Icon name="Info" class="icon" />
				</button>
				<button
					class={`toolbar-btn${assistOpen.value ? ' active' : ''}`}
					id="btn-assist"
					title={t('cmd.creationHelper')}
					aria-pressed={assistOpen.value}
					onClick={() => runCommand(assistOpen.value ? 'assist.close' : 'assist.open')}
				>
					<Icon name="Sparkles" class="icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-custom-instruments"
					title={t('dialog.customInstrument')}
					onClick={() => runCommand('app.instruments')}
				>
					<Icon name="AudioWaveform" class="icon" />
				</button>
				<button
					class="toolbar-btn"
					id="btn-functions"
					title={t('nbs.tools')}
					onClick={() => {
						const open = !menuOpen;
						setMenuOpen(open);
						showHint(
							{
								key: 'menu.functions',
								icon: 'Table2',
								label: t('nbs.tools'),
								value: open ? t('hint.on') : t('hint.off'),
								tone: open ? 'increase' : 'decrease',
							},
							'pointer',
						);
					}}
				>
					<Icon name="Table2" class="icon" />
				</button>
			</div>

			{menuOpen && <FunctionsMenu onClose={() => setMenuOpen(false)} />}
			<AssistPanel />
		</div>
	);
}
