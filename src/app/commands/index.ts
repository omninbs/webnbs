/**
 * The one dispatcher for user intent.
 *
 * Menus, buttons, the keymap and the palette all call `runCommand`, so a feature is wired exactly
 * once and a shortcut can never drift from the menu entry that names it.
 *
 * Registration happens once at boot; an unknown id is a programming error and is reported, not
 * silently ignored.
 */

export interface Command {
	/** Dotted id, `area.action`. */
	id: string;
	/** Translation key for the label every surface shows. */
	labelKey: string;
	run(): void | Promise<void>;
	/** Optional predicate; a disabled command is shown greyed and refuses to run. */
	enabled?(): boolean;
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

export function runCommand(id: string): void {
	const command = registry.get(id);
	if (!command) {
		console.error(`rsnbs: unknown command "${id}"`);
		return;
	}
	if (command.enabled && !command.enabled()) return;
	void command.run();
}
