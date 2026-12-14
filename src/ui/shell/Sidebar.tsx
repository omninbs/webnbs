/**
 * The left rail: one button per page, settings at the bottom.
 *
 * The rail is the only navigation in the shell, so it names every page in one place and a page is
 * never reachable through a second control. A rail press is a `setPage` call and nothing else; the
 * active entry is the store's value, so a command that changes the page lights the same button.
 */

import { runCommand } from '@/app/commands';
import { PAGES, page } from '@/app/store/page';
import { t } from '@/app/i18n';
import { Icon } from '@/ui/primitives';
import './rail.css';

export function Sidebar() {
	const active = page.value;
	const top = PAGES.filter((entry) => !entry.footer);
	const bottom = PAGES.filter((entry) => entry.footer);

	const button = (entry: (typeof PAGES)[number]) => (
		<button
			key={entry.id}
			type="button"
			class={`rail-btn${entry.id === active ? ' active' : ''}`}
			data-page={entry.id}
			title={t(entry.label)}
			aria-label={t(entry.label)}
			aria-current={entry.id === active ? 'page' : undefined}
			onClick={() => runCommand(`view.page.${entry.id}`)}
		>
			<Icon name={entry.icon} />
		</button>
	);

	return (
		<nav class="rail" id="rail" aria-label={t('shell.pages')}>
			<div class="rail-group">{top.map(button)}</div>
			<div class="rail-spacer" />
			<div class="rail-group">{bottom.map(button)}</div>
		</nav>
	);
}
