/**
 * The one dispatcher for user intent.
 *
 * Menus, buttons, the keymap and the palette all call `runCommand`, so a feature is wired exactly
 * once and a shortcut can never drift from the menu entry that names it.
 *
 * Registration happens once at boot; an unknown id is a programming error and is reported, not
 * silently ignored.
 */

import type { TextKey } from '@/app/i18n';

export interface Command {
	/** Dotted id, `area.action`. */
	id: string;
	/** Translation id for the label every surface shows. */
	labelKey: TextKey;
	run(): void | Promise<void>;
	/** Optional predicate; a disabled command is shown greyed and refuses to run. */
	enabled?(): boolean;
	/** Optional predicate; a command that is not visible is not offered at all. */
	visible?(): boolean;
}

const registry = new Map<string, Command>();

export function defineCommands(commands: Command[]): void {
	for (const command of commands) registry.set(command.id, command);
}

export function getCommand(id: string): Command | undefined {
	return registry.get(id);
}

export function allCommands(): Command[] {
	return [...registry.values()];
}

export function isEnabled(id: string): boolean {
	const command = registry.get(id);
	if (!command) return false;
	return command.enabled ? command.enabled() : true;
}

/** Whether a surface may offer the command at all; an unknown id is not offered. */
export function isVisible(id: string): boolean {
	const command = registry.get(id);
	if (!command) return false;
	if (!command.visible) return true;
	return command.visible();
}

export function runCommand(id: string): void {
	const command = registry.get(id);
	if (!command) {
		console.error(`webnbs: unknown command "${id}"`);
		return;
	}
	if (command.enabled && !command.enabled()) return;
	void command.run();
}
