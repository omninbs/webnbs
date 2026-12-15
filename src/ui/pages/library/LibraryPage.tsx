/**
 * The library page: the files a session can open, and the metadata of the song it holds.
 *
 * Two lists on one sheet, split by a hairline: the left column is every door into a document — new,
 * open, save, import, export, the last session and the files stored on the device — and the right
 * column edits the song's own fields and reports what the document weighs. The sheet is centred in
 * the page and draws no frames, so the dividers and the text carry the structure.
 *
 * Every press is a command id and every value is a store projection. The only local state is the
 * editing draft of a field, so a commit lands on blur or Enter rather than per keystroke, and one
 * rename is one undo step.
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
import { Icon } from '@/ui/primitives';

/** One file action the page offers, in reading order. */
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

/** Rows the metadata column edits; every one is a `set-metadata` patch. */
type MetaField = 'name' | 'author' | 'originalAuthor' | 'description';

export function LibraryPage() {
	const document = song.value;
	const hasSong = hasDocument.value;
	const restorable = hasSong ? null : restorableProject();
	const recents = recentDocuments();

	return (
		<div class="page page-library" data-page="library">
			<div class="lb-sheet">
				<section class="lb-side lb-files">
					<h2 class="lb-group">{t('common.file')}</h2>
					<CommandRows actions={NEW_ACTIONS} />
					<CommandRows actions={PROJECT_ACTIONS} />
					{hasSong ? (
						<button type="button" class="lb-row" onClick={() => saveToDevice()}>
							<Icon name="Database" class="lb-row-icon" />
							<span class="lb-row-label">{t('library.saveToDeviceList')}</span>
						</button>
					) : null}

					{restorable ? <ResumeRow restorable={restorable} /> : null}

					<ActionGroup title="library.importGroup" actions={IMPORT_ACTIONS} />
					<ActionGroup title="library.exportGroup" actions={EXPORT_ACTIONS} />

					{recents.length > 0 ? (
						<>
							<h2 class="lb-group">{t('library.recentFiles')}</h2>
							<ul class="lb-recents">
								{recents.map((entry) => (
									<RecentRow key={entry.id} entry={entry} />
								))}
							</ul>
						</>
					) : null}
				</section>

				{hasSong ? (
					<>
						<div class="lb-divider" />
						<section class="lb-side lb-meta">
							<h2 class="lb-group">{t('library.song')}</h2>
							<SongMeta document={document} />
						</section>
					</>
				) : (
					<>
						<div class="lb-divider" />
						<section class="lb-side lb-brand">
							<AppInfo />
						</section>
					</>
				)}
			</div>
		</div>
	);
}

function saveToDevice(): void {
	if (saveDocumentToHistory()) toast(t('library.savedToThisDevice'), 'success');
	else toast(t('library.saveFailed'), 'error');
}

/**
 * What webnbs is, in the words the repository uses for it.
 *
 * The description lives in the repository settings and the app cannot read it at runtime, so the
 * dictionary carries it: the English entry is the repository's wording, and the other locales
 * translate it like any other string.
 */

/** The links the repository itself publishes: its homepage, its source and its issue tracker. */
const HOMEPAGE = 'https://omninbs.github.io/webnbs/';
const SOURCE = 'https://github.com/omninbs/webnbs';
const ISSUES = 'https://github.com/omninbs/webnbs/issues';

/** What the page shows instead of song metadata: the application itself. */
function AppInfo() {
	return (
		<div class="lb-brand-body">
			<h1 class="lb-brand-name">webnbs</h1>
			<p class="lb-brand-version">{__APP_VERSION__}</p>
			<p class="lb-brand-line">{t('library.appDescription')}</p>
			<div class="lb-brand-links">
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

/** One titled block; the whole block disappears when the state model offers none of its rows. */
function ActionGroup(props: { title: TextKey; actions: readonly Action[] }) {
	if (!props.actions.some((action) => isVisible(action.command))) return null;
	return (
		<>
			<h2 class="lb-group">{t(props.title)}</h2>
			<CommandRows actions={props.actions} />
		</>
	);
}

/** The rows themselves, filtered: a command the state model does not offer is not drawn. */
function CommandRows(props: { actions: readonly Action[] }) {
	const visible = props.actions.filter((action) => isVisible(action.command));
	return (
		<>
			{visible.map((action) => {
				const enabled = isEnabled(action.command);
				return (
					<button
						key={action.command}
						type="button"
						class={`lb-row${enabled ? '' : ' disabled'}`}
						aria-disabled={!enabled || undefined}
						onClick={() => runCommand(action.command)}
					>
						<Icon name={action.icon} class="lb-row-icon" />
						<span class="lb-row-label">{t(action.label)}</span>
					</button>
				);
			})}
		</>
	);
}

/** The last session: what resuming would restore, as one row in the list. */
function ResumeRow(props: { restorable: NonNullable<ReturnType<typeof restorableProject>> }) {
	const { restorable } = props;
	return (
		<button
			type="button"
			class="lb-row lb-row-resume"
			onClick={() => {
				if (!resumeLast()) toast(t('library.noProjectToRestore'), 'error');
			}}
		>
			<Icon name="History" class="lb-row-icon" />
			<span class="lb-row-label">
				{restorable.name}
				<span class="lb-row-note">
					{restorable.source === 'draft' ? t('library.unsavedDraft') : t('library.lastSavedFile')} ·{' '}
					{t('library.countNotes', { count: restorable.noteCount })}
				</span>
			</span>
			<span class="lb-row-tail">{t('library.resumeLastSession')}</span>
		</button>
	);
}

/** One stored file: open, rename in place, or delete with the press of its bin. */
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
		<li class={`lb-recent${entry.missing ? ' is-missing' : ''}`}>
			<button
				type="button"
				class={`lb-row${entry.missing ? ' disabled' : ''}`}
				title={entry.date}
				aria-disabled={entry.missing || undefined}
				onClick={() => {
					if (entry.missing) return;
					if (!openStored(entry.id)) toast(t('library.localDataHasBeen'), 'error');
				}}
			>
				<Icon name="FileText" class="lb-row-icon" />
				{renaming ? (
					<input
						class="lb-field lb-recent-input"
						value={draft}
						autoFocus
						onInput={(event) => setDraft(event.currentTarget.value)}
						onBlur={submit}
						onKeyDown={(event) => {
							if (event.key === 'Enter') submit();
							if (event.key === 'Escape') setRenaming(false);
						}}
						onClick={(event) => event.stopPropagation()}
					/>
				) : (
					<span class="lb-row-label">{entry.name}</span>
				)}
				<span class="lb-row-tail">
					{entry.missing ? t('library.cleanedUp') : formatSize(entry.size)}
				</span>
			</button>
			<button
				type="button"
				class="lb-icon-btn"
				title={t('library.rename')}
				aria-label={t('library.rename')}
				onClick={() => setRenaming(true)}
			>
				<Icon name="Pen" />
			</button>
			<button
				type="button"
				class="lb-icon-btn"
				title={t('common.delete')}
				aria-label={t('common.delete')}
				onClick={() => deleteStored(entry.id)}
			>
				<Icon name="Trash" />
			</button>
		</li>
	);
}

/** The song's own fields, one commit per field edit. */
function SongMeta(props: { document: ReturnType<typeof song.peek> }) {
	const doc = props.document;
	return (
		<>
			<div class="lb-file-line">
				<span class="lb-file-name">{fileName.value ?? t('library.untitled')}</span>
				{dirty.value ? <span class="lb-dirty">{t('library.unsaved')}</span> : null}
			</div>

			<MetaInput label={t('library.title')} field="name" value={doc.name} />
			<MetaInput label={t('library.author')} field="author" value={doc.author} />
			<MetaInput label={t('library.originalAuthor')} field="originalAuthor" value={doc.originalAuthor} />
			<MetaInput label={t('library.description')} field="description" value={doc.description} multiline />

			<NumberRow
				label={t('dialog.tempo')}
				value={doc.tempo}
				unit={t('unit.ticksPerSecond')}
				onCommit={(tempo) => {
					if (tempo > 0) commit({ kind: 'set-metadata', patch: { tempo } });
				}}
			/>
			<NumberRow
				label={t('library.timeSignature')}
				value={doc.timeSignature}
				unit={t('unit.perBar')}
				onCommit={(value) => {
					if (value > 0) commit({ kind: 'set-metadata', patch: { timeSignature: value } });
				}}
			/>

			<div class="lb-meta-row">
				<span class="lb-label">{t('library.loop')}</span>
				<label class="lb-check">
					<input
						type="checkbox"
						checked={doc.loop.enabled}
						onChange={(event) =>
							commit({
								kind: 'set-metadata',
								patch: { loop: { ...doc.loop, enabled: event.currentTarget.checked } },
							})
						}
					/>
					<span class="lb-hint">{t('library.loopHint')}</span>
				</label>
			</div>

			<div class="lb-stats">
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
		</>
	);
}

/** What the song actually uses: one row per instrument, heaviest first. */
function Instruments(props: { song: ReturnType<typeof song.peek> }) {
	const counts = new Map<number, number>();
	for (const note of flatNotes(props.song)) {
		counts.set(note.instrument, (counts.get(note.instrument) ?? 0) + 1);
	}
	const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
	if (rows.length === 0) return null;

	const custom = new Map(props.song.instruments.map((item) => [item.id, item.name]));
	return (
		<>
			<h2 class="lb-group">{t('library.instruments')}</h2>
			{rows.map(([id, count]) => (
				<div class="lb-ins" key={id}>
					<span class="lb-ins-dot" style={`background:${instrumentColor(id)}`} />
					<span class="lb-ins-name">
						{custom.get(id) || vanillaInstrumentLabel(id) || `#${id}`}
					</span>
					<span class="lb-ins-count">{count}</span>
				</div>
			))}
		</>
	);
}

/** A text field that commits its value on blur or Enter, never per keystroke. */
function MetaInput(props: { label: string; field: MetaField; value: string; multiline?: boolean }) {
	const [draft, setDraft] = useState(props.value);

	useEffect(() => setDraft(props.value), [props.value]);

	const submit = (): void => {
		if (draft === props.value) return;
		commit({ kind: 'set-metadata', patch: { [props.field]: draft } });
	};

	const field = {
		class: 'lb-field',
		value: draft,
		placeholder: props.multiline ? t('library.optional') : t('library.notSet'),
		onInput: (event: Event) => setDraft((event.currentTarget as HTMLInputElement).value),
		onBlur: submit,
		onKeyDown: (event: KeyboardEvent) => {
			if (event.key === 'Enter' && !props.multiline) submit();
		},
	};

	return (
		<div class={`lb-meta-row${props.multiline ? ' is-multiline' : ''}`}>
			<span class="lb-label">{props.label}</span>
			{props.multiline ? <textarea {...field} rows={3} /> : <input {...field} />}
		</div>
	);
}

/** A numeric field with the same commit rule as the text ones. */
function NumberRow(props: {
	label: string;
	value: number;
	unit: string;
	onCommit: (value: number) => void;
}) {
	const [draft, setDraft] = useState(String(props.value));

	useEffect(() => setDraft(String(props.value)), [props.value]);

	const submit = (): void => {
		const value = Number.parseFloat(draft);
		if (Number.isFinite(value)) props.onCommit(value);
		else setDraft(String(props.value));
	};

	return (
		<div class="lb-meta-row">
			<span class="lb-label">{props.label}</span>
			<span class="lb-num">
				<input
					class="lb-field lb-field-num"
					value={draft}
					onInput={(event) => setDraft(event.currentTarget.value)}
					onBlur={submit}
					onKeyDown={(event) => {
						if (event.key === 'Enter') submit();
					}}
				/>
				<span class="lb-hint">{props.unit}</span>
			</span>
		</div>
	);
}

function formatSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '';
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
