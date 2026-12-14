/**
 * The operation feedback the shell draws above every surface.
 *
 * A reading is placed at the pointer, beside the object the operation acted on, or in a short
 * keyboard breadcrumb trail when a keyboard action has no subject. A keyboard producer names its
 * subject explicitly: a spot anchor is seeded with its event focus and, when it has a live query,
 * tracks that subject every frame while it lasts. A subject that disappears keeps its last known
 * rectangle, so a delete still reports where the notes were; ambient browser focus never chooses
 * the anchor.
 *
 * Timers are keyed by the hint and cleared before a replacement, so a stale expiry can never erase
 * a newer reading of the same gesture. The live spot query runs only while a tracked bubble is
 * visible, on the one frame loop this store owns.
 */

import { signal } from '@preact/signals';
import type { HintSpot } from '@/engine/roll/hints';
import type { IconName } from '../icons';

export type { HintSpot };

/** The six semantic colour modes a reading can use. */
export type HintTone = 'normal' | 'increase' | 'decrease' | 'info' | 'warning' | 'error';

/** Where an operation came from, chosen by its caller rather than guessed from the pointer. */
export type HintSource = 'pointer' | 'keyboard';

/** A viewport rectangle query for an operation's subject; null means it has no rectangle right now. */
export type HintSpotQuery = () => HintSpot | null;

/** Where a reading is drawn: beside the cursor, beside its tracked subject, or in the bottom trail. */
export type HintAnchor =
	| { kind: 'pointer' }
	| { kind: 'spot'; rect: HintSpot; follow?: HintSpotQuery }
	| { kind: 'trail' };

/** One bubble's content, before its anchor decides where it is drawn. */
export interface HintBody {
	/** Stable identity of the operation; a repeat replaces the same bubble. */
	key: string;
	icon: IconName;
	label: string;
	/** The reading on the right: a value, a delta or an on/off word. */
	value?: string;
	tone: HintTone;
}

/** A bubble plus the source and anchor that placed it. */
export interface HintEntry extends HintBody {
	source: HintSource;
	anchor: HintAnchor;
}

/** How long a pointer or focus reading stays after the last update of its gesture. */
const POINTER_MS = 1400;
/** How long one keyboard crumb stays in the trail. */
const KEYBOARD_MS = 2400;
/** The trail keeps the last actions only; older crumbs fall off the front. */
const KEYBOARD_LIMIT = 3;

/** Latest known pointer position; `null` until the first pointer event. */
export const pointerAt = signal<{ x: number; y: number } | null>(null);
/** The single anchored bubble: it follows the pointer or sits beside the focused control. */
export const bubbleHint = signal<HintEntry | null>(null);
/** The unanchored keyboard trail, oldest first. */
export const keyboardHints = signal<readonly HintEntry[]>([]);

let bubbleTimer: number | null = null;
const keyboardTimers = new Map<string, number>();
let epoch = 0;
let spotFrame: number | null = null;
let focusSource: HintSpotQuery | null = null;
let focusFollow: HintSpotQuery | null = null;

/** Publishes the active surface's focus subject query; the returned hook releases it. */
export function attachFocusSpot(source: HintSpotQuery): () => void {
	const follow: HintSpotQuery = () => (focusSource === source ? source() : null);
	focusSource = source;
	focusFollow = follow;
	return () => {
		if (focusSource !== source) return;
		focusSource = null;
		focusFollow = null;
	};
}

/** Anchors a reading beside a subject spot; `follow` keeps the rect tracking the subject while it exists. */
export function spotAnchor(rect: HintSpot, follow?: HintSpotQuery): HintAnchor {
	return follow ? { kind: 'spot', rect, follow } : { kind: 'spot', rect };
}

/** Anchors a reading to the active surface's focus subject, or null when there is no subject rect. */
export function focusHintAnchor(seed?: HintSpot | null): HintAnchor | null {
	if (!focusSource) return seed ? spotAnchor(seed) : null;
	const rect = focusSource() ?? seed ?? null;
	if (!rect) return null;
	return spotAnchor(rect, focusFollow ?? undefined);
}

/** The tone of a switch reading, given what its ON state means for the quantity it controls. */
export function switchTone(on: boolean, onTone: 'increase' | 'decrease'): 'increase' | 'decrease' {
	if (on) return onTone;
	return onTone === 'increase' ? 'decrease' : 'increase';
}

/** A monotonic count of shown readings, so a caller can tell whether an action already spoke. */
export function hintEpoch(): number {
	return epoch;
}

/** Shows one reading; its source and explicit anchor decide whether it is anchored or trails. */
export function showHint(body: HintBody, source: HintSource, anchor?: HintAnchor | null): void {
	epoch += 1;
	const resolved = anchor ?? defaultAnchor(source);
	if (resolved.kind === 'trail') showKeyboardHint(body, source);
	else showAnchoredHint(body, source, resolved);
}

/** Starts tracking the pointer once; the returned hook stops it. */
export function installPointerTracking(): () => void {
	const track = (event: PointerEvent): void => {
		const current = pointerAt.value;
		if (current && current.x === event.clientX && current.y === event.clientY) return;
		pointerAt.value = { x: event.clientX, y: event.clientY };
	};
	window.addEventListener('pointermove', track, { passive: true });
	window.addEventListener('pointerdown', track, { passive: true });
	return () => {
		window.removeEventListener('pointermove', track);
		window.removeEventListener('pointerdown', track);
	};
}

function defaultAnchor(source: HintSource): HintAnchor {
	if (source === 'pointer' && pointerAt.value) return { kind: 'pointer' };
	return { kind: 'trail' };
}

function showAnchoredHint(body: HintBody, source: HintSource, anchor: HintAnchor): void {
	clearKeyboardHints();
	const current = bubbleHint.value;
	if (!current || current.key !== body.key || !sameBody(current, body) || !sameAnchor(current.anchor, anchor)) {
		bubbleHint.value = { ...body, source, anchor };
	}
	syncSpotTracking();
	clearTimer(bubbleTimer);
	bubbleTimer = window.setTimeout(() => {
		bubbleTimer = null;
		if (bubbleHint.value?.key === body.key) {
			bubbleHint.value = null;
			stopSpotTracking();
		}
	}, POINTER_MS);
}

function showKeyboardHint(body: HintBody, source: HintSource): void {
	clearBubbleHint();
	const current = keyboardHints.value;
	const index = current.findIndex((entry) => entry.key === body.key);
	if (index >= 0) {
		if (!sameBody(current[index], body)) {
			keyboardHints.value = current.map((entry, at) =>
				at === index ? { ...body, source, anchor: { kind: 'trail' } } : entry,
			);
		}
		scheduleKeyboardTimer(body.key);
		return;
	}
	const next = [...current, { ...body, source, anchor: { kind: 'trail' as const } }];
	const dropped = next.slice(0, Math.max(0, next.length - KEYBOARD_LIMIT));
	for (const entry of dropped) clearKeyboardTimer(entry.key);
	keyboardHints.value = next.slice(-KEYBOARD_LIMIT);
	scheduleKeyboardTimer(body.key);
}

function scheduleKeyboardTimer(key: string): void {
	clearKeyboardTimer(key);
	keyboardTimers.set(
		key,
		window.setTimeout(() => {
			keyboardTimers.delete(key);
			keyboardHints.value = keyboardHints.value.filter((entry) => entry.key !== key);
		}, KEYBOARD_MS),
	);
}

function clearBubbleHint(): void {
	clearTimer(bubbleTimer);
	bubbleTimer = null;
	stopSpotTracking();
	if (bubbleHint.value) bubbleHint.value = null;
}

function clearKeyboardHints(): void {
	for (const handle of keyboardTimers.values()) window.clearTimeout(handle);
	keyboardTimers.clear();
	if (keyboardHints.value.length > 0) keyboardHints.value = [];
}

function clearKeyboardTimer(key: string): void {
	const handle = keyboardTimers.get(key);
	if (handle === undefined) return;
	window.clearTimeout(handle);
	keyboardTimers.delete(key);
}

function clearTimer(handle: number | null): void {
	if (handle !== null) window.clearTimeout(handle);
}

function sameBody(a: HintBody, b: HintBody): boolean {
	return a.icon === b.icon && a.label === b.label && a.value === b.value && a.tone === b.tone;
}

function sameAnchor(a: HintAnchor, b: HintAnchor): boolean {
	if (a.kind !== b.kind) return false;
	if (a.kind !== 'spot' || b.kind !== 'spot') return true;
	return a.follow === b.follow && sameSpot(a.rect, b.rect);
}

function sameSpot(a: HintSpot, b: HintSpot): boolean {
	return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

/** Resolves the tracked spot of the visible bubble every frame while its subject query exists. */
function syncSpotTracking(): void {
	const anchor = bubbleHint.value?.anchor;
	if (anchor?.kind !== 'spot' || !anchor.follow) {
		stopSpotTracking();
		return;
	}
	if (spotFrame !== null) return;
	const step = (): void => {
		spotFrame = null;
		const current = bubbleHint.value;
		if (!current || current.anchor.kind !== 'spot' || !current.anchor.follow) return;
		const rect = current.anchor.follow();
		if (rect && !sameSpot(current.anchor.rect, rect)) {
			bubbleHint.value = { ...current, anchor: { ...current.anchor, rect } };
		}
		spotFrame = window.requestAnimationFrame(step);
	};
	spotFrame = window.requestAnimationFrame(step);
}

function stopSpotTracking(): void {
	if (spotFrame !== null) window.cancelAnimationFrame(spotFrame);
	spotFrame = null;
}
