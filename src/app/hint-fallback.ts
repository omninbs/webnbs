/**
 * The safety net that gives every otherwise silent shell control a reading.
 *
 * A control that goes through a command or a canvas gesture already speaks for itself; this layer
 * watches the controls that still mutate a store directly and reports the label and state they
 * just produced. A refusal on a disabled control is reported instead of ignored, and a control
 * whose reading was already shown is left alone because the epoch has moved.
 */
import { t } from './i18n';
import { hintEpoch, showHint, spotAnchor, type HintAnchor, type HintBody, type HintSource } from './store/hint';

const CONTROL_SELECTOR = 'button, [role="button"], [role="option"], [role="menuitem"], [role="radio"], [role="checkbox"], [role="tab"], input[type="checkbox"], input[type="radio"], input[type="range"], input[type="number"], select, .ctx-item, .functions-menu-item, .cdd-list-item, #track-more-menu > div';
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'date', 'time', 'datetime-local', 'month', 'week']);

/** Installs the fallback once; the returned hook removes it. */
export function installOperationFallback(): () => void {
	let lastSource: HintSource = 'pointer';
	const trackSource = (event: Event): void => {
		lastSource = event.type === 'keydown' ? 'keyboard' : 'pointer';
	};
	const observe = (event: Event): void => {
		const control = controlOf(event.target);
		if (!control) return;
		const before = hintEpoch();
		window.setTimeout(() => {
			if (hintEpoch() !== before) return;
			const body = readingOf(control);
			if (!body) return;
			// A key-activated control is the event target, so its own rectangle is the subject;
			// ambient browser focus is never consulted.
			showHint(body, lastSource, lastSource === 'keyboard' ? controlAnchor(control) : undefined);
		}, 0);
	};
	window.addEventListener('pointerdown', trackSource, true);
	window.addEventListener('keydown', trackSource, true);
	window.addEventListener('click', observe, true);
	window.addEventListener('change', observe, true);
	return () => {
		window.removeEventListener('pointerdown', trackSource, true);
		window.removeEventListener('keydown', trackSource, true);
		window.removeEventListener('click', observe, true);
		window.removeEventListener('change', observe, true);
	};
}

function controlAnchor(control: HTMLElement): HintAnchor | null {
	const rect = control.getBoundingClientRect();
	if (rect.width <= 0 || rect.height <= 0) return null;
	const initial = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
	return spotAnchor(initial, () => {
		if (!control.isConnected) return null;
		const next = control.getBoundingClientRect();
		return next.width > 0 && next.height > 0
			? { left: next.left, top: next.top, width: next.width, height: next.height }
			: null;
	});
}

function controlOf(target: EventTarget | null): HTMLElement | null {
	if (!(target instanceof Element)) return null;
	const control = target.closest<HTMLElement>(CONTROL_SELECTOR);
	if (!control || control.closest('.hint-layer')) return null;
	if (control instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(control.type)) return null;
	return control;
}

function readingOf(control: HTMLElement): HintBody | null {
	const label = labelOf(control);
	if (!label) return null;
	const key = `ui.${controlKey(control, label)}`;
	if (isDisabled(control)) {
		return { key, icon: 'Ban', label, value: t('hint.blocked'), tone: 'error' };
	}
	if (control instanceof HTMLInputElement && (control.type === 'checkbox' || control.type === 'radio')) {
		return {
			key,
			icon: 'Circle',
			label,
			value: t(control.checked ? 'hint.on' : 'hint.off'),
			tone: control.checked ? 'increase' : 'decrease',
		};
	}
	if (control instanceof HTMLInputElement && (control.type === 'range' || control.type === 'number')) {
		return { key, icon: 'Gauge', label, value: control.value, tone: 'info' };
	}
	if (control instanceof HTMLSelectElement) {
		return { key, icon: 'List', label, value: control.selectedOptions[0]?.textContent?.trim(), tone: 'info' };
	}
	// A plain press is still an operation; the control's own label is the reading.
	return { key, icon: 'Circle', label, tone: 'normal' };
}

function labelOf(control: HTMLElement): string {
	const accessible = control.getAttribute('aria-label');
	if (accessible) return collapse(accessible);
	const labelled = 'labels' in control ? (control as HTMLInputElement).labels?.[0]?.textContent : undefined;
	if (labelled) return collapse(labelled);
	if (control instanceof HTMLSelectElement) {
		const text = control.selectedOptions[0]?.textContent;
		if (text) return collapse(text);
	}
	const text = control.textContent || control.getAttribute('title') || control.getAttribute('placeholder') || control.getAttribute('name') || '';
	return collapse(text).slice(0, 40);
}

function controlKey(control: HTMLElement, label: string): string {
	const id = control.id || control.getAttribute('data-tool') || control.getAttribute('data-page') || control.getAttribute('data-action');
	return id || label;
}

function isDisabled(control: HTMLElement): boolean {
	return (
		control.matches(':disabled') ||
		control.getAttribute('aria-disabled') === 'true' ||
		control.classList.contains('disabled') ||
		control.classList.contains('is-disabled')
	);
}

function collapse(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}
