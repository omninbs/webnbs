/**
 * Keyboard shortcut reference, grouped by the area of the command each key reaches.
 *
 * Rows come from the command registry, so a command appears as soon as it exists, while its combo
 * is looked up in the keymap and left blank when no key reaches it. Groups with no commands are
 * omitted rather than shown empty.
 *
 * The surface is the legacy settings card: one group title per area and one `.settings-row` per
 * command, with the combo in the control column. It only reads the registry and the keymap; it
 * never binds, unbinds or remaps a key.
 */

import { allCommands } from '@/app/commands';
import { t } from '@/app/i18n';
import { bindingList } from '@/app/keymap';
import { Button, Dialog } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';

interface ShortcutArea {
	prefix: string;
	label: string;
}

interface ShortcutGroup {
	label: string;
	rows: ShortcutRow[];
}

interface ShortcutRow {
	id: string;
	label: string;
	combo: string;
}

const AREAS: ShortcutArea[] = [
	{ prefix: 'file.', label: '文件' },
	{ prefix: 'edit.', label: '编辑' },
	{ prefix: 'view.', label: '视图' },
	{ prefix: 'transport.', label: '走带' },
	{ prefix: 'note.', label: '音符' },
];

const isApple = navigator.platform.toLowerCase().includes('mac');

const KEY_LABELS: Record<string, string> = {
	mod: isApple ? '⌘' : 'Ctrl',
	shift: isApple ? '⇧' : 'Shift',
	alt: isApple ? '⌥' : 'Alt',
	ctrl: 'Ctrl',
	space: 'Space',
	escape: 'Esc',
	delete: isApple ? '⌫' : 'Delete',
	backspace: isApple ? '⌫' : 'Backspace',
};

/**
 * Readable labels for the commands registered under a dotted key.
 *
 * Menus carry their own label text, so the registry's `menu.*` keys are only ever read here; this
 * table is the shortcut surface's copy of the same wording, and a command with a Chinese source
 * label falls through to the dictionary untouched.
 */
const COMMAND_LABELS: Record<string, string> = {
	'file.new': '新建文件',
	'file.open': '打开文件',
	'file.save': '保存',
	'file.importMidi': '导入 MIDI',
	'file.exportMidi': '导出 MIDI',
	'file.exportWav': '导出为音频',
	'edit.undo': '撤销',
	'edit.redo': '重做',
	'edit.cut': '剪切',
	'edit.copy': '复制',
	'edit.paste': '粘贴',
	'edit.delete': '删除',
	'edit.selectAll': '全选',
	'edit.deleteDuplicates': '删除重复音符',
	'edit.nudgeLeft': '向左微移',
	'edit.nudgeRight': '向右微移',
	'edit.transposeUp': '升高半音',
	'edit.transposeDown': '降低半音',
	'edit.velocityUp': '提高音量',
	'edit.velocityDown': '降低音量',
	'edit.quantise': '量化',
	'note.add': '添加音符',
	'view.zoomIn': '放大',
	'view.zoomOut': '缩小',
	'view.fit': '适应窗口',
	'view.pianoWindow': '钢琴窗',
	'view.closePianoWindow': '关闭钢琴窗',
	'transport.toggle': '播放/暂停',
	'transport.stop': '停止',
	'transport.toggleLoop': '循环播放',
	'transport.seekStart': '回到开头',
	'transport.seekEnd': '跳到结尾',
};

/** The row label: the table above, a Chinese source label, or the command id's last segment. */
function commandLabel(id: string, labelKey: string): string {
	const known = COMMAND_LABELS[id];
	if (known) return t(known);
	if (!labelKey.includes('.')) return t(labelKey);
	return labelKey.slice(labelKey.lastIndexOf('.') + 1);
}

export function ShortcutsDialog({ onClose }: DialogViewProps) {
	return (
		<Dialog
			title={t('快捷键')}
			icon="fa-keyboard"
			width={560}
			onClose={onClose}
			closeLabel={t('关闭')}
			footer={
				<Button variant="primary" onClick={onClose}>
					{t('关闭')}
				</Button>
			}
		>
			{shortcutGroups().map((group) => (
				<section class="settings-group" key={group.label}>
					<div class="settings-group-title">{group.label}</div>
					{group.rows.map((row) => (
						<div class="settings-row settings-inline-row" key={row.id}>
							<span class="settings-label">{row.label}</span>
							<span class="settings-control">
								{row.combo ? <kbd class="settings-kbd">{row.combo}</kbd> : null}
							</span>
						</div>
					))}
				</section>
			))}
		</Dialog>
	);
}

function shortcutGroups(): ShortcutGroup[] {
	const combos = combosByCommand();
	return AREAS.map((area) => ({
		label: t(area.label),
		rows: allCommands()
			.filter((command) => command.id.startsWith(area.prefix))
			.map((command) => ({
				id: command.id,
				label: commandLabel(command.id, command.labelKey),
				combo: (combos.get(command.id) ?? []).map(formatCombo).join(' / '),
			})),
	})).filter((group) => group.rows.length > 0);
}

function combosByCommand(): Map<string, string[]> {
	const combos = new Map<string, string[]>();
	for (const binding of bindingList()) {
		combos.set(binding.command, [...(combos.get(binding.command) ?? []), binding.combo]);
	}
	return combos;
}

function formatCombo(combo: string): string {
	return combo
		.split('+')
		.map((part) => KEY_LABELS[part] ?? part.toUpperCase())
		.join('+');
}
