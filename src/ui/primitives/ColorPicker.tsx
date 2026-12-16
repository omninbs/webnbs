/**
 * Blender colour field and its picker popover.
 *
 * Without custom children the field is a colour-well button filled with the current colour; custom
 * children let a surface draw a larger card while keeping the same popup. The panel places a
 * saturation/value square beside a vertical hue strip and a hex field below. The colour is
 * controlled: live changes leave through `onChange`, while hue and draft text stay local so
 * dragging through black or white never loses the hue. Placement is shared with other popups.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { placePopup, type PopupPlacement } from './placement';
import { TextField } from './TextField';
import type { HtmlAttrs } from './types';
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
	attrs?: HtmlAttrs;
	/** Custom trigger contents; omitted means a standard colour-well field. */
	children?: ComponentChildren;
}

interface Hsv {
	h: number;
	s: number;
	v: number;
}

const PANEL_WIDTH = 248;
const PANEL_HEIGHT = 192;

export function ColorPicker(props: ColorPickerProps) {
	const { value, onChange, ariaLabel, id, title, class: extra, style, attrs, children } = props;
	const [open, setOpen] = useState(false);
	const [hsv, setHsv] = useState(() => hexToHsv(normalizeHex(value) ?? '#ffffff'));
	const [draft, setDraft] = useState<string | null>(null);
	const [placement, setPlacement] = useState<PopupPlacement | null>(null);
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

	function close(): void {
		setOpen(false);
		trigger.current?.focus();
	}

	useEffect(() => {
		if (!open) return;
		const onOutside = (event: PointerEvent) => {
			const target = event.target as Node;
			if (root.current?.contains(target) || panel.current?.contains(target)) return;
			setOpen(false);
		};
		const onEscape = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			event.stopPropagation();
			close();
		};
		document.addEventListener('pointerdown', onOutside);
		document.addEventListener('keydown', onEscape);
		return () => {
			document.removeEventListener('pointerdown', onOutside);
			document.removeEventListener('keydown', onEscape);
		};
	}, [open]);

	useLayoutEffect(() => {
		if (!open) return;
		const update = () =>
			setPlacement(placePopup(trigger.current, { width: PANEL_WIDTH, height: PANEL_HEIGHT, gap: 4 }));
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
		if (!rect || rect.height === 0) return;
		emit({ ...hsv, h: clamp((event.clientY - rect.top) / rect.height) * 360 });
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
		if (event.type === 'pointerup' || event.type === 'pointercancel') {
			area.releasePointerCapture(event.pointerId);
		}
	}

	function onSvKeyDown(event: KeyboardEvent): void {
		const delta = event.shiftKey ? 0.05 : 0.01;
		const next = { ...hsv };
		if (event.key === 'ArrowLeft') next.s = clamp(hsv.s - delta);
		else if (event.key === 'ArrowRight') next.s = clamp(hsv.s + delta);
		else if (event.key === 'ArrowUp') next.v = clamp(hsv.v + delta);
		else if (event.key === 'ArrowDown') next.v = clamp(hsv.v - delta);
		else return;
		event.preventDefault();
		emit(next);
	}

	function onHueKeyDown(event: KeyboardEvent): void {
		const delta = event.shiftKey ? 10 : 1;
		let h = hsv.h;
		if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') h -= delta;
		else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') h += delta;
		else if (event.key === 'Home') h = 0;
		else if (event.key === 'End') h = 360;
		else return;
		event.preventDefault();
		emit({ ...hsv, h: ((h % 360) + 360) % 360 });
	}

	function commitHex(raw: string): void {
		const normalized = normalizeHex(raw);
		setDraft(null);
		if (!normalized) return;
		setHsv(hexToHsv(normalized));
		onChange(normalized);
	}

	function onTriggerClick(): void {
		if (open) {
			setOpen(false);
			return;
		}
		setPlacement(null);
		setOpen(true);
	}

	return (
		<div ref={root} class="p-color">
			<button
				{...attrs}
				ref={trigger}
				id={id}
				type="button"
				class={cx(
					'p-color-trigger',
					!children && 'p-widget p-color-trigger--well',
					extra,
				)}
				style={style}
				title={title}
				aria-label={ariaLabel}
				aria-haspopup="dialog"
				aria-expanded={open}
				onClick={onTriggerClick}
			>
				{children ?? <span class="p-color-well" style={`background:${hex}`} />}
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
							onKeyDown={(event) => {
								if (event.key === 'Escape') {
									event.preventDefault();
									event.stopPropagation();
									close();
								} else if (event.key === 'Tab') {
									setOpen(false);
								}
							}}
						>
							<div class="p-color-area">
								<div
									ref={sv}
									class="p-color-sv"
									style={`background-color:hsl(${hsv.h} 100% 50%)`}
									tabIndex={0}
									aria-label={ariaLabel}
									onKeyDown={onSvKeyDown}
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
									tabIndex={0}
									role="slider"
									aria-label={ariaLabel}
									aria-orientation="vertical"
									aria-valuemin={0}
									aria-valuemax={360}
									aria-valuenow={Math.round(hsv.h)}
									onKeyDown={onHueKeyDown}
									onPointerDown={(event) => drag(event, hue.current, pointHue)}
									onPointerMove={(event) => drag(event, hue.current, pointHue)}
									onPointerUp={(event) => drag(event, hue.current, pointHue)}
									onPointerCancel={(event) => drag(event, hue.current, pointHue)}
								>
									<span
										class="p-color-hue-thumb"
										style={{ top: `${(hsv.h / 360) * 100}%` }}
									/>
								</div>
							</div>
							<div class="p-color-row">
								<span class="p-color-preview" style={`background:${hex}`} />
								<TextField
									class="p-color-hex"
									mono
									value={draft ?? hex}
									ariaLabel={ariaLabel}
									attrs={{ spellcheck: false }}
									onChange={setDraft}
									onBlur={() => commitHex(draft ?? hex)}
									onKeyDown={(event) => {
										if (event.key === 'Enter') {
											event.preventDefault();
											event.stopPropagation();
											commitHex((event.currentTarget as HTMLInputElement).value);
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
