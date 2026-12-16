/**
 * Small helpers shared by the primitive controls.
 *
 * Class composition keeps conditional state out of JSX strings, while the numeric helpers make
 * every value-entry control agree on clamping and on rounding away floating-point step noise.
 *
 * These are internal to the primitives directory and own no state.
 */

export function cx(...parts: Array<string | false | null | undefined>): string {
	return parts.filter(Boolean).join(' ');
}

export function clamp(value: number, min = -Infinity, max = Infinity): number {
	return Math.min(max, Math.max(min, value));
}

export function roundTo(value: number, decimals: number): number {
	return decimals > 0 ? Number(value.toFixed(decimals)) : Math.round(value);
}

export function stepDecimals(step: number): number {
	return (String(step).split('.')[1] ?? '').length;
}

/** Finds the next enabled item in a wrapping list, e.g. for tabs, menus and select options. */
export function nextEnabledIndex<T>(
	items: readonly T[],
	from: number,
	direction: number,
	disabled: (item: T) => boolean,
): number {
	if (items.length === 0) return from;
	for (let offset = 1; offset <= items.length; offset += 1) {
		const index = ((from + direction * offset) % items.length + items.length) % items.length;
		const item = items[index];
		if (item !== undefined && !disabled(item)) return index;
	}
	return from;
}

