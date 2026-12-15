/**
 * The library editor: every door into a document on the left, the song's own properties on the right.
 *
 * The left browser groups file, project, import and export commands plus device files; the right
 * inspector edits the open song's metadata through the shared primitive controls. The page owns no
 * document state: every action is a command id and every edit commits a metadata patch.
 */

import './library.css';
import { useEffect, useState } from 'preact/hooks';
import { isEnabled, isVisible, runCommand } from '@/app/commands';
import { hasDocument } from '@/app/commands/availability';
import { t } from '@/app/i18n';
import type { TextKey } from '@/app/i18n';
import type { IconName } from '@/app/icons';
import {
	deleteStored,
	openStored,
	recentDocuments,
	renameStored,
	restorableProject,
	resumeLast,
	saveDocumentToHistory,
	type StoredDocument,
} from '@/app/store/documents';
import { commit, dirty, fileName, song } from '@/app/store/document';
import { instrumentColor } from '@/core/song/palette';
import { flatNotes } from '@/core/song/song';
import { vanillaInstrumentLabel } from '@/app/i18n/instruments';
import { toast } from '@/app/store/ui';
import { Checkbox, Icon, IconButton, NumberField, TextField } from '@/ui/primitives';

interface Action {
	command: string;
	label: TextKey;
	icon: IconName;
}

const NEW_ACTIONS: readonly Action[] = [
	{ command: 'file.new', label: 'menu.file.new', icon: 'FilePlus2' },
	{ command: 'file.open', label: 'menu.file.open', icon: 'FolderOpen' },
	{ command: 'file.save', label: 'menu.file.save', icon: 'Save' },
];

const PROJECT_ACTIONS: readonly Action[] = [
	{ command: 'project.save', label: 'menu.file.saveProject', icon: 'Archive' },
	{ command: 'project.open', label: 'menu.file.openProject', icon: 'PackageOpen' },
];

const IMPORT_ACTIONS: readonly Action[] = [
	{ command: 'file.importMidi', label: 'menu.file.importMidi', icon: 'FileInput' },
];

const EXPORT_ACTIONS: readonly Action[] = [
	{ command: 'export.nbs', label: 'menu.exportAsNbs', icon: 'FileCode' },
	{ command: 'export.mnb', label: 'menu.exportAsMnbProject', icon: 'Archive' },
	{ command: 'export.audio', label: 'menu.exportAsAudio', icon: 'Volume2' },
	{ command: 'export.lyrics', label: 'menu.exportLyricMetadata', icon: 'Mic' },
	{ command: 'export.batch', label: 'toast.batchExport', icon: 'Layers' },
];

type MetaField = 'name' | 'author' | 'originalAuthor' | 'description';

export function LibraryPage() {
	const document = song.value;
	const hasSong = hasDocument.value;
	const restorable = hasSong ? null : restorableProject();
	const recents = recentDocuments();

	return (
		<div class="page page-library" data-page="library">
			<header class="editor-header">
				<Icon name="FolderOpen" class="editor-header-icon" />
				<h2 class="editor-header-title">{t('rail.library')}</h2>
				<span class="editor-header-sub">{fileName.value ?? (hasSong ? document.name : 'webnbs')}</span>
				{dirty.value ? <span class="lib-dirty">{t('library.unsaved')}</span> : null}
			</header>

			<div class="lib-layout">
				<aside class="lib-browser">
					<GroupTitle label={t('common.file')} />
					<CommandRows actions={NEW_ACTIONS} />
					<CommandRows actions={PROJECT_ACTIONS} />
					{hasSong ? (
						<button type="button" class="lib-row" onClick={() => saveToDevice()}>
							<Icon name="Database" class="lib-row-icon" />
							<span class="lib-row-label">{t('library.saveToDeviceList')}</span>
						</button>
					) : null}
					{restorable ? <ResumeRow restorable={restorable} /> : null}
					<ActionGroup title="library.importGroup" actions={IMPORT_ACTIONS} />
					<ActionGroup title="library.exportGroup" actions={EXPORT_ACTIONS} />
					{recents.length > 0 ? (
						<>
							<GroupTitle label={t('library.recentFiles')} />
							<ul class="lib-recents">
								{recents.map((entry) => (
									<RecentRow key={entry.id} entry={entry} />
								))}
							</ul>
						</>
					) : null}
				</aside>

				<section class="lib-inspector">
					{hasSong ? <SongMeta document={document} /> : <AppInfo />}
				</section>
			</div>
		</div>
	);
}

function GroupTitle({ label }: { label: string }) {
	return <h3 class="lib-group">{label}</h3>;
}

function saveToDevice(): void {
	if (saveDocumentToHistory()) toast(t('library.savedToThisDevice'), 'success');
	else toast(t('library.saveFailed'), 'error');
}

const HOMEPAGE = 'https://omninbs.github.io/webnbs/';
const SOURCE = 'https://github.com/omninbs/webnbs';
const ISSUES = 'https://github.com/omninbs/webnbs/issues';

function AppInfo() {
	return (
		<div class="lib-about">
			<h1 class="lib-about-name">webnbs</h1>
			<p class="lib-about-version">{__APP_VERSION__}</p>
			<p class="lib-about-line">{t('library.appDescription')}</p>
			<div class="lib-about-links">
				<a href={HOMEPAGE} target="_blank" rel="noopener noreferrer">
					{t('library.homepage')}
				</a>
				<a href={SOURCE} target="_blank" rel="noopener noreferrer">
					GitHub
				</a>
				<a href={ISSUES} target="_blank" rel="noopener noreferrer">
					{t('library.issues')}
				</a>
			</div>
		</div>
	);
}

function ActionGroup(props: { title: TextKey; actions: readonly Action[] }) {
	if (!props.actions.some((action) => isVisible(action.command))) return null;
	return (
		<>
			<GroupTitle label={t(props.title)} />
			<CommandRows actions={props.actions} />
		</>
	);
}

function CommandRows(props: { actions: readonly Action[] }) {
	const visible = props.actions.filter((action) => isVisible(action.command));
	return (
		<div class="lib-group-rows">
			{visible.map((action) => {
				const enabled = isEnabled(action.command);
				return (
					<button
						key={action.command}
						type="button"
						class={`lib-row${enabled ? '' : ' disabled'}`}
						aria-disabled={!enabled || undefined}
						onClick={() => runCommand(action.command)}
					>
						<Icon name={action.icon} class="lib-row-icon" />
						<span class="lib-row-label">{t(action.label)}</span>
					</button>
				);
			})}
		</div>
	);
}

function ResumeRow(props: { restorable: NonNullable<ReturnType<typeof restorableProject>> }) {
	const { restorable } = props;
	return (
		<button
			type="button"
			class="lib-row lib-row-resume"
			onClick={() => {
				if (!resumeLast()) toast(t('library.noProjectToRestore'), 'error');
			}}
		>
			<Icon name="History" class="lib-row-icon" />
			<span class="lib-row-label">
				{restorable.name}
				<span class="lib-row-note">
					{restorable.source === 'draft' ? t('library.unsavedDraft') : t('library.lastSavedFile')} ·{' '}
					{t('library.countNotes', { count: restorable.noteCount })}
				</span>
			</span>
			<span class="lib-row-tail">{t('library.resumeLastSession')}</span>
		</button>
	);
}

function RecentRow(props: { entry: StoredDocument }) {
	const { entry } = props;
	const [renaming, setRenaming] = useState(false);
	const [draft, setDraft] = useState(entry.name);

	useEffect(() => setDraft(entry.name), [entry.name]);

	const submit = (): void => {
		setRenaming(false);
		if (draft.trim() && draft !== entry.name) renameStored(entry.id, draft.trim());
	};

	return (
		<li class={`lib-recent${entry.missing ? ' is-missing' : ''}`}>
			<button
				type="button"
				class={`lib-row${entry.missing ? ' disabled' : ''}`}
				title={entry.date}
				aria-disabled={entry.missing || undefined}
				onClick={() => {
					if (entry.missing) return;
					if (!openStored(entry.id)) toast(t('library.localDataHasBeen'), 'error');
				}}
			>
				<Icon name="FileText" class="lib-row-icon" />
				{renaming ? (
					<TextField
						class="lib-rename-field"
						value={draft}
						autoFocus
						ariaLabel={t('library.rename')}
						onChange={setDraft}
						onBlur={submit}
						onKeyDown={(event) => {
							if (event.key === 'Enter') submit();
							if (event.key === 'Escape') setRenaming(false);
						}}
					/>
				) : (
					<span class="lib-row-label">{entry.name}</span>
				)}
				<span class="lib-row-tail">
					{entry.missing ? t('library.cleanedUp') : formatSize(entry.size)}
				</span>
			</button>
			<div class="lib-recent-actions">
				<IconButton
					size="sm"
					variant="ghost"
					title={t('library.rename')}
					icon={<Icon name="Pen" />}
					onClick={() => setRenaming(true)}
				/>
				<IconButton
					size="sm"
					variant="ghost"
					title={t('common.delete')}
					icon={<Icon name="Trash" />}
					onClick={() => deleteStored(entry.id)}
				/>
			</div>
		</li>
	);
}

function SongMeta(props: { document: ReturnType<typeof song.peek> }) {
	const doc = props.document;
	return (
		<>
			<h3 class="lib-group lib-inspector-title">{t('library.song')}</h3>
			<div class="lib-props">
				<MetaInput label={t('library.title')} field="name" value={doc.name} />
				<MetaInput label={t('library.author')} field="author" value={doc.author} />
				<MetaInput label={t('library.originalAuthor')} field="originalAuthor" value={doc.originalAuthor} />
				<MetaInput label={t('library.description')} field="description" value={doc.description} multiline />

				<NumberRow
					label={t('dialog.tempo')}
					value={doc.tempo}
					step={0.01}
					min={0.01}
					max={512}
					unit={t('unit.ticksPerSecond')}
					onCommit={(tempo) => commit({ kind: 'set-metadata', patch: { tempo } })}
				/>
				<NumberRow
					label={t('library.timeSignature')}
					value={doc.timeSignature}
					step={1}
					min={1}
					max={64}
					unit={t('unit.perBar')}
					onCommit={(timeSignature) => commit({ kind: 'set-metadata', patch: { timeSignature } })}
				/>

				<div class="lib-field-row">
					<span class="lib-field-label">{t('library.loop')}</span>
					<Checkbox
						checked={doc.loop.enabled}
						label={t('library.loopHint')}
						onChange={(enabled) =>
							commit({ kind: 'set-metadata', patch: { loop: { ...doc.loop, enabled } } })
						}
					/>
				</div>

				<div class="lib-stats">
					<span>
						<b>{flatNotes(doc).length}</b> {t('unit.note')}
					</span>
					<span>
						<b>{doc.tracks.length}</b> {t('library.tracks')}
					</span>
					<span>
						<b>{Math.round(doc.length / Math.max(1, doc.tempo))}</b> {t('unit.seconds')}
					</span>
				</div>

				<Instruments song={doc} />
			</div>
		</>
	);
}

function Instruments(props: { song: ReturnType<typeof song.peek> }) {
	const counts = new Map<number, number>();
	for (const note of flatNotes(props.song)) {
		counts.set(note.instrument, (counts.get(note.instrument) ?? 0) + 1);
	}
	const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
	if (rows.length === 0) return null;

	const custom = new Map(props.song.instruments.map((item) => [item.id, item.name]));
	return (
		<div class="lib-instruments">
			<GroupTitle label={t('library.instruments')} />
			{rows.map(([id, count]) => (
				<div class="lib-ins" key={id}>
					<span class="lib-ins-dot" style={`background:${instrumentColor(id)}`} />
					<span class="lib-ins-name">
						{custom.get(id) || vanillaInstrumentLabel(id) || `#${id}`}
					</span>
					<span class="lib-ins-count">{count}</span>
				</div>
			))}
		</div>
	);
}

function MetaInput(props: { label: string; field: MetaField; value: string; multiline?: boolean }) {
	const [draft, setDraft] = useState(props.value);

	useEffect(() => setDraft(props.value), [props.value]);

	const submit = (): void => {
		if (draft === props.value) return;
		commit({ kind: 'set-metadata', patch: { [props.field]: draft } });
	};

	return (
		<div class={`lib-field-row${props.multiline ? ' is-multiline' : ''}`}>
			<span class="lib-field-label">{props.label}</span>
			{props.multiline ? (
				<textarea
					class="lib-textarea"
					value={draft}
					rows={3}
					placeholder={t('library.optional')}
					onInput={(event) => setDraft(event.currentTarget.value)}
					onBlur={submit}
				/>
			) : (
				<TextField
					class="lib-input"
					value={draft}
					placeholder={t('library.notSet')}
					ariaLabel={props.label}
					onChange={setDraft}
					onBlur={submit}
					onKeyDown={(event) => {
						if (event.key === 'Enter') submit();
					}}
				/>
			)}
		</div>
	);
}

function NumberRow(props: {
	label: string;
	value: number;
	unit: string;
	step: number;
	min: number;
	max: number;
	onCommit: (value: number) => void;
}) {
	return (
		<div class="lib-field-row">
			<span class="lib-field-label">{props.label}</span>
			<NumberField
				class="lib-number"
				value={props.value}
				step={props.step}
				min={props.min}
				max={props.max}
				suffix={props.unit}
				ariaLabel={props.label}
				onChange={props.onCommit}
			/>
		</div>
	);
}

function formatSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '';
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
