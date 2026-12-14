/**
 * The one dispatcher for user intent.
 *
 * Menus, buttons, the keymap and the palette all call `runCommand`, so a feature is wired exactly
 * once and a shortcut can never drift from the menu entry that names it.
 *
 * Registration happens once at boot; an unknown id is a programming error and is reported, not
 * silently ignored.
 */

import { t } from '@/app/i18n';
import type { TextKey } from '@/app/i18n';
import type { IconName } from '@/app/icons';
import { focusHintAnchor, showHint, switchTone, type HintAnchor, type HintSource, type HintTone } from '@/app/store/hint';

/** The breadcrumb a command leaves behind once it has run. */
export interface CommandHint {
	/** The glyph on the left of the bubble. */
	icon: IconName;
	/** The reading on the right, resolved from the state the command just produced. */
	value?(): { text: string; tone: HintTone } | undefined;
}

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
	/** Why a refused command cannot run; defaults to a generic blocked word. */
	blockedKey?: TextKey;
	/** Optional feedback; a command without one still reports its label. */
	hint?: CommandHint;
	/** The spatial subject a keyboard invocation acts on; omitted readings join the keyboard trail. */
	subject?: 'focus';
}

const WARNING_REFUSALS = new Set<TextKey>([
	'hint.noSelection',
	'hint.clipboardEmpty',
	'hint.empty',
	'hint.noChange',
	'hint.nothingToUndo',
	'hint.nothingToRedo',
]);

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

/** The reading a switch reports: the word for its new state and the tone its polarity gives. */
export function switchHint(on: boolean, onTone: 'increase' | 'decrease' = 'increase'): { text: string; tone: HintTone } {
	return { text: t(on ? 'hint.on' : 'hint.off'), tone: switchTone(on, onTone) };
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

export function runCommand(id: string, source: HintSource = 'pointer'): void {
	const command = registry.get(id);
	if (!command) {
		console.error(`webnbs: unknown command "${id}"`);
		showHint(
			{
				key: `command.unknown.${id}`,
				icon: 'Ban',
				label: t('hint.unknown'),
				value: id,
				tone: 'error',
			},
			source,
		);
		return;
	}
	const focusSubject = source === 'keyboard' && command.subject === 'focus';
	let anchor: HintAnchor | undefined = focusSubject ? focusHintAnchor() ?? undefined : undefined;
	const refusal = refusalOf(command);
	if (refusal) {
		showHint(
			{
				key: `command.${id}`,
				icon: command.hint?.icon ?? 'Ban',
				label: t(command.labelKey),
				value: t(refusal),
				tone: refusalTone(refusal),
			},
			source,
			anchor,
		);
		return;
	}
	const outcome = command.run();
	const hint = command.hint;
	const present = (reading?: { text: string; tone: HintTone }): void => {
		// A focus-subject command invoked without a selection may have created one while it ran.
		if (!anchor && focusSubject) anchor = focusHintAnchor() ?? undefined;
		showHint(
			{
				key: `command.${id}`,
				icon: hint?.icon ?? 'Circle',
				label: t(command.labelKey),
				value: reading?.text,
				tone: reading?.tone ?? 'normal',
			},
			source,
			anchor,
		);
	};
	// A reading that inspects state waits for an async command to finish; an icon-only hint is immediate.
	if (hint?.value) void Promise.resolve(outcome).then(() => present(hint.value?.()));
	else present();
}

function refusalOf(command: Command): TextKey | null {
	if (command.visible && !command.visible()) return command.blockedKey ?? 'hint.blocked';
	if (command.enabled && !command.enabled()) return command.blockedKey ?? 'hint.blocked';
	return null;
}

function refusalTone(reason: TextKey): HintTone {
	return WARNING_REFUSALS.has(reason) ? 'warning' : 'error';
}
