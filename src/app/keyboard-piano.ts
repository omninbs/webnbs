/**
 * The computer keyboard as a piano: two letter windows, the numpad and the dispatch into a pass.
 *
 * The layouts are data copied from the legacy editor: the Z row plays keys 36–47, the Q row 48–67,
 * and the numpad its own white-key stretch 60–86. A press auditions the current instrument once and
 * marks the code held; a release clears the mark. While a performance pass records, every press
 * also feeds the session, which places the note at the playhead on an armed layer.
 *
 * The listener runs only while the performance tool is selected or a pass records, and ignores
 * editable fields, modifiers, open dialogs and keys another handler already consumed, so it cannot
 * steal the editor's single-key shortcuts in any other mode.
 */

import { signal } from '@preact/signals';
import { GAIN_UNITY } from '@/core/music/gain';
import { PAN_FRONT } from '@/core/music/pan';
import { audition } from './playback';
import { capturePress, captureRelease, performancePhase } from './performance';
import { currentInstrument } from './store/selection';
import { tool } from './store/tool';
import { dialogs } from './store/ui';

/** One contiguous key range one hand covers. */
export interface PianoWindow {
	/** First NBS key in the window. */
	from: number;
	/** Last NBS key in the window. */
	to: number;
}

/** Left hand: the Z row is one chromatic octave from key 36. */
export const Z_ROW_WINDOW: PianoWindow = { from: 36, to: 47 };
/** Right hand: the Q row carries the next twenty keys. */
export const Q_ROW_WINDOW: PianoWindow = { from: 48, to: 67 };
/** Numpad: white keys only, stretched across the upper half of the range. */
export const NUMPAD_WINDOW: PianoWindow = { from: 60, to: 86 };

/** Physical code to NBS key, the mapping table the previous editor shipped. */
export const KEYBOARD_PIANO_MAP: Readonly<Record<string, number>> = {
	KeyZ: 36,
	KeyS: 37,
	KeyX: 38,
	KeyD: 39,
	KeyC: 40,
	KeyV: 41,
	KeyG: 42,
	KeyB: 43,
	KeyH: 44,
	KeyN: 45,
	KeyJ: 46,
	KeyM: 47,
	KeyQ: 48,
	Digit2: 49,
	KeyW: 50,
	Digit3: 51,
	KeyE: 52,
	KeyR: 53,
	Digit5: 54,
	KeyT: 55,
	Digit6: 56,
	KeyY: 57,
	Digit7: 58,
	KeyU: 59,
	KeyI: 60,
	Digit9: 61,
	KeyO: 62,
	Digit0: 63,
	KeyP: 64,
	BracketLeft: 65,
	Equal: 66,
	BracketRight: 67,
	Numpad1: 60,
	Numpad2: 62,
	Numpad3: 64,
	Numpad4: 65,
	Numpad5: 67,
	Numpad6: 69,
	Numpad7: 71,
	Numpad8: 72,
	Numpad9: 74,
	Numpad0: 76,
	NumpadDecimal: 77,
	NumpadDivide: 79,
	NumpadMultiply: 81,
	NumpadSubtract: 83,
	NumpadAdd: 84,
	NumpadEnter: 86,
};

/** Key caps for codes whose label is not the letter or digit they carry. */
const CODE_LABELS: Readonly<Record<string, string>> = {
	Equal: '=',
	BracketLeft: '[',
	BracketRight: ']',
	NumpadDecimal: 'Num.',
	NumpadDivide: 'Num/',
	NumpadMultiply: 'Num*',
	NumpadSubtract: 'Num-',
	NumpadAdd: 'Num+',
	NumpadEnter: 'NumEnter',
};

/** Physical codes currently held, with the key each plays. */
export const heldPianoKeys = signal<ReadonlyMap<string, number>>(new Map());

/** NBS key a physical code plays, or `undefined` when the code is outside the piano layout. */
export function pianoKeyForCode(code: string): number | undefined {
	return KEYBOARD_PIANO_MAP[code];
}

/** Physical codes that play one NBS key, the letter window first and the numpad after it. */
export function codesForPianoKey(key: number): readonly string[] {
	const codes: string[] = [];
	for (const [code, mapped] of Object.entries(KEYBOARD_PIANO_MAP)) {
		if (mapped === key) codes.push(code);
	}
	return codes;
}

/** Label a code is drawn with on a key cap. */
export function pianoCodeLabel(code: string): string {
	return CODE_LABELS[code] ?? code.replace('Key', '').replace('Digit', '');
}

/** The hand window a code belongs to, so a keyboard surface can colour the two rows alike. */
export function pianoWindowForCode(code: string): PianoWindow | null {
	const key = KEYBOARD_PIANO_MAP[code];
	if (key === undefined) return null;
	if (code.startsWith('Numpad')) return NUMPAD_WINDOW;
	if (key >= Z_ROW_WINDOW.from && key <= Z_ROW_WINDOW.to) return Z_ROW_WINDOW;
	if (key >= Q_ROW_WINDOW.from && key <= Q_ROW_WINDOW.to) return Q_ROW_WINDOW;
	return null;
}

let installed = false;

/** Installs the piano listener once and returns the disposer that removes it. */
export function installKeyboardPiano(): () => void {
	if (installed) return disposeKeyboardPiano;
	installed = true;
	window.addEventListener('keydown', onKeyDown, true);
	window.addEventListener('keyup', onKeyUp, true);
	window.addEventListener('blur', releaseAll);
	return disposeKeyboardPiano;
}

function disposeKeyboardPiano(): void {
	if (!installed) return;
	installed = false;
	window.removeEventListener('keydown', onKeyDown, true);
	window.removeEventListener('keyup', onKeyUp, true);
	window.removeEventListener('blur', releaseAll);
	releaseAll();
}

function onKeyDown(event: KeyboardEvent): void {
	if (event.defaultPrevented || event.repeat) return;
	if (event.ctrlKey || event.metaKey || event.altKey) return;
	if (isEditable(event.target) || dialogs.value.length > 0) return;
	if (performancePhase.value !== 'recording' && tool.value !== 'performance') return;
	const key = pianoKeyForCode(event.code);
	if (key === undefined || heldPianoKeys.value.has(event.code)) return;
	event.preventDefault();
	press(event.code, key);
}

function onKeyUp(event: KeyboardEvent): void {
	const key = heldPianoKeys.value.get(event.code);
	if (key === undefined) return;
	release(event.code, key);
}

/** Sounds one key and, during a pass, hands the same press to the session. */
function press(code: string, key: number): void {
	heldPianoKeys.value = new Map(heldPianoKeys.value).set(code, key);
	audition({
		instrument: currentInstrument.value,
		key,
		gain: GAIN_UNITY,
		pan: PAN_FRONT,
		detune: 0,
	});
	capturePress(key);
}

function release(code: string, key: number): void {
	const next = new Map(heldPianoKeys.value);
	next.delete(code);
	heldPianoKeys.value = next;
	captureRelease(key);
}

/** Drops every held key, so a window that loses focus cannot leave a note stuck down. */
function releaseAll(): void {
	for (const key of heldPianoKeys.value.values()) captureRelease(key);
	heldPianoKeys.value = new Map();
}

function isEditable(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	return (
		target.isContentEditable ||
		target instanceof HTMLInputElement ||
		target instanceof HTMLTextAreaElement ||
		target instanceof HTMLSelectElement
	);
}
