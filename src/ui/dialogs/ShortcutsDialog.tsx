/**
 * Keyboard shortcut reference, grouped by the area of the command each key reaches.
 *
 * Rows come from the command registry, so a command appears as soon as it exists, while its combo
 * is looked up in the keymap's command table and left blank when no key reaches it. Groups with
 * no commands are omitted rather than shown empty.
 *
 * The surface mounts the shared `Dialog`, `Section` and `FieldRow` primitives. It only reads the
 * registry and the keymap; it never binds, unbinds or remaps a key.
 */

import { allCommands } from '@/app/commands';
import { t } from '@/app/i18n';
import type { TextKey } from '@/app/i18n';
import { COMMAND_BINDINGS, formatBinding } from '@/app/keymap';
import { Button, Dialog, FieldRow, Section } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

interface ShortcutGroup {
	label: string;
	rows: ShortcutRow[];
}

interface ShortcutRow {
	id: string;
	label: string;
	combo: string;
}

const AREAS: { prefix: string; label: TextKey }[] = [
	{ prefix: 'file.', label: 'shortcuts.area.file' },
	{ prefix: 'edit.', label: 'shortcuts.area.edit' },
	{ prefix: 'view.', label: 'shortcuts.area.view' },
	{ prefix: 'transport.', label: 'shortcuts.area.transport' },
	{ prefix: 'note.', label: 'shortcuts.area.notes' },
];

export function ShortcutsDialog({ onClose }: DialogViewProps) {
	return (
		<Dialog
			title={t('dialog.shortcuts.title')}
			icon="Keyboard"
			width={560}
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<Button variant="primary" onClick={onClose}>
					{t('common.close')}
				</Button>
			}
		>
			<div class="dlg-form">
				{shortcutGroups().map((group) => (
					<Section class="shortcut-group" key={group.label} title={group.label}>
						{group.rows.map((row) => (
							<FieldRow
								key={row.id}
								label={row.label}
								controlClass="p-row-control--narrow"
							>
								{row.combo ? <kbd class="settings-kbd">{row.combo}</kbd> : null}
							</FieldRow>
						))}
					</Section>
				))}
			</div>
		</Dialog>
	);
}

function shortcutGroups(): ShortcutGroup[] {
	return AREAS.map((area) => ({
		label: t(area.label),
		rows: allCommands()
			.filter((command) => command.id.startsWith(area.prefix))
			.map((command) => ({
				id: command.id,
				label: t(command.labelKey),
				combo: (COMMAND_BINDINGS[command.id] ?? []).map(formatBinding).join(' / '),
			})),
	})).filter((group) => group.rows.length > 0);
}
