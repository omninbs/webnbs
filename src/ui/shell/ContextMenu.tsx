/**
 * The canvas right-click menu, drawn with the shared Blender menu primitive.
 *
 * One overlay serves every canvas menu — notes, tracks, the timeline — because they differ only in
 * the rows they carry. Rows come from the menu store, so a gesture decides what the menu offers and
 * this component decides only how it looks and where it sits. The menu clamps itself inside the
 * viewport so a press near a window edge never opens a list beyond reach.
 *
 * A press anywhere outside closes it, as does Escape, so the menu never outlives its context.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { closeMenu, menu } from '@/app/store/menu';
import { showHint } from '@/app/store/hint';
import { t } from '@/app/i18n';
import { Icon, Menu, MenuItem, MenuSeparator } from '@/ui/primitives';

export function ContextMenu() {
	const state = menu.value;
	const host = useRef<HTMLDivElement>(null);
	const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

	useLayoutEffect(() => {
		if (!state || !host.current) return;
		const rect = host.current.getBoundingClientRect();
		const margin = 4;
		setPosition({
			left: Math.max(margin, Math.min(state.x, window.innerWidth - rect.width - margin)),
			top: Math.max(margin, Math.min(state.y, window.innerHeight - rect.height - margin)),
		});
	}, [state]);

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

	const left = position?.left ?? state.x;
	const top = position?.top ?? state.y;
	return (
		<Menu
			id="context-menu"
			class="context-menu"
			hostRef={host}
			style={`display:block;position:fixed;left:${left}px;top:${top}px;z-index:10000`}
		>
			{state.items.map((item, index) => {
				if (item.label === '') return <MenuSeparator key={`sep-${index}`} />;
				const label = t(item.label);
				return (
					<MenuItem
						class="ctx-item"
						key={`${item.label}-${index}`}
						icon={item.icon ? <Icon name={item.icon} /> : null}
						label={label}
						shortcut={item.shortcut}
						disabled={item.disabled}
						onSelect={() => {
							if (item.disabled) {
								showHint(
									{
										key: `menu.${item.label}`,
										icon: item.icon ?? 'Ban',
										label,
										value: t('hint.blocked'),
										tone: 'error',
									},
									'pointer',
								);
								return;
							}
							item.run?.();
							closeMenu();
						}}
					/>
				);
			})}
		</Menu>
	);
}
