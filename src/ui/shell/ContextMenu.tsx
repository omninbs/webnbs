/**
 * The canvas right-click menu, drawn with the legacy `.context-menu` appearance.
 *
 * One overlay serves every canvas menu — notes, tracks, the timeline — because they differ only in
 * the rows they carry. Rows come from the menu store, so a gesture decides what the menu offers and
 * this component decides only how it looks and where it sits.
 *
 * A press anywhere outside closes it, as does Escape, so the menu never outlives its context.
 */

import { useEffect, useRef } from 'preact/hooks';
import { closeMenu, menu } from '@/app/store/menu';
import { showHint } from '@/app/store/hint';
import { t } from '@/app/i18n';
import { Icon } from '@/ui/primitives';

export function ContextMenu() {
	const state = menu.value;
	const host = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!state) return;
		const away = (event: PointerEvent): void => {
			if (!host.current?.contains(event.target as Node)) closeMenu();
		};
		const escape = (event: KeyboardEvent): void => {
			if (event.key === 'Escape') closeMenu();
		};
		window.addEventListener('pointerdown', away, true);
		window.addEventListener('keydown', escape, true);
		return () => {
			window.removeEventListener('pointerdown', away, true);
			window.removeEventListener('keydown', escape, true);
		};
	}, [state]);

	if (!state) return <div id="context-menu" class="context-menu" style="display:none" />;

	return (
		<div
			id="context-menu"
			class="context-menu"
			ref={host}
			style={`display:block;position:fixed;left:${state.x}px;top:${state.y}px;z-index:10000`}
		>
			{state.items.map((item, index) =>
				item.label === '' ? (
					<div class="ctx-separator" key={`sep-${index}`} />
				) : (
					<div
						class={`ctx-item${item.disabled ? ' is-disabled' : ''}`}
						key={`${item.label}-${index}`}
						onClick={() => {
							if (item.disabled) {
								if (item.label !== '') {
									showHint(
										{
											key: `menu.${item.label}`,
											icon: item.icon ?? 'Ban',
											label: t(item.label),
											value: t('hint.blocked'),
											tone: 'error',
										},
										'pointer',
									);
								}
								return;
							}
							item.run?.();
							closeMenu();
						}}
					>
						<span class="ctx-icon">{item.icon ? <Icon name={item.icon} /> : null}</span>
						<span class="ctx-label">{t(item.label)}</span>
						{item.shortcut && <span class="ctx-shortcut">{item.shortcut}</span>}
					</div>
				),
			)}
		</div>
	);
}
