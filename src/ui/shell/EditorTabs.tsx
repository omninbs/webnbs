/**
 * The document tab strip above the toolbar: one tab per open document.
 *
 * It is hidden while a single document is open, exactly as it was in the previous editor: the strip
 * costs height the roll wants back, so it appears with the second document. A tab carries the
 * document's name, its unsaved dot and a close button; the plus opens another document, and the
 * chevron lists every tab for the narrow layout, where the stylesheet hides the strip itself.
 *
 * The strip reads the documents store and presses nothing else: opening, switching and closing are
 * that store's calls, and a tab's live title and dot come from the same projection the editor uses.
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import {
	activeId,
	documents,
	isDirty,
	tabClose,
	tabNew,
	tabSelect,
	titleOf,
} from '@/app/store/documents';

export function EditorTabs() {
	const [menuOpen, setMenuOpen] = useState(false);
	const tabs = documents.value;
	const active = activeId.value;
	const visible = tabs.length > 1;

	return (
		<div
			class="editor-tabs"
			id="editor-tabs"
			style={visible ? undefined : 'display:none'}
			data-count-label={`${t('标签页')} (${tabs.length})`}
		>
			<div class="editor-tabs-list" id="editor-tabs-list">
				{tabs.map((tab) => (
					<div
						key={tab.id}
						class={`editor-tab${tab.id === active ? ' active' : ''}${isDirty(tab) ? ' is-dirty' : ''}`}
						data-tab-id={tab.id}
						title={titleOf(tab)}
						onClick={() => tabSelect(tab.id)}
					>
						<span class="editor-tab-dirty" />
						<span class="editor-tab-title">{titleOf(tab)}</span>
						<button
							class="editor-tab-close"
							type="button"
							title={t('关闭')}
							aria-label={t('关闭')}
							onClick={(event) => {
								event.stopPropagation();
								tabClose(tab.id);
							}}
						>
							<i class="fa-solid fa-xmark" />
						</button>
					</div>
				))}
			</div>
			<button
				class="editor-tab-add"
				id="editor-tab-add"
				type="button"
				title={t('新建标签页')}
				aria-label={t('新建标签页')}
				onClick={() => tabNew()}
			>
				<i class="fa-solid fa-plus" />
			</button>
			<button
				class="editor-tab-all"
				id="editor-tab-menu"
				type="button"
				title={t('全部标签页')}
				aria-label={t('全部标签页')}
				onClick={() => setMenuOpen((open) => !open)}
			>
				<i class="fa-solid fa-chevron-down" />
			</button>
			{menuOpen ? <TabsMenu onClose={() => setMenuOpen(false)} /> : null}
		</div>
	);
}

/** The menu the narrow layout opens in place of the strip: every tab, then a new one. */
function TabsMenu(props: { onClose: () => void }) {
	const host = useRef<HTMLDivElement>(null);
	const anchor = document.getElementById('editor-tab-menu')?.getBoundingClientRect();

	useEffect(() => {
		const away = (event: PointerEvent): void => {
			const target = event.target as Node | null;
			if (host.current?.contains(target)) return;
			if (target instanceof Element && target.closest('#editor-tab-menu')) return;
			props.onClose();
		};
		window.addEventListener('pointerdown', away, true);
		return () => window.removeEventListener('pointerdown', away, true);
	}, []);

	const style = anchor ? `left:${anchor.left}px;top:${anchor.bottom + 4}px` : 'left:8px;top:34px';

	return (
		<div class="file-menu" id="tabs-menu" ref={host} style={style}>
			{documents.value.map((tab) => (
				<div
					key={tab.id}
					class="file-menu-item"
					style={tab.id === activeId.value ? 'background:rgba(111,169,230,0.14)' : undefined}
					onClick={() => {
						props.onClose();
						tabSelect(tab.id);
					}}
				>
					<i class="fa-solid fa-file-lines" />
					<span>
						{isDirty(tab) ? <DirtyDot /> : null}
						{titleOf(tab)}
					</span>
				</div>
			))}
			<div class="file-menu-divider" />
			<div
				class="file-menu-item"
				onClick={() => {
					props.onClose();
					tabNew();
				}}
			>
				<i class="fa-solid fa-plus" />
				<span>{t('新建标签页')}</span>
			</div>
		</div>
	);
}

/** The unsaved mark a menu row shows, in the same amber the strip's dot uses. */
function DirtyDot() {
	return (
		<span
			style="display:inline-block;width:6px;height:6px;border-radius:50%;background:#ffaf23;margin-right:6px"
		/>
	);
}

