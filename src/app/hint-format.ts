/**
 * The shell's reading of a surface's structured gesture hint.
 *
 * A canvas reports numbers; this module owns the one translation into words, an icon and a tone,
 * so the roll and the piano view describe the same movement the same way. The engine stays free of
 * both stores and translations.
 */

import type { HintSource, HintSpot, RollHint, RollRejectReason } from '@/engine/roll/hints';
import type { IconName } from './icons';
import { t } from './i18n';
import type { TextKey } from './i18n';
import { focusHintAnchor, showHint, spotAnchor, switchTone, type HintBody, type HintTone } from './store/hint';

/** Reports one canvas gesture to the shared hint store, anchored to its tracked subject for keyboard input. */
export function showRollHint(hint: RollHint, source: HintSource, spot?: HintSpot | null): void {
	const anchor = source === 'keyboard' && spot ? (focusHintAnchor(spot) ?? spotAnchor(spot)) : undefined;
	showHint(bodyOf(hint), source, anchor);
}

function bodyOf(hint: RollHint): HintBody {
	switch (hint.kind) {
		case 'move':
			return {
				key: 'roll.move',
				icon: 'Move',
				label: t('hint.move'),
				value: `${signed(hint.deltaTick)} ${t('hint.tickUnit')} | ${signed(hint.deltaRow)} ${hint.rowKind === 'track' ? t('hint.trackUnit') : t('hint.keyUnit')}`,
				tone: toneOf(hint.deltaTick),
			};
		case 'pan':
			return {
				key: 'roll.pan',
				icon: panIcon(hint.deltaAngle),
				label: t('hint.pan'),
				value: `${hint.panAngle.toFixed(2)} ${t('unit.rad')}`,
				tone: toneOf(hint.deltaAngle),
			};
		case 'volume': {
			const track = hint.target === 'track';
			return {
				key: track ? 'roll.trackVolume' : 'roll.noteVolume',
				icon: track ? (hint.deltaVolumeLevel < 0 ? 'Volume1' : 'Volume2') : 'Gauge',
				label: t(track ? 'hint.trackVolume' : 'hint.noteVolume'),
				value: `${Math.round(hint.volumeLevel * 100)}%`,
				tone: toneOf(hint.deltaVolumeLevel),
			};
		}
		case 'pitch':
			return {
				key: 'roll.pitch',
				icon: hint.semitones > 0 ? 'ArrowUp' : hint.semitones < 0 ? 'ArrowDown' : 'ArrowUpDown',
				label: t('hint.pitch'),
				value: signed(hint.semitones),
				tone: toneOf(hint.semitones),
			};
		case 'zoom':
			return {
				key: 'roll.zoom',
				icon: 'Scaling',
				label: t(hint.delta >= 0 ? 'menu.view.zoomIn' : 'menu.view.zoomOut'),
				value: hint.scale !== undefined ? `${Math.round(hint.scale * 100)}%` : undefined,
				tone: toneOf(hint.delta),
			};
		case 'seek':
			return {
				key: 'roll.seek',
				icon: 'Clock',
				label: t('hint.seek'),
				value: formatTick(hint.tick),
				tone: 'info',
			};
		case 'add':
			return {
				key: 'roll.add',
				icon: 'Plus',
				label: t('menu.edit.addNote'),
				value: hint.count > 1 ? `+${hint.count}` : undefined,
				tone: 'increase',
			};
		case 'delete':
			return {
				key: 'roll.delete',
				icon: 'Trash2',
				label: t('menu.edit.delete'),
				value: hint.count > 1 ? `-${hint.count}` : undefined,
				tone: 'decrease',
			};
		case 'select':
			return {
				key: 'roll.select',
				icon: 'SquareDashed',
				label: t('settings.selected'),
				value: String(hint.count),
				tone: 'info',
			};
		case 'toggle': {
			const sw = SWITCHES[hint.target];
			return {
				key: `roll.toggle.${hint.target}`,
				icon: sw.icon,
				label: t(sw.label),
				value: t(hint.on ? 'hint.on' : 'hint.off'),
				tone: switchTone(hint.on, sw.onTone),
			};
		}
		case 'reject': {
			const reason = REJECTIONS[hint.reason];
			return {
				key: `roll.reject.${hint.reason}`,
				icon: reason.icon,
				label: t(reason.label),
				tone: reason.tone,
			};
		}
	}
}

const SWITCHES: Record<'mute' | 'solo', { icon: IconName; label: TextKey; onTone: 'increase' | 'decrease' }> = {
	mute: { icon: 'VolumeX', label: 'cmd.mute', onTone: 'decrease' },
	solo: { icon: 'Volume2', label: 'roll.solo', onTone: 'increase' },
};

const REJECTIONS: Record<RollRejectReason, { icon: IconName; label: TextKey; tone: HintTone }> = {
	readOnly: { icon: 'Ban', label: 'hint.readOnly', tone: 'error' },
	outOfRange: { icon: 'TriangleAlert', label: 'hint.outOfRange', tone: 'error' },
	noSelection: { icon: 'SquareDashed', label: 'hint.noSelection', tone: 'warning' },
	occupied: { icon: 'Pencil', label: 'hint.occupied', tone: 'warning' },
	empty: { icon: 'Eraser', label: 'hint.empty', tone: 'warning' },
	noChange: { icon: 'Minus', label: 'hint.noChange', tone: 'warning' },
	limit: { icon: 'TriangleAlert', label: 'hint.limit', tone: 'warning' },
	blocked: { icon: 'Ban', label: 'hint.blocked', tone: 'error' },
};

function toneOf(delta: number): HintTone {
	if (delta > 0) return 'increase';
	if (delta < 0) return 'decrease';
	return 'normal';
}

function panIcon(delta: number): IconName {
	if (delta > 0) return 'ArrowRight';
	if (delta < 0) return 'ArrowLeft';
	return 'ArrowLeftRight';
}

function signed(value: number): string {
	if (value === 0) return '0';
	return value > 0 ? `+${value}` : String(value);
}

function formatTick(tick: number): string {
	return Number.isInteger(tick) ? String(tick) : tick.toFixed(2);
}
