/**
 * Colour field: a trigger that opens an in-page picker instead of the browser colour dialog.
 *
 * The panel paints a saturation/value square, a hue strip and a hex field, all drawn with divs and
 * pointer capture so the colour UI looks like the rest of the shell. The colour is controlled: the
 * caller owns the hex string and receives every live change, while the panel keeps only the hue and
 * the uncommitted hex draft so dragging black or white never loses its place on the hue strip.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { cx } from './util';

export interface ColorPickerProps {
	/** Any six-digit hex colour; other values fall back to white for the picker state. */
	value: string;
	onChange: (value: string) => void;
	/** Accessible name for the trigger and the open panel. */
	ariaLabel: string;
	id?: string;
	title?: string;
	class?: string;
	style?: string;
	/** Extra dataset marker for surfaces that colour their trigger by theme. */
	dataTheme?: string;
	children?: ComponentChildren;
}

interface Hsv {
	h: number;
	s: number;
	v: number;
}

interface PanelPlacement {
	left: number;
	top?: number;
	bottom?: number;
}

const PANEL_WIDTH = 224;
const PANEL_HEIGHT = 236;

export function ColorPicker(props: ColorPickerProps) {
	const { value, onChange, ariaLabel, id, title, class: extra, style, dataTheme, children } = props;
	const [open, setOpen] = useState(false);
	const [hsv, setHsv] = useState(() => hexToHsv(normalizeHex(value) ?? '#ffffff'));
	const [draft, setDraft] = useState<string | null>(null);
	const [placement, setPlacement] = useState<PanelPlacement | null>(null);
	const root = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const sv = useRef<HTMLDivElement>(null);
	const hue = useRef<HTMLDivElement>(null);
	const hex = hsvToHex(hsv);

	useEffect(() => {
		const normalized = normalizeHex(value);
		if (normalized && hsvToHex(hsv) !== normalized) setHsv(hexToHsv(normalized));
	}, [value]);

	useEffect(() => {
		if (!open) return;
		const onOutside = (event: PointerEvent) => {
			const target = event.target as Node;
			if (root.current?.contains(target) || panel.current?.contains(target)) return;
			setOpen(false);
		};
		document.addEventListener('pointerdown', onOutside);
		return () => document.removeEventListener('pointerdown', onOutside);
	}, [open]);

	useLayoutEffect(() => {
		if (!open) return;
		const update = () => setPlacement(measure(trigger.current));
		update();
		window.addEventListener('resize', update);
		window.addEventListener('scroll', update, true);
		return () => {
			window.removeEventListener('resize', update);
			window.removeEventListener('scroll', update, true);
		};
	}, [open]);

	function emit(next: Hsv): void {
		setHsv(next);
		setDraft(null);
		onChange(hsvToHex(next));
	}

	function pointSv(event: PointerEvent): void {
		const rect = sv.current?.getBoundingClientRect();
		if (!rect || rect.width === 0 || rect.height === 0) return;
		const s = clamp((event.clientX - rect.left) / rect.width);
		const v = 1 - clamp((event.clientY - rect.top) / rect.height);
		emit({ ...hsv, s, v });
	}

	function pointHue(event: PointerEvent): void {
		const rect = hue.current?.getBoundingClientRect();
		if (!rect || rect.width === 0) return;
		emit({ ...hsv, h: clamp((event.clientX - rect.left) / rect.width) * 360 });
	}

	function drag(
		event: PointerEvent,
		area: HTMLDivElement | null,
		update: (event: PointerEvent) => void,
	): void {
		if (event.type === 'pointerdown') {
			if (!area) return;
			event.preventDefault();
			area.setPointerCapture(event.pointerId);
		}
		if (!area?.hasPointerCapture(event.pointerId)) return;
		update(event);
		if (event.type === 'pointerup' || event.type === 'pointercancel') area.releasePointerCapture(event.pointerId);
	}

	function commitHex(raw: string): void {
		const normalized = normalizeHex(raw);
		setDraft(null);
		if (!normalized) return;
		setHsv(hexToHsv(normalized));
		onChange(normalized);
	}

	function onPanelKeyDown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			setOpen(false);
			trigger.current?.focus();
			return;
		}
		if (event.key === 'Tab') setOpen(false);
		event.stopPropagation();
	}

	return (
		<div ref={root} class="p-color">
			<button
				ref={trigger}
				id={id}
				type="button"
				class={cx('p-color-trigger', extra)}
				style={style}
				title={title}
				data-theme={dataTheme}
				aria-label={ariaLabel}
				aria-haspopup="dialog"
				aria-expanded={open}
				onClick={() => setOpen((current) => !current)}
			>
				{children}
			</button>
			{open && placement
				? createPortal(
						<div
							ref={panel}
							class="p-color-panel"
							role="dialog"
							aria-label={ariaLabel}
							style={{
								left: `${placement.left}px`,
								top: placement.top === undefined ? undefined : `${placement.top}px`,
								bottom: placement.bottom === undefined ? undefined : `${placement.bottom}px`,
							}}
							onKeyDown={onPanelKeyDown}
						>
							<div
								ref={sv}
								class="p-color-sv"
								style={`background-color:hsl(${hsv.h} 100% 50%)`}
								onPointerDown={(event) => drag(event, sv.current, pointSv)}
								onPointerMove={(event) => drag(event, sv.current, pointSv)}
								onPointerUp={(event) => drag(event, sv.current, pointSv)}
								onPointerCancel={(event) => drag(event, sv.current, pointSv)}
							>
								<span
									class="p-color-sv-marker"
									style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }}
								/>
							</div>
							<div
								ref={hue}
								class="p-color-hue"
								onPointerDown={(event) => drag(event, hue.current, pointHue)}
								onPointerMove={(event) => drag(event, hue.current, pointHue)}
								onPointerUp={(event) => drag(event, hue.current, pointHue)}
								onPointerCancel={(event) => drag(event, hue.current, pointHue)}
							>
								<span class="p-color-hue-thumb" style={{ left: `${(hsv.h / 360) * 100}%` }} />
							</div>
							<div class="p-color-row">
								<span class="p-color-preview" style={`background:${hex}`} />
								<input
									class="p-input p-color-hex"
									type="text"
									spellcheck={false}
									value={draft ?? hex}
									aria-label={ariaLabel}
									onInput={(event) => setDraft(event.currentTarget.value)}
									onBlur={(event) => commitHex(event.currentTarget.value)}
									onKeyDown={(event) => {
										if (event.key === 'Enter') {
											event.preventDefault();
											commitHex(event.currentTarget.value);
										}
									}}
								/>
							</div>
						</div>,
						document.body,
					)
				: null}
		</div>
	);
}

function measure(trigger: HTMLButtonElement | null): PanelPlacement | null {
	if (!trigger) return null;
	const rect = trigger.getBoundingClientRect();
	const margin = 8;
	const gap = 4;
	const below = window.innerHeight - rect.bottom;
	const above = rect.top;
	const flip = below < PANEL_HEIGHT && above > below;
	const left = Math.min(Math.max(margin, rect.left), window.innerWidth - PANEL_WIDTH - margin);
	if (flip) return { left, bottom: window.innerHeight - rect.top + gap };
	return { left, top: Math.min(rect.bottom + gap, window.innerHeight - PANEL_HEIGHT - margin) };
}

function clamp(value: number): number {
	return Math.min(1, Math.max(0, value));
}

function normalizeHex(raw: string): string | null {
	const value = raw.trim().toLowerCase();
	const prefixed = value.startsWith('#') ? value : `#${value}`;
	return /^#[0-9a-f]{6}$/.test(prefixed) ? prefixed : null;
}

function hexToHsv(hex: string): Hsv {
	const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
	const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
	const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const delta = max - min;
	let h = 0;
	if (delta > 0) {
		if (max === r) h = ((g - b) / delta) % 6;
		else if (max === g) h = (b - r) / delta + 2;
		else h = (r - g) / delta + 4;
		h = (h * 60 + 360) % 360;
	}
	return { h, s: max === 0 ? 0 : delta / max, v: max };
}

function hsvToHex({ h, s, v }: Hsv): string {
	const c = v * s;
	const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
	const m = v - c;
	const [r, g, b] =
		h < 60
			? [c, x, 0]
			: h < 120
				? [x, c, 0]
				: h < 180
					? [0, c, x]
					: h < 240
						? [0, x, c]
						: h < 300
							? [x, 0, c]
							: [c, 0, x];
	const channel = (value: number): string =>
		Math.round((value + m) * 255)
			.toString(16)
			.padStart(2, '0');
	return `#${channel(r)}${channel(g)}${channel(b)}`;
}
