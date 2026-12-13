/**
 * Chrome of the piano view: the legacy `.prv` header, the toolbar and the `.cdd-*` pickers.
 *
 * The stylesheet that drew the previous editor's window is still the one the app imports, so this
 * module only builds the class names it styles and writes the labels the shell resolved; no string
 * is translated here. Everything below is a write into the DOM, and none of it decides what the
 * view shows, so the window stays the only place that knows its state.
 */

import type { PianoWindowChoice, PianoWindowLabels, PianoWindowScope, PianoWindowTool } from './piano-window';

/** Chrome elements the view writes to after construction. */
export interface PianoChromeElements {
	root: HTMLDivElement;
	title: HTMLElement;
	scopeButtons: readonly HTMLButtonElement[];
	segmentSlot: HTMLElement;
	trackSlot: HTMLElement;
	instrumentSlot: HTMLElement;
	filter: HTMLButtonElement;
	stage: HTMLDivElement;
	vel: HTMLDivElement;
	canvas: HTMLCanvasElement;
	velCanvas: HTMLCanvasElement;
	gridLabel: HTMLElement;
	toolButtons: readonly HTMLButtonElement[];
}

/** A custom header dropdown, matching the legacy `.cdd-*` chrome. */
export interface ChoicePicker {
	setOptions(options: readonly PianoWindowChoice[]): void;
	setValue(value: number): void;
	setVisible(visible: boolean): void;
	dispose(): void;
}

/** Open pickers close each other; a set so a disposed view cannot leave a stray list behind. */
const pickerClosers = new Set<() => void>();

/** Builds the legacy view chrome and appends it under the host. */
export function createChromeElements(parent: HTMLElement, labels: PianoWindowLabels): PianoChromeElements {
	const rootElement = document.createElement('div');
	rootElement.className = 'prv';
	rootElement.dataset.role = 'piano-view';
	rootElement.tabIndex = 0;
	rootElement.innerHTML =
		'<div class="prv-bar" data-role="bar">' +
			'<button type="button" class="prv-btn" data-act="back" tabindex="-1">' +
				'<i class="fa-solid fa-arrow-left"></i></button>' +
			'<span class="prv-name"><i class="fa-solid fa-piano-keyboard"></i>' +
				'<span data-role="title"></span></span>' +
			'<div class="prv-scope" role="tablist">' +
				'<button type="button" data-scope="song" class="active" role="tab"></button>' +
				'<button type="button" data-scope="segment" role="tab"></button>' +
			'</div>' +
			'<span data-role="segment-slot"></span>' +
			'<span data-role="track-slot"></span>' +
			'<span data-role="instrument-slot"></span>' +
			'<button type="button" class="prv-btn prv-filter active" data-act="only-current"' +
				' tabindex="-1" aria-pressed="true">' +
				'<i class="fa-solid fa-filter"></i></button>' +
			'<span class="prv-spacer"></span>' +
			'<button type="button" class="prv-btn prv-close" data-act="close" tabindex="-1">' +
				'<i class="fa-solid fa-xmark"></i></button>' +
		'</div>' +
		'<div class="prv-surface">' +
			'<div class="spw spw-embed" data-role="piano-window">' +
				'<div class="spw-body">' +
					'<div class="spw-toolbar">' +
						'<button class="spw-btn" type="button" data-act="tool-draw" data-tool="draw"' +
							' tabindex="-1"><i class="fa-solid fa-pencil"></i></button>' +
						'<button class="spw-btn" type="button" data-act="tool-erase" data-tool="erase"' +
							' tabindex="-1"><i class="fa-solid fa-eraser"></i></button>' +
						'<button class="spw-btn" type="button" data-act="tool-select" data-tool="select"' +
							' tabindex="-1"><i class="fa-solid fa-arrow-pointer"></i></button>' +
						'<span class="spw-sep"></span>' +
						'<button class="spw-btn spw-grid" type="button" data-act="grid" tabindex="-1">' +
							'<span data-role="grid-label"></span></button>' +
						'<span class="spw-sep"></span>' +
						'<button class="spw-btn" type="button" data-act="rowh-out" tabindex="-1">' +
							'<i class="fa-solid fa-minus"></i></button>' +
						'<button class="spw-btn" type="button" data-act="rowh-in" tabindex="-1">' +
							'<i class="fa-solid fa-plus"></i></button>' +
						'<span class="spw-spacer"></span>' +
					'</div>' +
					'<div class="spw-stage" data-role="stage">' +
						'<canvas data-role="canvas" tabindex="0"></canvas></div>' +
					'<div class="spw-vel" data-role="vel">' +
						'<canvas data-role="velcanvas"></canvas></div>' +
				'</div>' +
			'</div>' +
		'</div>';
	parent.appendChild(rootElement);
	const view: PianoChromeElements = {
		root: rootElement,
		title: requireElement<HTMLElement>(rootElement, '[data-role="title"]'),
		scopeButtons: [...rootElement.querySelectorAll<HTMLButtonElement>('[data-scope]')],
		segmentSlot: requireElement<HTMLElement>(rootElement, '[data-role="segment-slot"]'),
		trackSlot: requireElement<HTMLElement>(rootElement, '[data-role="track-slot"]'),
		instrumentSlot: requireElement<HTMLElement>(rootElement, '[data-role="instrument-slot"]'),
		filter: requireElement<HTMLButtonElement>(rootElement, '[data-act="only-current"]'),
		stage: requireElement<HTMLDivElement>(rootElement, '[data-role="stage"]'),
		vel: requireElement<HTMLDivElement>(rootElement, '[data-role="vel"]'),
		canvas: requireElement<HTMLCanvasElement>(rootElement, '[data-role="canvas"]'),
		velCanvas: requireElement<HTMLCanvasElement>(rootElement, '[data-role="velcanvas"]'),
		gridLabel: requireElement<HTMLElement>(rootElement, '[data-role="grid-label"]'),
		toolButtons: [...rootElement.querySelectorAll<HTMLButtonElement>('[data-tool]')],
	};
	view.title.textContent = labels.title;
	const back = requireElement<HTMLButtonElement>(rootElement, '[data-act="back"]');
	const close = requireElement<HTMLButtonElement>(rootElement, '[data-act="close"]');
	const grid = requireElement<HTMLButtonElement>(rootElement, '[data-act="grid"]');
	const rowOut = requireElement<HTMLButtonElement>(rootElement, '[data-act="rowh-out"]');
	const rowIn = requireElement<HTMLButtonElement>(rootElement, '[data-act="rowh-in"]');
	labelButton(back, labels.back);
	labelButton(close, labels.close);
	labelButton(grid, labels.grid[0]);
	labelButton(rowOut, labels.rowShorter);
	labelButton(rowIn, labels.rowTaller);
	labelButton(view.filter, labels.onlyCurrent);
	const scopeLabels = [labels.songScope, labels.segmentScope];
	view.scopeButtons.forEach((button, index) => {
		button.textContent = scopeLabels[index] ?? '';
	});
	labelButton(requireElement<HTMLButtonElement>(rootElement, '[data-act="tool-draw"]'), labels.draw);
	labelButton(requireElement<HTMLButtonElement>(rootElement, '[data-act="tool-erase"]'), labels.erase);
	labelButton(requireElement<HTMLButtonElement>(rootElement, '[data-act="tool-select"]'), labels.select);
	return view;
}

/** Highlights the toolbar button matching the active pointer tool. */
export function syncToolButtons(elements: PianoChromeElements, tool: PianoWindowTool): void {
	for (const button of elements.toolButtons) button.classList.toggle('active', button.dataset.tool === tool);
}

/** Writes the active scope tab, and disables the segment tab when the view has no segment. */
export function syncScopeTabs(
	elements: PianoChromeElements,
	scope: PianoWindowScope,
	canSegment: boolean,
): void {
	for (const button of elements.scopeButtons) {
		const tab = button.dataset.scope === 'segment' ? 'segment' : 'song';
		button.classList.toggle('active', tab === scope);
		button.setAttribute('aria-selected', tab === scope ? 'true' : 'false');
		if (tab === 'segment') button.disabled = !canSegment;
	}
}

/** Repaints the filter button from the only-current state and the label it should carry. */
export function syncFilterButton(
	elements: PianoChromeElements,
	onlyCurrent: boolean,
	onlyLabel: string,
	allLabel: string,
): void {
	elements.filter.classList.toggle('active', onlyCurrent);
	elements.filter.setAttribute('aria-pressed', onlyCurrent ? 'true' : 'false');
	const label = onlyCurrent ? onlyLabel : allLabel;
	elements.filter.title = label;
	elements.filter.setAttribute('aria-label', label);
}

/** Writes the grid snap label. */
export function syncGridLabel(elements: PianoChromeElements, index: number, grid: readonly string[]): void {
	elements.gridLabel.textContent = grid[index] ?? grid[0];
}

/** A `.cdd-*` dropdown: the legacy visual language without importing its DOM helper. */
export function createChoicePicker(
	parent: HTMLElement,
	title: string,
	onSelect: (value: number) => void,
): ChoicePicker {
	const wrap = document.createElement('div');
	wrap.className = 'cdd-wrap';
	const trigger = document.createElement('div');
	trigger.className = 'cdd-trigger';
	trigger.tabIndex = -1;
	trigger.title = title;
	trigger.setAttribute('role', 'button');
	trigger.innerHTML = '<span class="cdd-label"></span><span class="cdd-arrow"></span>';
	wrap.appendChild(trigger);
	parent.appendChild(wrap);
	const label = requireElement<HTMLElement>(trigger, '.cdd-label');

	let choices: readonly PianoWindowChoice[] = [];
	let value = 0;
	let list: HTMLDivElement | null = null;
	let open = false;

	function currentChoice(): PianoWindowChoice | null {
		return choices.find((choice) => choice.value === value) ?? null;
	}

	function updateLabel(): void {
		const choice = currentChoice();
		label.textContent = choice ? choice.label : '';
		trigger.dataset.value = String(value);
	}

	function rebuild(): void {
		if (!list) return;
		list.innerHTML = '';
		for (const choice of choices) {
			const item = document.createElement('div');
			item.className = 'cdd-option';
			if (choice.value === value) item.classList.add('cdd-selected');
			if (choice.icon) {
				const icon = document.createElement('img');
				icon.className = 'pw-picker-icon';
				icon.src = choice.icon;
				icon.alt = '';
				item.appendChild(icon);
			}
			const text = document.createElement('span');
			text.textContent = choice.label;
			item.appendChild(text);
			item.addEventListener('click', (event) => {
				event.stopPropagation();
				setValue(choice.value);
				close();
				onSelect(choice.value);
			});
			list.appendChild(item);
		}
	}

	function positionList(): void {
		if (!list) return;
		const bounds = trigger.getBoundingClientRect();
		list.style.minWidth = `${Math.min(240, Math.max(60, bounds.width))}px`;
		list.style.left = `${bounds.left}px`;
		list.style.top = `${bounds.bottom + 2}px`;
		const height = list.offsetHeight;
		if (bounds.bottom + height + 4 > window.innerHeight) {
			list.style.top = `${Math.max(4, bounds.top - height - 2)}px`;
		}
		if (bounds.left + list.offsetWidth > window.innerWidth - 4) {
			list.style.left = `${Math.max(4, window.innerWidth - list.offsetWidth - 4)}px`;
		}
	}

	function openList(): void {
		if (open) return;
		for (const closer of [...pickerClosers]) closer();
		list = document.createElement('div');
		list.className = 'cdd-list cdd-visible';
		list.style.position = 'fixed';
		list.style.zIndex = '100420';
		document.body.appendChild(list);
		open = true;
		trigger.classList.add('cdd-open');
		rebuild();
		positionList();
		pickerClosers.add(close);
	}

	function close(): void {
		if (!open) return;
		open = false;
		trigger.classList.remove('cdd-open');
		list?.remove();
		list = null;
		pickerClosers.delete(close);
	}

	function setValue(next: number): void {
		value = next;
		updateLabel();
	}

	function onDocumentClick(event: MouseEvent): void {
		if (!open) return;
		const target = event.target instanceof Node ? event.target : null;
		if (!target) return;
		if (wrap.contains(target) || (list && list.contains(target))) return;
		close();
	}

	trigger.addEventListener('click', (event) => {
		event.stopPropagation();
		if (open) close();
		else openList();
	});
	document.addEventListener('click', onDocumentClick, true);

	updateLabel();

	return {
		setOptions(next) {
			choices = next;
			if (open) rebuild();
			updateLabel();
		},
		setValue,
		setVisible(visible) {
			wrap.style.display = visible ? '' : 'none';
		},
		dispose() {
			close();
			document.removeEventListener('click', onDocumentClick, true);
			wrap.remove();
		},
	};
}

/** Writes a label into a chrome button's tooltip and accessible name. */
function labelButton(button: HTMLButtonElement, label: string): void {
	button.title = label;
	button.setAttribute('aria-label', label);
}

/** Queries an element the chrome cannot work without. */
function requireElement<T extends Element>(root: ParentNode, selector: string): T {
	const node = root.querySelector<T>(selector);
	if (!node) throw new Error(`piano view is missing ${selector}`);
	return node;
}
