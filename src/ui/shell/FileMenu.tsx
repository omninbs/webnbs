/**
 * The file popup behind the toolbar's file button.
 *
 * The previous editor put every document door behind this one button — open, import, new, save, the
 * whole-session save, batch export, the segment mode switch, two submenus, the lyric doors and the
 * audio export — and the rows below are that list in its order, icons and dividers. Rows are data so
 * the menu is a projection of the command registry rather than a second list of features that could
 * drift from it.
 *
 * The export and history rows open a right-hand flyout, which is the same `.file-menu` the previous
 * editor appended to the body: a fixed box placed from the parent row's rectangle, so it opens to the
 * right when there is room and to the left when there is not. The popup closes on a pick or a press
 * anywhere outside it and its flyout.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isEnabled, runCommand } from '@/app/commands';
import { selectHistoryFile } from '@/app/commands/history';
import { t } from '@/app/i18n';
import {
	recentDocuments,
	renameStored,
	type StoredDocument,
} from '@/app/store/documents';
import { setViewMode, viewMode } from '@/app/store/viewmode';

/** Which right-hand flyout a row opens; only one is shown at a time. */
type Submenu = 'export' | 'history';

interface Row {
	/** DOM id a surface script or the stylesheet may name. */
	id?: string;
	icon: string;
	label: string;
	/** Command the row runs; absent for a divider or a row that edits a view preference. */
	command?: string;
	/** Right-hand flyout this row opens instead of running a command. */
	submenu?: Submenu;
	/** Effect a row owns when no command describes it yet. */
	run?: () => void;
	divider?: boolean;
}

/** One row of the export flyout: the format it writes and the command that writes it. */
interface ExportRow {
	format: 'nbs' | 'mnb' | 'lyrics' | 'mgsong';
	icon: string;
	label: string;
	/** Tooltip the previous editor showed for the format's limits. */
	tip: string;
	command: string;
}

const EXPORTS: readonly ExportRow[] = [
	{
		format: 'nbs',
		icon: 'fa-file-code',
		label: '导出为 NBS',
		tip: '标准 NBS 歌曲文件, 不含歌词',
		command: 'export.nbs',
	},
	{
		format: 'mnb',
		icon: 'fa-box-archive',
		label: '导出为 MNB 工程',
		tip: '工程压缩包, 可携带歌词与自定义音色',
		command: 'export.mnb',
	},
	{
		format: 'lyrics',
		icon: 'fa-microphone-lines',
		label: '导出歌词元数据',
		tip: '仅导出歌词轨道与歌词块 (JSON)',
		command: 'export.lyrics',
	},
	{
		format: 'mgsong',
		icon: 'fa-compact-disc',
		label: '导出 MusicGroove 曲谱 (.mgsong)',
		tip: '单音轨曲谱 + 可选背景音乐, 供 MusicGroove 模组使用',
		command: 'export.mgsong',
	},
];

/** Gap between a row and its flyout, and the least distance a flyout keeps from a viewport edge. */
const FLYOUT_GAP = 6;
const VIEWPORT_MARGIN = 8;

/** The small press targets a history row carries beside its name. */
const ACTION_STYLE =
	'display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:0;background:transparent;color:var(--text-tertiary);cursor:pointer';

export function FileMenu(props: { onClose: () => void }) {
	const host = useRef<HTMLDivElement>(null);
	const flyout = useRef<HTMLDivElement>(null);
	const [submenu, setSubmenu] = useState<Submenu | null>(null);
	const [history, setHistory] = useState<readonly StoredDocument[]>([]);
	const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
	const anchor = document.getElementById('btn-file')?.getBoundingClientRect();
	const segmenting = viewMode.value === 'segment';
	const rows: readonly Row[] = [
		{ icon: 'fa-folder-open', label: '打开文件', command: 'file.open' },
		{ icon: 'fa-file-audio', label: '导入 MIDI', command: 'file.importMidi' },
		{ icon: 'fa-file-circle-plus', label: '新建文件', command: 'file.new' },
		{ icon: '', label: '', divider: true },
		{ icon: 'fa-floppy-disk', label: '保存当前文件', command: 'file.save' },
		{ icon: 'fa-floppy-disk', label: '保存全部文件', command: 'file.saveAll' },
		{ icon: 'fa-box-archive', label: '批量导出…', command: 'export.batch' },
		{
			icon: 'fa-film',
			label: segmenting ? '退出片段编辑' : '片段编辑',
			run: () => setViewMode(segmenting ? 'nbs' : 'segment'),
		},
		{ id: 'file-menu-export', icon: 'fa-file-export', label: '导出', submenu: 'export' },
		{ icon: 'fa-file-import', label: '导入歌词 (JSON)', command: 'lyrics.importJson' },
		{ icon: 'fa-music', label: '导出为音频', command: 'export.audio' },
		{ icon: '', label: '', divider: true },
		{ id: 'file-menu-history', icon: 'fa-clock-rotate-left', label: '历史文件', submenu: 'history' },
	];

	useEffect(() => {
		const away = (event: PointerEvent): void => {
			const target = event.target as Node | null;
			if (host.current?.contains(target) || flyout.current?.contains(target)) return;
			// The button toggles the popup itself, so its own press is not an outside press.
			if (target instanceof Element && target.closest('#btn-file')) return;
			props.onClose();
		};
		window.addEventListener('pointerdown', away, true);
		return () => window.removeEventListener('pointerdown', away, true);
	}, []);

	// The flyout is placed after its rows exist, so the measured size is the size it will draw at.
	useLayoutEffect(() => {
		const element = flyout.current;
		const row = submenu ? document.getElementById(parentRowId(submenu)) : null;
		if (!element || !row) return;
		placeFlyout(element, row.getBoundingClientRect());
	});

	const openSubmenu = (kind: Submenu): void => {
		setSubmenu(kind);
		if (kind === 'history') setHistory(recentDocuments());
	};

	const commitRename = (): void => {
		if (!renaming) return;
		const name = renaming.value.trim();
		if (name) renameStored(renaming.id, name);
		setRenaming(null);
		setHistory(recentDocuments());
	};

	const pick = (command: string): void => {
		props.onClose();
		runCommand(command);
	};

	const style = anchor ? `left:${anchor.left}px;top:${anchor.bottom + 4}px` : 'left:8px;top:48px';

	return (
		<>
			<div class="file-menu" id="file-menu" ref={host} style={`position:fixed;z-index:10000;${style}`}>
				{rows.map((row, index) => {
					if (row.divider) return <div class="file-menu-divider" key={`divider-${index}`} />;
					const kind = row.submenu;
					return (
						<div
							class={`file-menu-item${kind ? ' file-menu-has-sub' : ''}`}
							key={row.id ?? row.label}
							id={row.id}
							aria-disabled={row.command ? !isEnabled(row.command) : false}
							onMouseEnter={kind ? () => openSubmenu(kind) : undefined}
							onClick={(event) => {
								if (kind) {
									event.stopPropagation();
									openSubmenu(kind);
									return;
								}
								if (row.command) runCommand(row.command);
								if (row.run) row.run();
								props.onClose();
							}}
						>
							<i class={`fa-solid ${row.icon}`} />
							<span>{t(row.label)}</span>
							{kind ? <i class="fa-solid fa-chevron-right file-menu-arrow" /> : null}
						</div>
					);
				})}
			</div>

			{submenu === 'export' ? (
				<div
					class="file-menu"
					id="export-submenu"
					ref={flyout}
					style="position:fixed;z-index:10001;left:-10000px;top:-10000px;min-width:210px"
				>
					{EXPORTS.map((entry) => (
						<div
							class="file-menu-item"
							key={entry.format}
							data-export={entry.format}
							title={t(entry.tip)}
							onClick={() => pick(entry.command)}
						>
							<i class={`fa-solid ${entry.icon}`} />
							<span>{t(entry.label)}</span>
						</div>
					))}
				</div>
			) : null}

			{submenu === 'history' ? (
				<div
					class="file-menu"
					id="history-submenu"
					ref={flyout}
					style="position:fixed;z-index:10001;left:-10000px;top:-10000px;min-width:220px;max-height:360px;overflow-y:auto"
				>
					{history.map((entry) => (
						<div
							class="file-menu-item"
							key={entry.id}
							data-history-id={entry.id}
							onClick={() => {
								selectHistoryFile(entry.id);
								pick('history.load');
							}}
						>
							{renaming?.id === entry.id ? (
								<input
									class="file-menu-rename"
									value={renaming.value}
									ref={(element) => element?.focus()}
									style="flex:1;min-width:140px;padding:2px 6px;font:inherit;color:var(--text-primary);background:rgba(255,255,255,0.08);border:1px solid var(--accent);border-radius:4px;outline:none"
									onClick={(event) => event.stopPropagation()}
									onInput={(event) =>
										setRenaming({ id: entry.id, value: (event.target as HTMLInputElement).value })
									}
									onKeyDown={(event) => {
										if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
										if (event.key === 'Escape') setRenaming(null);
									}}
									onBlur={commitRename}
								/>
							) : (
								<>
									<span class="history-name">{entry.name}</span>
									<span style="font-size:10px;color:#838383;margin-left:auto">{entry.date}</span>
									<button
										class="history-action"
										type="button"
										title={t('重命名')}
										style={ACTION_STYLE}
										onClick={(event) => {
											event.stopPropagation();
											setRenaming({ id: entry.id, value: entry.name });
										}}
									>
										<i class="fa-solid fa-pen" />
									</button>
									<button
										class="history-action"
										type="button"
										title={t('删除')}
										style={ACTION_STYLE}
										onClick={(event) => {
											event.stopPropagation();
											selectHistoryFile(entry.id);
											pick('history.delete');
										}}
									>
										<i class="fa-solid fa-trash" />
									</button>
								</>
							)}
						</div>
					))}
					{history.length === 0 ? (
						<div class="file-menu-item" style="color:#838383">
							{t('暂无历史文件')}
						</div>
					) : null}
				</div>
			) : null}
		</>
	);
}

/** The DOM id the row of one flyout carries, so the flyout can measure it. */
function parentRowId(kind: Submenu): string {
	return kind === 'export' ? 'file-menu-export' : 'file-menu-history';
}

/** Places a fixed flyout beside its row: right when it fits, left otherwise, always on screen. */
function placeFlyout(element: HTMLElement, row: DOMRect): void {
	const width = element.offsetWidth;
	const height = element.offsetHeight;
	const viewportWidth = window.innerWidth;
	const viewportHeight = window.innerHeight;
	let left = row.right + FLYOUT_GAP;
	if (left + width > viewportWidth - VIEWPORT_MARGIN) {
		const alternative = row.left - width - FLYOUT_GAP;
		if (alternative >= VIEWPORT_MARGIN) left = alternative;
	}
	const clampedLeft = Math.max(VIEWPORT_MARGIN, Math.min(left, viewportWidth - width - VIEWPORT_MARGIN));
	const clampedTop = Math.max(VIEWPORT_MARGIN, Math.min(row.top, viewportHeight - height - VIEWPORT_MARGIN));
	element.style.left = `${Math.round(clampedLeft)}px`;
	element.style.top = `${Math.round(clampedTop)}px`;
}
