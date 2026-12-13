/**
 * The Display tab: the note-display preview and the two sub-tabs that configure it.
 *
 * The note preview redraws whenever a display signal or the locale changes, so the sample notes
 * follow the same configuration the roll reads. Display signals are written through their store;
 * volume opacity is the same setting the roll painter reads.
 *
 * The expanders only group rows: they own no value, so collapsing one never changes a setting.
 * The preview is a canvas-side sample strip, never a second source of truth for the roll.
 */

import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { locale, t, type TextKey } from '@/app/i18n';
import {
	flatNotation,
	noteBlockNames,
	noteClicks,
	noteDisplay,
	octaveLabels,
	setFlatNotation,
	setNoteBlockNames,
	setNoteClicks,
	setNoteDisplay,
	setOctaveLabels,
	type Corner,
	type NoteDisplayConfig,
	type SizeStep,
} from '@/app/store/display';
import { setVolumeOpacity, volumeOpacity } from '@/app/store/settings';
import { KEY_WINDOW, Register, keyOf } from '@/core/music/register';
import { instrumentColor } from '@/core/song/palette';
import inst0Icon from '@/assets/sprites/spr_instrumenticons/inst_0.png';
import inst1Icon from '@/assets/sprites/spr_instrumenticons/inst_1.png';
import inst7Icon from '@/assets/sprites/spr_instrumenticons/inst_7.png';

/* Display ---------------------------------------------------------------- */

const SIZE_STEPS = ['large', 'medium', 'small'] as const;
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

export function SettingsDisplayTab({ active }: { active: boolean }) {
	const display = noteDisplay.value;
	const octave = octaveLabels.value;
	const clicks = noteClicks.value;
	const blockNames = noteBlockNames.value;
	const flat = flatNotation.value;
	const canvas = useRef<HTMLCanvasElement>(null);
	const volumeOpacityEnabled = volumeOpacity.value;

	useEffect(() => {
		drawNotePreview(canvas.current, display, octave, clicks, blockNames, flat, volumeOpacityEnabled);
	}, [display, octave, clicks, blockNames, flat, volumeOpacityEnabled, locale.value]);

	return (
		<div class={`settings-tab-panel${active ? ' active' : ''}`} id="settings-tab-display">
			<div class="settings-subpanel active" id="settings-subpanel-note">
				<div class="settings-group">
					<div class="settings-group-title">{t('settings.preview')}</div>
					<div class="settings-row">
						<canvas
							ref={canvas}
							id="note-display-preview"
							class="note-display-preview"
							width="520"
							height="132"
						/>
					</div>
				</div>

				<div class="settings-group">
					<div class="settings-group-title">{t('settings.displayContent')}</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-volume-opacity"
								checked={volumeOpacityEnabled}
								onChange={(event) => setVolumeOpacity(event.currentTarget.checked)}
							/>{' '}
							{t('settings.noteOpacityFollowsVelocity')}
						</label>
					</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-show-octave"
								checked={octave}
								onChange={(event) => setOctaveLabels(event.currentTarget.checked)}
							/>{' '}
							{t('settings.showOctaveNumber')}
						</label>
					</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-show-note-clicks"
								checked={clicks}
								onChange={(event) => setNoteClicks(event.currentTarget.checked)}
							/>{' '}
							{t('settings.showNoteNumber')}
						</label>
					</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-show-note-block"
								checked={blockNames}
								onChange={(event) => setNoteBlockNames(event.currentTarget.checked)}
							/>{' '}
							{t('settings.showTimbreBlockOn')}
						</label>
					</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-mark-out-of-range"
								checked={display.markOutOfRange}
								onChange={(event) => setNoteDisplay({ markOutOfRange: event.currentTarget.checked })}
							/>{' '}
							{t('settings.markNotesOutOf')}
						</label>
					</div>
				</div>

				<DisplayExpander title="settings.timbreIcon">
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-icon-size">
							{t('settings.size')}
						</label>
						<select
							id="settings-note-icon-size"
							class="settings-control"
							value={display.iconSize}
							onChange={(event) =>
								setNoteDisplay({ iconSize: event.currentTarget.value as SizeStep })
							}
						>
							{SIZE_STEPS.map((size) => (
								<option key={size} value={size}>
									{t(sizeName(size))}
								</option>
							))}
						</select>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-icon-pos">
							{t('settings.position')}
						</label>
						<select
							id="settings-note-icon-pos"
							class="settings-control"
							value={display.iconPos}
							onChange={(event) =>
								setNoteDisplay({ iconPos: event.currentTarget.value as Corner })
							}
						>
							{CORNERS.map((corner) => (
								<option key={corner} value={corner}>
									{t(cornerName(corner))}
								</option>
							))}
						</select>
					</div>
				</DisplayExpander>

				<DisplayExpander title="settings.pitchText">
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-pitch-size">
							{t('settings.size')}
						</label>
						<select
							id="settings-note-pitch-size"
							class="settings-control"
							value={display.pitchSize}
							onChange={(event) =>
								setNoteDisplay({ pitchSize: event.currentTarget.value as SizeStep })
							}
						>
							{SIZE_STEPS.map((size) => (
								<option key={size} value={size}>
									{t(sizeName(size))}
								</option>
							))}
						</select>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label">{t('settings.color')}</label>
						<ColorButton
							id="settings-note-pitch-color"
							value={display.pitchColor}
							onChange={(color) => setNoteDisplay({ pitchColor: color })}
						/>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-pitch-pos">
							{t('settings.position')}
						</label>
						<select
							id="settings-note-pitch-pos"
							class="settings-control"
							value={display.pitchPos}
							onChange={(event) =>
								setNoteDisplay({ pitchPos: event.currentTarget.value as Corner })
							}
						>
							{CORNERS.map((corner) => (
								<option key={corner} value={corner}>
									{t(cornerName(corner))}
								</option>
							))}
						</select>
					</div>
				</DisplayExpander>

				<DisplayExpander title="settings.blockName">
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-block-size">
							{t('settings.size')}
						</label>
						<select
							id="settings-note-block-size"
							class="settings-control"
							value={display.blockSize}
							onChange={(event) =>
								setNoteDisplay({ blockSize: event.currentTarget.value as SizeStep })
							}
						>
							{SIZE_STEPS.map((size) => (
								<option key={size} value={size}>
									{t(sizeName(size))}
								</option>
							))}
						</select>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label">{t('settings.color')}</label>
						<ColorButton
							id="settings-note-block-color"
							value={display.blockColor}
							onChange={(color) => setNoteDisplay({ blockColor: color })}
						/>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-block-pos">
							{t('settings.position')}
						</label>
						<select
							id="settings-note-block-pos"
							class="settings-control"
							value={display.blockPos}
							onChange={(event) =>
								setNoteDisplay({ blockPos: event.currentTarget.value as Corner })
							}
						>
							{CORNERS.map((corner) => (
								<option key={corner} value={corner}>
									{t(cornerName(corner))}
								</option>
							))}
						</select>
					</div>
				</DisplayExpander>

				<DisplayExpander title="settings.noteNumber">
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-index-size">
							{t('settings.size')}
						</label>
						<select
							id="settings-note-index-size"
							class="settings-control"
							value={display.indexSize}
							onChange={(event) =>
								setNoteDisplay({ indexSize: event.currentTarget.value as SizeStep })
							}
						>
							{SIZE_STEPS.map((size) => (
								<option key={size} value={size}>
									{t(sizeName(size))}
								</option>
							))}
						</select>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label">{t('settings.color')}</label>
						<ColorButton
							id="settings-note-index-color"
							value={display.indexColor}
							onChange={(color) => setNoteDisplay({ indexColor: color })}
						/>
					</div>
					<div class="settings-row settings-inline-row">
						<label class="settings-label" for="settings-note-index-pos">
							{t('settings.position')}
						</label>
						<select
							id="settings-note-index-pos"
							class="settings-control"
							value={display.indexPos}
							onChange={(event) =>
								setNoteDisplay({ indexPos: event.currentTarget.value as Corner })
							}
						>
							{CORNERS.map((corner) => (
								<option key={corner} value={corner}>
									{t(cornerName(corner))}
								</option>
							))}
						</select>
					</div>
				</DisplayExpander>
			</div>

			<div class="settings-subpanel active" id="settings-subpanel-keys">
				<div class="settings-group">
					<div class="settings-group-title">{t('settings.keys')}</div>
					<div class="settings-row">
						<label class="settings-label">
							<input
								type="checkbox"
								id="settings-use-flat-notation"
								checked={flat}
								onChange={(event) => setFlatNotation(event.currentTarget.checked)}
							/>{' '}
							{t('settings.useFlatNotation')}
						</label>
					</div>
					<div class="settings-row">
						<span class="settings-hint">{t('dialog.flatNotationHint')}</span>
					</div>
				</div>
			</div>
		</div>
	);
}

function DisplayExpander({ title, children }: { title: TextKey; children: ComponentChildren }) {
	return (
		<details class="settings-expander">
			<summary class="settings-expander-head">{t(title)}</summary>
			<div class="settings-expander-body">{children}</div>
		</details>
	);
}

function ColorButton({
	id,
	value,
	onChange,
}: {
	id: string;
	value: string;
	onChange: (value: string) => void;
}) {
	return (
		<label class="settings-color-btn" id={id} title={value}>
			<span class="settings-color-dot" style={`background:${value}`} />
			<span class="settings-color-hex">{value}</span>
			<input
				class="settings-color-native"
				type="color"
				value={value}
				aria-label={value}
				onInput={(event) => onChange(event.currentTarget.value)}
			/>
		</label>
	);
}

/* Helpers ---------------------------------------------------------------- */

function sizeName(size: SizeStep): TextKey {
	if (size === 'large') return 'settings.large';
	if (size === 'medium') return 'settings.medium';
	return 'settings.small';
}

function cornerName(corner: Corner): TextKey {
	if (corner === 'top-left') return 'settings.corner.topLeft';
	if (corner === 'top-right') return 'settings.corner.topRight';
	if (corner === 'bottom-left') return 'settings.corner.bottomLeft';
	return 'settings.corner.bottomRight';
}

/* Preview ---------------------------------------------------------------- */

const PREVIEW_INSTRUMENTS = [0, 1, 7] as const;
const PREVIEW_KEYS = [45, 60, 75] as const;
const PREVIEW_VELOCITIES = [100, 76, 48] as const;
const PREVIEW_ICONS: Record<number, string> = {
	0: inst0Icon,
	1: inst1Icon,
	7: inst7Icon,
};
const PREVIEW_BLOCK_NAMES: readonly TextKey[] = [
	'block.dirt',
	'block.oakPlanks',
	'block.stone',
	'block.sand',
	'block.glass',
	'block.wool',
	'block.clay',
	'block.gold',
	'block.packedIce',
	'block.boneBlock',
	'block.iron',
	'block.soulSand',
	'block.pumpkin',
	'block.emerald',
	'block.hayBale',
	'block.glowstone',
	'block.copper',
	'block.exposedCopper',
	'block.weatheredCopper',
	'block.oxidizedCopper',
];
const PREVIEW_ICONS_CACHE = new Map<number, HTMLImageElement>();

function drawNotePreview(
	canvas: HTMLCanvasElement | null,
	config: NoteDisplayConfig,
	octave: boolean,
	clicks: boolean,
	blockNames: boolean,
	flat: boolean,
	volumeOpacity: boolean,
): void {
	if (!canvas) return;
	const context = canvas.getContext('2d');
	if (!context) return;
	const width = canvas.width;
	const height = canvas.height;
	context.clearRect(0, 0, width, height);
	context.fillStyle = 'rgba(255, 255, 255, 0.03)';
	context.fillRect(0, 0, width, height);

	const block = 76;
	const gap = 14;
	const total = block * 3 + gap * 2;
	const startX = Math.max(8, (width - total) / 2);
	const startY = (height - block) / 2;

	PREVIEW_INSTRUMENTS.forEach((instrument, index) => {
		const key = PREVIEW_KEYS[index]!;
		const velocity = PREVIEW_VELOCITIES[index]!;
		const x = startX + index * (block + gap);
		const top = startY + 6;
		const color = instrumentColor(instrument);

		context.save();
		if (volumeOpacity) context.globalAlpha = 0.45 + (velocity / 100) * 0.55;
		context.fillStyle = color;
		roundRect(context, x, top, block, block, 7);
		context.fill();
		context.restore();

		context.save();
		context.strokeStyle = 'rgba(0, 0, 0, 0.5)';
		context.lineWidth = 1;
		roundRect(context, x + 1, top + 1, block - 2, block - 2, 6);
		context.stroke();
		context.restore();

		const register = new Register(instrument);
		const axis = register.row(keyOf(key));
		const outOfRange = config.markOutOfRange && !register.holds(axis);
		const pitch = pitchLabel(axis, octave, flat);
		drawText(
			context,
			pitch,
			cornerAnchor(config.pitchPos, x, top, block, block, 2),
			outOfRange ? '#e60000' : config.pitchColor,
			config.pitchSize,
			true,
		);

		if (blockNames) {
			const name = PREVIEW_BLOCK_NAMES[instrument];
			if (!name) return;
			drawText(
				context,
				t(name),
				cornerAnchor(config.blockPos, x, top, block, block, 2),
				config.blockColor,
				config.blockSize,
			);
		}
		if (clicks) {
			drawText(
				context,
				String(noteBlockClicks(key)),
				cornerAnchor(config.indexPos, x, top, block, block, 2),
				config.indexColor,
				config.indexSize,
			);
		}

		const icon = cornerAnchor(config.iconPos, x, top, block, block, 2);
		const iconSize = iconEdge(config.iconSize, block);
		const left = icon.x - (icon.align === 'right' ? iconSize : 0);
		const topEdge = icon.y - (icon.baseline === 'bottom' ? iconSize : 0);
		const image = previewIcon(instrument, () =>
			drawNotePreview(canvas, config, octave, clicks, blockNames, flat, volumeOpacity),
		);
		if (image) {
			context.save();
			context.imageSmoothingEnabled = false;
			context.drawImage(image, left, topEdge, iconSize, iconSize);
			context.restore();
		} else {
			context.save();
			context.fillStyle = color;
			context.fillRect(left, topEdge, iconSize, iconSize);
			context.restore();
		}
	});
}

interface TextAnchor {
	x: number;
	y: number;
	align: CanvasTextAlign;
	baseline: CanvasTextBaseline;
}

function cornerAnchor(
	corner: Corner,
	x: number,
	y: number,
	width: number,
	height: number,
	padding: number,
): TextAnchor {
	const right = corner === 'top-right' || corner === 'bottom-right';
	const bottom = corner === 'bottom-left' || corner === 'bottom-right';
	return {
		x: right ? x + width - padding : x + padding,
		y: bottom ? y + height - padding : y + padding,
		align: right ? 'right' : 'left',
		baseline: bottom ? 'bottom' : 'top',
	};
}

function drawText(
	context: CanvasRenderingContext2D,
	text: string,
	anchor: TextAnchor,
	color: string,
	size: SizeStep,
	bold = false,
): void {
	context.save();
	context.fillStyle = color;
	context.font = `${bold ? 'bold ' : ''}${textEdge(size)}px "Segoe UI", "Microsoft YaHei UI", sans-serif`;
	context.textAlign = anchor.align;
	context.textBaseline = anchor.baseline;
	context.fillText(text, anchor.x, anchor.y);
	context.restore();
}

function previewIcon(instrument: number, onLoad: () => void): HTMLImageElement | null {
	const source = PREVIEW_ICONS[instrument];
	if (!source) return null;
	let image = PREVIEW_ICONS_CACHE.get(instrument);
	if (!image) {
		image = new Image();
		image.src = source;
		PREVIEW_ICONS_CACHE.set(instrument, image);
	}
	if (image.complete && image.naturalWidth > 0) return image;
	image.onload = () => onLoad();
	return null;
}

function noteBlockClicks(key: number): number {
	return (((key - KEY_WINDOW.low) % 24) + 24) % 24;
}

function textEdge(size: SizeStep): number {
	return size === 'large' ? 22 : size === 'medium' ? 16 : 12;
}

function iconEdge(size: SizeStep, block: number): number {
	const factor = size === 'large' ? 0.5 : size === 'medium' ? 0.38 : 0.28;
	const max = size === 'large' ? 24 : size === 'medium' ? 18 : 12;
	return Math.max(5, Math.min(Math.round(block * factor), max));
}

function roundRect(
	context: CanvasRenderingContext2D,
	x: number,
	y: number,
	width: number,
	height: number,
	radius: number,
): void {
	context.beginPath();
	context.moveTo(x + radius, y);
	context.arcTo(x + width, y, x + width, y + height, radius);
	context.arcTo(x + width, y + height, x, y + height, radius);
	context.arcTo(x, y + height, x, y, radius);
	context.arcTo(x, y, x + width, y, radius);
	context.closePath();
}

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** Preview-only pitch spelling; the editor's label owner stays the roll configuration. */
function pitchLabel(key: number, octave: boolean, flat: boolean): string {
	const index = (((key + 9) % 12) + 12) % 12;
	const name = (flat ? FLAT_NAMES : SHARP_NAMES)[index] ?? 'C';
	return octave ? `${name}${Math.floor((key + 21) / 12) - 1}` : name;
}
