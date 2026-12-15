/**
 * The NBS editor header: document and view controls on the left, history and tempo in the middle,
 * creation tools on the right.
 *
 * The header is a projection of stores and command ids. Add Track is a first-class action beside
 * the view selector instead of a hidden panel button, and page navigation stays in the rail so
 * there is exactly one settings entry.
 */

import { useState } from 'preact/hooks';
import { runCommand, isEnabled } from '@/app/commands';
import { commit, song } from '@/app/store/document';
import { assistOpen } from '@/app/store/assist';
import { nbsView, nbsViewTracks, setGlobalView, setTrackView } from '@/app/store/nbsView';
import { showHint } from '@/app/store/hint';
import { COMMAND_BINDINGS, formatBinding } from '@/app/keymap';
import { t } from '@/app/i18n';
import { FunctionsMenu } from '@/ui/shell/FunctionsMenu';
import { AssistPanel } from '@/ui/shell/AssistPanel';
import { Button, Icon, IconButton, NumberField, Select } from '@/ui/primitives';

export function Toolbar() {
	const [menuOpen, setMenuOpen] = useState(false);
	const document = song.value;
	const tempo = document.tempo;
	const viewValue = nbsView.value.mode === 'track' ? `track:${nbsView.value.trackId}` : 'global';
	const viewOptions = [
		{ value: 'global', label: t('nbs.viewGlobal') },
		...nbsViewTracks.value.map((track) => ({
			value: `track:${track.id}`,
			label: track.name || `Track ${track.id}`,
		})),
	];

	const reportTempo = (next: number, previous: number): void => {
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

	const commitTempo = (next: number): void => {
		const previous = song.value.tempo;
		commit({ kind: 'set-metadata', patch: { tempo: next } });
		reportTempo(next, previous);
	};

	const rejectTempo = (): void => {
		showHint(
			{ key: 'tempo', icon: 'Clock', label: t('dialog.tempo'), value: t('hint.blocked'), tone: 'error' },
			'pointer',
		);
	};

	return (
		<div class="toolbar" id="toolbar">
			<div class="toolbar-section">
				<IconButton
					id="btn-save"
					class="toolbar-btn"
					variant="ghost"
					title={t('toolbar.save')}
					icon={<Icon name="Save" />}
					onClick={() => runCommand('file.save')}
				/>
				<span class="toolbar-title" id="toolbar-title">
					<span id="song-name">{document.name || 'webnbs'}</span>
				</span>
			</div>

			<span class="toolbar-divider" />

			<div class="toolbar-section">
				<Select
					id="nbs-view-select"
					class="toolbar-view-select"
					size="sm"
					ariaLabel={t('nbs.view')}
					value={viewValue}
					options={viewOptions}
					onChange={(value) => {
						const label = viewOptions.find((option) => option.value === value)?.label ?? '';
						if (value === 'global') setGlobalView();
						else setTrackView(Number(value.slice('track:'.length)));
						showHint(
							{ key: 'nbs.view', icon: 'Layers', label: t('nbs.view'), value: label, tone: 'normal' },
							'pointer',
						);
					}}
				/>
				<Button
					id="btn-add-track"
					class="toolbar-add-track"
					variant="primary"
					size="sm"
					icon={<Icon name="Plus" />}
					title={`${t('roll.addTrackHint')} (${formatBinding(COMMAND_BINDINGS['layer.add']?.[0] ?? 'shift+a')})`}
					onClick={() => runCommand('layer.add')}
				>
					{t('cmd.addTrack')}
				</Button>
			</div>

			<span class="toolbar-divider" />

			<div class="toolbar-section">
				<IconButton
					id="btn-undo"
					class="toolbar-btn"
					variant="ghost"
					title={t('nbs.undoCtrlZ')}
					icon={<Icon name="RotateCcw" />}
					disabled={!isEnabled('edit.undo')}
					onClick={() => runCommand('edit.undo')}
				/>
				<IconButton
					id="btn-redo"
					class="toolbar-btn"
					variant="ghost"
					title={t('nbs.redoCtrlY')}
					icon={<Icon name="RotateCw" />}
					disabled={!isEnabled('edit.redo')}
					onClick={() => runCommand('edit.redo')}
				/>
			</div>

			<span class="toolbar-divider" />

			<div class="toolbar-section toolbar-tempo-section">
				<span class="toolbar-tempo-label">{t('dialog.tempo')}</span>
				<NumberField
					id="tempo-value"
					class="toolbar-tempo-field"
					value={tempo}
					min={0.01}
					max={512}
					step={0.01}
					title={t('dialog.tempoTicksSec')}
					ariaLabel={t('dialog.tempo')}
					onChange={commitTempo}
					onInvalid={rejectTempo}
				/>
			</div>

			<div class="toolbar-section toolbar-right">
				<IconButton
					id="btn-assist"
					class="toolbar-btn"
					variant="ghost"
					title={t('cmd.creationHelper')}
					icon={<Icon name="Sparkles" />}
					pressed={assistOpen.value}
					onClick={() => runCommand(assistOpen.value ? 'assist.close' : 'assist.open')}
				/>
				<IconButton
					id="btn-custom-instruments"
					class="toolbar-btn"
					variant="ghost"
					title={t('dialog.customInstrument')}
					icon={<Icon name="AudioWaveform" />}
					onClick={() => runCommand('app.instruments')}
				/>
				<IconButton
					id="btn-functions"
					class="toolbar-btn"
					variant="ghost"
					title={t('nbs.tools')}
					icon={<Icon name="Table2" />}
					pressed={menuOpen}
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
				/>
			</div>

			{menuOpen && <FunctionsMenu onClose={() => setMenuOpen(false)} />}
			<AssistPanel />
		</div>
	);
}
