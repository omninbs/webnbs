/**
 * The phone surface: the top-bar menu button, the menu drawer with its sub-pages, the floating
 * action cluster and the tool switcher.
 *
 * It is the frame `20-mobile.js` built around a static DOM in the previous editor, rendered here
 * from the same ids and classes so the ported stylesheets draw it unchanged. Every press forwards
 * to what the desktop control does — a command id or a dialog — so the drawer can never drift from
 * the toolbar button it stands for.
 *
 * The component owns no state beyond the node the menu button is portaled into: what is open lives
 * in `store/mobile`, the active tool lives in `store/tool`.
 */

import './mobile.css';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact';
import { isEnabled, runCommand } from '@/app/commands';
import { openFindDialog } from '@/app/commands/find';
import { t } from '@/app/i18n';
import { assistOpen } from '@/app/store/assist';
import {
	closeDrawer,
	closeFabMenu,
	drawerOpen,
	drawerPage,
	fabMenuOpen,
	openDrawer,
	popDrawerPage,
	pushDrawerPage,
	setToolSwitcherOpen,
	toggleFabMenu,
	toggleToolSwitcher,
	toolSwitcherOpen,
	type DrawerPage,
} from '@/app/store/mobile';
import { clearSelection } from '@/app/store/selection';
import { TOOLS, tool, type Tool } from '@/app/store/tool';
import { closeDialog, dialogs, openDialog } from '@/app/store/ui';
import { FileMenu } from './FileMenu';
import { FunctionsMenu } from './FunctionsMenu';

/** The legacy condition for "phone held sideways", so the same media query and CSS apply. */
const LANDSCAPE_PHONE = '(orientation: landscape) and (max-height: 500px) and (pointer: coarse)';

/** How long the press that closes the tool switcher is swallowed, as in the legacy switcher. */
const SWALLOW_MS = 220;

export function MobileShell() {
	const landscape = useLandscapePhone();
	const [host, setHost] = useState<HTMLElement | null>(null);

	// The menu button lives in the top bar's progress cluster, or on the body when the landscape
	// layout hides the top bar entirely and floats the button in the corner instead.
	useEffect(() => {
		setHost(landscape ? document.body : document.getElementById('mobile-bar-progress'));
	}, [landscape]);

	return (
		<>
			{host && <MenuButton host={host} floating={landscape} />}
			<FabCluster />
			<ToolSwitcher />
			<MenuDrawer landscape={landscape} />
		</>
	);
}

/** The top-bar trigger; a portal because the progress cluster belongs to the toolbar. */
function MenuButton(props: { host: HTMLElement; floating: boolean }) {
	return createPortal(
		<button
			class={`mbp-drawer-btn${props.floating ? ' mbp-drawer-floating' : ''}${drawerOpen.value ? ' is-hidden' : ''}`}
			id="mobile-drawer-btn"
			type="button"
			title={t('菜单')}
			aria-label={t('菜单')}
			onClick={() => openDrawer()}
		>
			<i class="fa-solid fa-bars" />
		</button>,
		props.host,
	);
}

/** The bottom-right cluster: deselect, the primary button and the action menu it opens. */
function FabCluster() {
	const menuHost = useRef<HTMLDivElement>(null);
	const triggerHost = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const away = (event: MouseEvent): void => {
			const target = event.target as Node;
			if (menuHost.current?.contains(target) || triggerHost.current?.contains(target)) return;
			closeFabMenu();
		};
		document.addEventListener('click', away);
		return () => document.removeEventListener('click', away);
	}, []);

	return (
		<>
			<div
				class="mobile-fab-deselect"
				id="mobile-fab-deselect"
				style={DESELECT_FAB_STYLE}
				role="button"
				aria-label={t('取消选择')}
				onClick={() => clearSelection()}
			>
				<i class="fa-solid fa-xmark" />
			</div>
			<div
				ref={triggerHost}
				class="mobile-fab-single"
				id="mobile-fab-single"
				style={SINGLE_FAB_STYLE}
				role="button"
				aria-label={t('更多操作')}
				onClick={() => toggleFabMenu()}
			>
				<i class="fa-solid fa-plus" />
			</div>
			<div
				ref={menuHost}
				class={`fab-context-menu${fabMenuOpen.value ? ' visible' : ''}`}
				id="fab-context-menu"
				style={`display:${fabMenuOpen.value ? 'block' : 'none'};${FAB_MENU_STYLE}`}
			>
				{FAB_ROWS.map((row, index) =>
					row.divider ? (
						<div class="fab-context-menu-divider" key={`divider-${index}`} style={FAB_DIVIDER_STYLE} />
					) : (
						<div
							class="fab-context-menu-item"
							id={`fab-${row.action}`}
							key={row.action}
							data-action={row.action}
							style={FAB_ROW_STYLE}
							onClick={() => {
								closeFabMenu();
								if (row.command) runCommand(row.command);
								else row.run?.();
							}}
						>
							<i class={`fa-solid ${row.icon}`} />
							{t(row.label)}
						</div>
					),
				)}
			</div>
		</>
	);
}

/** The touch tool switcher: one round trigger showing the current tool, five tools to its left. */
function ToolSwitcher() {
	const host = useRef<HTMLDivElement>(null);

	// A press outside closes the bar and is swallowed, so closing it never places a note under the
	// thumb; the short window covers the other events the same physical tap fires.
	useEffect(() => {
		let swallowUntil = 0;
		const outside = (event: Event): void => {
			if (toolSwitcherOpen.value && !host.current?.contains(event.target as Node)) {
				setToolSwitcherOpen(false);
				swallowUntil = event.timeStamp + SWALLOW_MS;
			}
			if (event.timeStamp > swallowUntil) return;
			event.preventDefault();
			event.stopPropagation();
		};
		const capture = { capture: true, passive: false } as const;
		document.addEventListener('pointerdown', outside, true);
		document.addEventListener('touchstart', outside, capture);
		document.addEventListener('mousedown', outside, true);
		document.addEventListener('click', outside, true);
		return () => {
			document.removeEventListener('pointerdown', outside, true);
			document.removeEventListener('touchstart', outside, capture);
			document.removeEventListener('mousedown', outside, true);
			document.removeEventListener('click', outside, true);
		};
	}, []);

	return (
		<div
			ref={host}
			class={`mobile-tool-switcher${toolSwitcherOpen.value ? ' open' : ''}`}
			id="mobile-tool-switcher"
		>
			<div class="mobile-tool-bar" id="mobile-tool-bar">
				{TOOLS.map((entry) => (
					<button
						key={entry}
						class={`tool-btn mobile-tool-btn${tool.value === entry ? ' active' : ''}`}
						data-tool={entry}
						type="button"
						title={t(TOOL_LABELS[entry])}
						onClick={() => runCommand(`tool.${entry}`)}
					>
						<i class={`fa-solid ${TOOL_ICONS[entry]}`} />
					</button>
				))}
			</div>
			<button
				class="mobile-tool-trigger"
				id="mobile-tool-trigger"
				type="button"
				title={t('工具')}
				aria-label={t('工具')}
				onClick={() => toggleToolSwitcher()}
			>
				<i class={`fa-solid ${TOOL_ICONS[tool.value]}`} />
			</button>
		</div>
	);
}

/** The menu drawer: an entry list, or the menu an entry stands for on a sub-page of its own. */
function MenuDrawer(props: { landscape: boolean }) {
	const page = drawerPage.value;
	const groups = props.landscape
		? [DRAWER_FILE_ENTRIES, DRAWER_MAIN_ENTRIES, DRAWER_FIND_ENTRIES]
		: [DRAWER_MAIN_ENTRIES, DRAWER_FIND_ENTRIES];

	// Escape leaves the sub-page first and closes the drawer second, as the legacy ladder did.
	useEffect(() => {
		if (!drawerOpen.value) return;
		const escape = (event: KeyboardEvent): void => {
			if (event.key === 'Escape') backOutOfDrawer();
		};
		document.addEventListener('keydown', escape);
		return () => document.removeEventListener('keydown', escape);
	}, [drawerOpen.value]);

	return (
		<>
			<div
				class={`landscape-drawer${drawerOpen.value ? ' visible' : ''}${page ? ' is-subpage' : ''}`}
				id="landscape-drawer"
				role="dialog"
				aria-modal="true"
				aria-label={t('菜单')}
				aria-hidden={drawerOpen.value ? 'false' : 'true'}
			>
				<div class="landscape-drawer-header">
					<button
						class="landscape-drawer-back"
						id="landscape-drawer-back"
						type="button"
						title={t('返回')}
						aria-label={t('返回')}
						onClick={() => backOutOfDrawer()}
					>
						<i class="fa-solid fa-chevron-left" />
					</button>
					<span class="landscape-drawer-title" id="landscape-drawer-title">
						{drawerTitle(page)}
					</span>
					<button
						class="landscape-drawer-close"
						id="landscape-drawer-close"
						type="button"
						title={t('关闭')}
						aria-label={t('关闭')}
						onClick={() => closeDrawer()}
					>
						&times;
					</button>
				</div>
				<div class="landscape-drawer-body" id="landscape-drawer-body">
					<div class="drawer-main-list" id="drawer-main-list">
						{groups.map((group, index) => (
							<div class="drawer-group" key={`group-${index}`}>
								{group.map((entry) => (
									<button
										key={entry.label}
										class="drawer-item"
										type="button"
										disabled={entry.disabled?.() ?? false}
										onClick={() => activateDrawerEntry(entry)}
									>
										<i class={`fa-solid ${entry.icon} drawer-icon`} aria-hidden="true" />
										<span>{t(entry.label)}</span>
									</button>
								))}
							</div>
						))}
					</div>
				</div>
				<div
					class="drawer-subpage"
					id="drawer-subpage"
					data-drawer-embedded={page ? '1' : undefined}
					hidden={page === null}
				>
					{page === 'file' && <FileMenu onClose={() => closeDrawer()} />}
					{page === 'functions' && <FunctionsMenu onClose={() => closeDrawer()} />}
				</div>
			</div>
			<div
				class={`landscape-drawer-mask${drawerOpen.value ? ' visible' : ''}`}
				id="landscape-drawer-mask"
				onClick={() => closeDrawer()}
			/>
		</>
	);
}

/** One row of the drawer's entry list, named after the toolbar button it forwards to. */
interface DrawerEntry {
	icon: string;
	label: string;
	/** Sub-page the entry opens instead of an action of its own. */
	page?: DrawerPage;
	/** Command the corresponding toolbar button runs. */
	command?: string;
	/** Action for the entries that open a dialog rather than run a command. */
	run?: () => void;
	disabled?(): boolean;
}

/** One row of the floating action menu; a divider row carries no action. */
interface FabRow {
	action: string;
	icon: string;
	label: string;
	divider?: boolean;
	command?: string;
	run?: () => void;
}

/** Portrait shows the right-hand buttons; a phone held sideways also needs file, save and undo. */
const DRAWER_FILE_ENTRIES: readonly DrawerEntry[] = [
	{ icon: 'fa-file', label: '文件', page: 'file' },
	{ icon: 'fa-floppy-disk', label: '保存', command: 'file.save' },
	{ icon: 'fa-rotate-left', label: '撤销', command: 'edit.undo', disabled: () => !isEnabled('edit.undo') },
	{ icon: 'fa-rotate-right', label: '重做', command: 'edit.redo', disabled: () => !isEnabled('edit.redo') },
];

const DRAWER_MAIN_ENTRIES: readonly DrawerEntry[] = [
	{ icon: 'fa-gear', label: '设置', run: () => openDialog('preferences') },
	{ icon: 'fa-circle-info', label: '关于', run: () => openDialog('about') },
	{ icon: 'fa-wand-magic-sparkles', label: '创作辅助', run: () => runCommand(assistOpen.value ? 'assist.close' : 'assist.open') },
	{ icon: 'fa-wave-square', label: '自定义音色', run: () => openDialog('instruments') },
	{ icon: 'fa-table-cells-large', label: '功能', page: 'functions' },
];

/** The two panel entries the toolbar has no button for. */
const DRAWER_FIND_ENTRIES: readonly DrawerEntry[] = [
	{ icon: 'fa-magnifying-glass', label: '查找', run: () => toggleFind('find') },
	{ icon: 'fa-right-left', label: '替换', run: () => toggleFind('replace') },
];

// The legacy inline geometry of the cluster, verbatim: the ported rules and these values agree,
// and the rules that show the cluster on touch widths override the `display` declared here.
const SINGLE_FAB_STYLE =
	'display:none;position:fixed;bottom:80px;right:16px;z-index:9997;width:48px;height:48px;border-radius:50%;background:var(--accent);color:#ffffff;border:none;box-shadow:0 4px 16px rgba(0,0,0,0.3);cursor:pointer;font-size:18px;align-items:center;justify-content:center;';
const DESELECT_FAB_STYLE =
	'display:none;position:fixed;bottom:84px;right:72px;z-index:9997;width:40px;height:40px;border-radius:50%;background:rgba(36,36,36,0.92);border:1px solid rgba(255,255,255,0.12);color:#e6e6e6;cursor:pointer;font-size:15px;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,0.3);';
const FAB_MENU_STYLE =
	'position:fixed;z-index:9996;bottom:140px;right:16px;background:rgba(42,42,42,0.96);backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,0.12);border-radius:10px;padding:6px 0;min-width:150px;box-shadow:0 8px 32px rgba(0,0,0,0.5);color:#e6e6e6;font-size:13px;';
const FAB_ROW_STYLE = 'padding:8px 14px;cursor:pointer;display:flex;align-items:center;gap:8px;';
const FAB_DIVIDER_STYLE = 'height:1px;background:rgba(255,255,255,0.06);margin:4px 0;';

// 更改乐器 / 更改音量 opened a per-note picker and a volume popup in the legacy editor. This build
// has neither surface yet, so the rows run the nearest command it registers.
const FAB_ROWS: readonly FabRow[] = [
	{ action: 'select-all', icon: 'fa-object-group', label: '全选', command: 'edit.selectAll' },
	{ action: '', icon: '', label: '', divider: true },
	{ action: 'copy', icon: 'fa-copy', label: '复制', command: 'edit.copy' },
	{ action: 'cut', icon: 'fa-scissors', label: '剪切', command: 'edit.cut' },
	{ action: 'paste', icon: 'fa-paste', label: '粘贴', command: 'edit.paste' },
	{ action: 'delete', icon: 'fa-trash', label: '删除', command: 'edit.delete' },
	{ action: '', icon: '', label: '', divider: true },
	{ action: 'change-instrument', icon: 'fa-music', label: '更改乐器', command: 'app.instruments' },
	{ action: 'change-volume', icon: 'fa-volume-high', label: '更改音量', command: 'edit.velocityUp' },
];

const TOOL_ICONS: Record<Tool, string> = {
	default: 'fa-arrow-pointer',
	select: 'fa-vector-square',
	eraser: 'fa-eraser',
	brush: 'fa-paintbrush',
	performance: 'fa-music',
};

const TOOL_LABELS: Record<Tool, string> = {
	default: '默认工具',
	select: '选择工具',
	eraser: '橡皮擦',
	brush: '画笔',
	performance: '演奏模式',
};

/** Runs a drawer entry the way the legacy drawer clicked its toolbar button. */
function activateDrawerEntry(entry: DrawerEntry): void {
	if (entry.page) {
		pushDrawerPage(entry.page);
		return;
	}
	closeDrawer();
	if (entry.command) runCommand(entry.command);
	else entry.run?.();
}

/** The legacy drawer toggled the find panel; the dialog stack records whether one is open. */
function toggleFind(mode: 'find' | 'replace'): void {
	const open = dialogs.value.find((entry) => entry.kind === 'find');
	if (open) closeDialog(open.id);
	else openFindDialog(mode);
}

/** Leaves the sub-page first, closes the drawer when there is no sub-page left to leave. */
function backOutOfDrawer(): void {
	if (drawerPage.value) popDrawerPage();
	else closeDrawer();
}

/** The header title: the entry whose menu is showing, or the drawer's own name. */
function drawerTitle(page: DrawerPage | null): string {
	if (page === 'file') return t('文件');
	if (page === 'functions') return t('功能');
	return t('菜单');
}

/** Tracks the legacy "phone held sideways" condition, so the menu button can float in the corner. */
function useLandscapePhone(): boolean {
	const [landscape, setLandscape] = useState(landscapePhone);

	useEffect(() => {
		const query = window.matchMedia?.(LANDSCAPE_PHONE);
		if (!query?.addEventListener) return;
		const update = (): void => setLandscape(query.matches);
		query.addEventListener('change', update);
		return () => query.removeEventListener('change', update);
	}, []);

	return landscape;
}

function landscapePhone(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia(LANDSCAPE_PHONE).matches;
}
