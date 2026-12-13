/**
 * The note grid: what the pointer hits, what is selected, what a tool writes there, and the
 * ambient state every gesture module reads.
 *
 * `notes.ts` owns the note array and the selected set once it is mounted; until then this module
 * keeps the same operations in its own fallbacks, so a roll that runs without it still selects,
 * deletes, adds and places. Nothing here keeps a document of its own: the array and the selection
 * are the roll's, and every gesture reaches them through these lookups.
 *
 * The ambient half is what a canvas cannot derive from the roll — the injected assist config, canvas
 * coordinates, the lane under the pointer, the host globals and the HTML overlay helpers. It sits at
 * the bottom of the graph so the pointer pass and the track panel can both read it without a cycle.
 */

import type { Roll, RollNote } from './roll';

// ============ 意图形状 ============
/** 一次音符移动: 目标格而不是增量, 因为多个音符的增量相同时各自的目标仍可能被边界钳制. */
export type NoteMove = { id: string; tick: number; layer: number };

/** 一个待新建的音符 (延音组/画笔一次落多个格时使用). */
export type NewNote = {
	tick: number;
	layer: number;
	instrument: number;
	key: number;
	velocity: number;
	pan: number;
	pitch: number;
};

// ============ 瞬时状态形状 ============
/** 选择框: 网格坐标 (tick/layer), 滚动时锚定在格子上而不随视口漂移. */
export type MarqueeRect = { tick1: number; layer1: number; tick2: number; layer2: number };

type TrackPanelHitType =
	| 'delete'
	| 'selectall'
	| 'mute'
	| 'volume'
	| 'drag'
	| 'more'
	| 'name'
	| 'lyric-delete'
	| 'lyric-drag'
	| 'lyric-name'
	| 'audio-delete'
	| 'audio-drag'
	| 'audio-name'
	| 'addentry';

/** 音轨信息栏命中: `layer` 对歌词/音频行用 legacy 的负偏移编码. */
export type TrackPanelHit = { layer: number; type: TrackPanelHitType; lane?: number };

export type PanelHover = { layer: number; type: TrackPanelHitType };

/** 音轨拖拽排序的轨道类型: NBS 轨道在轨道行内排序, 歌词/音频按 after 插入. */
export type TrackDragKind = 'track' | 'lyric' | 'audio';

// ============ 覆盖层 ============
/** 本层使用的 HTML 覆盖层: 外壳没有提供时对应菜单不绘制. */
export const ROLL_OVERLAY_IDS = {
	contextMenu: 'context-menu',
	trackMoreMenu: 'track-more-menu',
} as const;

/** 关掉一个菜单覆盖层; 同时收起它的外部点击监听. */
let overlayOutsideHandler: ((event: Event) => void) | null = null;

export function closeOverlay(menu: HTMLElement): void {
	menu.style.display = 'none';
	menu.textContent = '';
	removeOverlayOutsideHandler();
}

/** 收起所有由本层打开的菜单 (卸载事件时调用, 避免监听残留). */
export function closeRollOverlays(): void {
	removeOverlayOutsideHandler();
	for (const id of Object.values(ROLL_OVERLAY_IDS)) {
		const overlay = document.getElementById(id);
		if (!overlay) continue;
		overlay.style.display = 'none';
		overlay.textContent = '';
	}
}

function removeOverlayOutsideHandler(): void {
	if (!overlayOutsideHandler) return;
	document.removeEventListener('mousedown', overlayOutsideHandler, true);
	document.removeEventListener('touchstart', overlayOutsideHandler, true);
	overlayOutsideHandler = null;
}

/** 点击覆盖层外部时关闭它 (延迟挂载, 避免打开它的那一次按下立刻把它关掉). */
export function closeOverlayOnOutsidePress(menu: HTMLElement): void {
	removeOverlayOutsideHandler();
	const handler = (event: Event): void => {
		if (event.target instanceof Node && menu.contains(event.target)) return;
		closeOverlay(menu);
	};
	overlayOutsideHandler = handler;
	window.setTimeout(() => {
		if (overlayOutsideHandler !== handler) return;
		document.addEventListener('mousedown', handler, true);
		document.addEventListener('touchstart', handler, true);
	}, 50);
}

// ============ 宿主全局 (可选) ============
/** 宿主可能提供的两个全局: 文案翻译与弹出层定位. 缺失时按原样工作. */
interface HostGlobals {
	WebNBSI18n?: { translate?: (text: string) => string };
	WebNBSPositionFlyout?: (element: HTMLElement, anchor: { left: number; right: number; top: number; bottom: number }) => void;
}

export function translate(text: string): string {
	const translator = (globalThis as HostGlobals).WebNBSI18n?.translate;
	return translator ? translator(text) : text;
}

export function positionFlyout(element: HTMLElement, clientX: number, clientY: number): void {
	const anchor = { left: clientX, right: clientX, top: clientY, bottom: clientY };
	(globalThis as HostGlobals).WebNBSPositionFlyout?.(element, anchor);
}

export function escapeHTML(text: string): string {
	const holder = document.createElement('div');
	holder.textContent = text;
	return holder.innerHTML;
}

// ============ 创作辅助配置 ============
/** 创作辅助配置里本层读取的字段 (与 legacy 的 assistConfig 同名同义). */
export type AssistConfig = {
	brush?: {
		mode?: string;
		normal?: { velocity?: number };
		sustain?: {
			length?: number;
			gap?: number;
			overlap?: string;
			fade?: boolean;
			minVel?: number;
			ease?: string;
			volumeMode?: string;
			preview?: boolean;
		};
	};
	eraser?: {
		mode?: string;
		area?: { radius?: number; shape?: string };
		chain?: { limit?: number; sim?: { instrument?: boolean; key?: boolean; velocity?: boolean } };
	};
};

/** 应用层注入的创作辅助配置: 实例未单独设置时, 本层读取这份共享配置. */
let sharedAssistConfig: AssistConfig | null = null;
/** 已挂事件的卷帘: 配置变化时清掉旧的延音悬停预览并重绘. */
const assistRolls = new Set<Roll>();

/**
 * 注入创作辅助配置 (由 app/store/assist.ts 调用).
 *
 * 引擎不读 localStorage, 也不认识信号; 应用层把配置交进来, 放置/清除手势在每次执行时读取.
 */
export function setAssistEngineConfig(config: unknown): void {
	sharedAssistConfig = config && typeof config === 'object' ? config as AssistConfig : null;
	// 长度/预览开关变化后旧预览可能已经失真; 下一次移动前先清掉.
	for (const roll of assistRolls) {
		roll._hoverSustainCells = null;
		roll._fullRedrawNeeded = true;
		roll.requestRender();
	}
}

/** 事件挂载时登记卷帘, 配置变化才找得到它. */
export function registerAssistRoll(roll: Roll): void {
	assistRolls.add(roll);
}

/** 实例自带的配置优先, 否则读应用层注入的那一份. */
function assistOf(roll: Roll): AssistConfig {
	const config = roll.assistConfig ?? sharedAssistConfig;
	return config && typeof config === 'object' ? config as AssistConfig : {};
}

export function brushConfig(roll: Roll): AssistConfig['brush'] | null {
	return assistOf(roll).brush ?? null;
}

export function eraserConfig(roll: Roll): AssistConfig['eraser'] | null {
	return assistOf(roll).eraser ?? null;
}

// ============ 坐标与模式 ============
export function pointOf(roll: Roll, event: { clientX: number; clientY: number }): { x: number; y: number } {
	const rect = roll.canvas.getBoundingClientRect();
	return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

/** 指针 id: MouseEvent 上没有这个字段, 但 pointer 事件驱动的 mousedown/up 会带上. */
export function pointerIdOf(event: MouseEvent): number | undefined {
	const pointerId = (event as Partial<PointerEvent>).pointerId;
	return typeof pointerId === 'number' ? pointerId : undefined;
}

/** 只读模式: 宿主声明或本层标记任一为真. */
export function isReadOnlyMode(roll: Roll): boolean {
	if (roll.readOnly) return true;
	return !!roll._intents?.isReadOnly?.();
}

/** 指针所在的行是歌词/音频轨道时返回它, 否则 null. */
export function laneAt(roll: Roll, y: number): { kind: 'lyric' | 'audio'; lane: number } | null {
	const lyric = roll._lyricLaneAtY(y);
	if (lyric >= 0) return { kind: 'lyric', lane: lyric };
	const audio = roll._audioLaneAtY(y);
	if (audio >= 0) return { kind: 'audio', lane: audio };
	return null;
}

export function isTouchLike(): boolean {
	return !!(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	const parsed = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.max(min, Math.min(max, Math.round(parsed)));
}

// ============ 音符查询 ============
/**
 * 音符数组与选区归 `notes.ts` 所有.
 *
 * 该文件挂上来时本层通过它读写 (一处拥有, 一处修改); 未挂载时退回同语义的本地实现, 所以单独
 * 编译/单独挂载本层仍然可用.
 */
interface NoteHost {
	_getNoteAt?(x: number, y: number): RollNote | null;
	_findNoteById?(id: string): number;
	addNote?(draft: NewNote): RollNote;
	removeNotesByIds?(ids: readonly string[]): void;
	_selectNote?(note: RollNote | null | undefined, additive: boolean): void;
	_toggleSelection?(note: RollNote): void;
	_clearSelection?(): void;
	selectNotesInLayer?(layer: number, additive: boolean): void;
	getSelectedKey?(): number | undefined;
}

function noteHost(roll: Roll): NoteHost {
	return roll as unknown as NoteHost;
}

/** 指针下的音符 (后画的在上, 因此从后往前找); 命中区是音符实际绘制的格子. */
export function noteAt(roll: Roll, x: number, y: number): RollNote | null {
	const host = noteHost(roll);
	if (host._getNoteAt) return host._getNoteAt(x, y);
	const cellW = roll._cfg.cellW * roll._zoomX();
	const cellH = roll._cfg.cellH * roll._zoomY();
	for (let i = roll.notes.length - 1; i >= 0; i--) {
		const note = roll.notes[i];
		const nx = roll._tickToScreen(note.tick);
		const ny = roll._layerBaseY(note.layer);
		if (x >= nx && x < nx + cellW && y >= ny && y < ny + cellH) return note;
	}
	return null;
}

/** 音符在数组中的下标 (-1 表示已不存在). */
export function indexOfNote(roll: Roll, id: string): number {
	const host = noteHost(roll);
	if (host._findNoteById) return host._findNoteById(id);
	for (let i = 0; i < roll.notes.length; i++) {
		if (roll.notes[i].id === id) return i;
	}
	return -1;
}

export function selectionCount(roll: Roll): number {
	return Object.keys(roll.selectedNotes).length;
}

export function selectedIds(roll: Roll): string[] {
	return Object.keys(roll.selectedNotes);
}

export function selectedNotesOf(roll: Roll): RollNote[] {
	const result: RollNote[] = [];
	for (const note of roll.notes) {
		if (note.id && roll.selectedNotes[note.id]) result.push(note);
	}
	return result;
}

/** 当前选中的音高 (-1 表示未选, 放置时回退为层号). */
export function selectedKey(roll: Roll): number {
	const host = noteHost(roll);
	const fromHost = host.getSelectedKey?.();
	if (typeof fromHost === 'number') return fromHost;
	const value = (roll as unknown as { _selectedKey?: number | null })._selectedKey;
	return typeof value === 'number' ? value : -1;
}

// ============ 选择 ============
/** 替换选择 (additive=false) 或加选一个音符. */
export function selectNote(roll: Roll, note: RollNote, additive: boolean): void {
	const host = noteHost(roll);
	if (host._selectNote) {
		host._selectNote(note, additive);
	} else {
		if (!additive) roll.selectedNotes = {};
		if (note.id) roll.selectedNotes[note.id] = true;
	}
	notifySelection(roll, additive);
}

/** 反选一个音符. */
export function toggleSelection(roll: Roll, note: RollNote): void {
	const host = noteHost(roll);
	if (host._toggleSelection) {
		host._toggleSelection(note);
	} else {
		if (!note.id) return;
		if (roll.selectedNotes[note.id]) delete roll.selectedNotes[note.id];
		else roll.selectedNotes[note.id] = true;
	}
	notifySelection(roll, true);
}

export function clearSelection(roll: Roll): void {
	const host = noteHost(roll);
	if (host._clearSelection) host._clearSelection();
	else roll.selectedNotes = {};
	notifySelection(roll, false);
}

/** 选中某一层的全部音符 (面板全选按钮). */
export function selectNotesInLayer(roll: Roll, layer: number, additive: boolean): void {
	const host = noteHost(roll);
	if (host.selectNotesInLayer) {
		host.selectNotesInLayer(layer, additive);
	} else {
		if (!additive) roll.selectedNotes = {};
		for (const note of roll.notes) {
			if (note.layer === layer && note.id) roll.selectedNotes[note.id] = true;
		}
		roll._fullRedrawNeeded = true;
		roll.render();
	}
	notifySelection(roll, additive);
}

/** 选区变化: 通知应用层, 并把选中 id 作为意图上报. */
export function notifySelection(roll: Roll, additive: boolean): void {
	const notes = selectedNotesOf(roll);
	roll._intents?.onSelectionChanged?.(notes);
	roll._intents?.onSelect?.(selectedIds(roll), additive);
}

/** 通用选轨: 点一行切换一行, 高亮最后选中的那一行. */
export function toggleTrackSelect(roll: Roll, layer: number): void {
	if (layer < 0 || layer >= roll.trackCount) return;
	const list = roll._trackSelectMode ? roll.compressionSelectedLayers : roll.performanceSelectedLayers;
	const index = list.indexOf(layer);
	if (index >= 0) list.splice(index, 1);
	else list.push(layer);
	roll._highlightLayer = list.length > 0 ? list[list.length - 1] : -1;
	roll.render();
	if (roll._trackSelectMode) roll._intents?.onTrackSelectChanged?.(list.slice());
	else roll._intents?.onPerformanceLayersChanged?.(roll.performanceSelectedLayers);
}

// ============ 音符增删 ============
/** 按 id 删除音符, 并同步选中集与索引. */
export function removeNotesByIds(roll: Roll, ids: string[]): void {
	if (ids.length === 0) {
		roll._fullRedrawNeeded = true;
		roll.render();
		return;
	}
	// 删除是权威编辑: 先上报意图, 再落到自身状态, 应用层与画面不会看到两种顺序
	roll._intents?.onDeleteNotes(ids);
	const host = noteHost(roll);
	if (host.removeNotesByIds) {
		host.removeNotesByIds(ids);
		return;
	}
	const removing: Record<string, boolean> = {};
	for (const id of ids) removing[id] = true;
	roll.notes = roll.notes.filter((note) => !note.id || !removing[note.id]);
	for (const id of ids) delete roll.selectedNotes[id];
	roll._markNoteIndexDirty();
	roll._fullRedrawNeeded = true;
	roll.render();
}

/** 删掉某一格上的音符 (放置前清位, 保证一格只有一个音符). */
function removeNoteAtPos(roll: Roll, tick: number, layer: number): void {
	for (let i = roll.notes.length - 1; i >= 0; i--) {
		if (roll.notes[i].tick === tick && roll.notes[i].layer === layer) {
			roll.notes.splice(i, 1);
			roll._markNoteIndexDirty();
			return;
		}
	}
}

/** 把音符写进自身状态 (无意图/应用层不回写时的落地路径). */
export function addNoteLocal(roll: Roll, note: NewNote): RollNote {
	const host = noteHost(roll);
	if (host.addNote) return host.addNote(note);
	removeNoteAtPos(roll, note.tick, note.layer);
	const stored: RollNote = {
		id: roll._nextId(),
		tick: note.tick,
		layer: note.layer,
		instrument: note.instrument,
		key: note.key,
		velocity: note.velocity,
		pan: note.pan,
		pitch: note.pitch,
	};
	roll.notes.push(stored);
	roll._markNoteIndexDirty();
	roll._fullRedrawNeeded = true;
	roll.render();
	return stored;
}

// ============ 放置 ============
/**
 * 在指定屏幕坐标放置一个音符 (默认工具单击空白格).
 *
 * 只选中一个音符时以它为模板: 乐器与音高跟着它走, 这样连续画同一乐器的音符不必每次重选.
 */
export function placeNoteAt(roll: Roll, x: number, y: number): void {
	const tick = roll._screenToTick(x);
	const layer = roll._screenToLayer(y);
	if (tick < 0 || layer < 0 || layer >= roll.trackCount) return;
	const brush = brushConfig(roll);
	if (brush && brush.mode === 'sustain') {
		// 延音放置: 默认工具单击同样触发 (内部按配置处理覆盖/缩小/跳过)
		placeBrushNote(roll, tick, layer, templateKey(roll), true);
		return;
	}
	if (noteAt(roll, x, y)) return;
	const template = selectionTemplate(roll);
	const pianoKey = template ? template.key : selectedKey(roll);
	const useKey = pianoKey >= 0 ? pianoKey : layer;
	const note: NewNote = {
		tick: tick,
		layer: layer,
		instrument: template ? template.instrument : roll.currentInstrument,
		key: useKey,
		velocity: placeVelocity(roll),
		pan: 50,
		pitch: 0,
	};
	if (roll._intents) {
		// 普通放置也走整组入口: 音高/乐器/音量由本层算好, 应用层一次提交并记一个撤销点.
		if (roll._intents.onAddNotes) roll._intents.onAddNotes([note]);
		else roll._intents.onAddNote(tick, layer, useKey);
		return;
	}
	addNoteLocal(roll, note);
}

/** 统一放置入口: 按配置走普通放置或延音放置. */
export function placeBrushNote(roll: Roll, tick: number, layer: number, key: number, isStart: boolean): void {
	const brush = brushConfig(roll);
	if (brush && brush.mode === 'sustain') {
		placeSustainAt(roll, tick, layer, isStart);
		return;
	}
	const template = selectionTemplate(roll);
	const note: NewNote = {
		tick: tick,
		layer: layer,
		instrument: template ? template.instrument : roll.currentInstrument,
		key: template ? template.key : key,
		velocity: placeVelocity(roll),
		pan: 50,
		pitch: 0,
	};
	if (isStart && roll._intents) {
		if (roll._intents.onAddNotes) roll._intents.onAddNotes([note]);
		else roll._intents.onAddNote(note.tick, note.layer, note.key);
		return;
	}
	addNoteLocal(roll, note);
	roll._intents?.onNotesChanged?.([]);
}

/** 只选中一个音符时返回它, 用作后续放置的乐器与音高模板. */
function selectionTemplate(roll: Roll): RollNote | null {
	if (roll.segmentsEditMode) return null;
	const ids = Object.keys(roll.selectedNotes);
	if (ids.length !== 1) return null;
	const index = indexOfNote(roll, ids[0]);
	return index >= 0 ? roll.notes[index] : null;
}

/** 延音播放时的音高 (选中音符的 key, 否则层号). */
function templateKey(roll: Roll): number {
	const template = selectionTemplate(roll);
	if (template) return template.key;
	const key = selectedKey(roll);
	return key >= 0 ? key : 0;
}

/** 普通放置的音量 (默认 100). */
function placeVelocity(roll: Roll): number {
	const normal = brushConfig(roll)?.normal;
	if (!normal) return 100;
	return clampInt(normal.velocity, 1, 100, 100);
}

// ============ 延音放置 ============
/** 延音组布局: 按长度/间距/重叠策略算出实际要放的格数; 整组放弃时返回 null. */
function sustainPlan(roll: Roll, tick: number, layer: number): { startTick: number; layer: number; count: number; mode: string } | null {
	const sustain = brushConfig(roll)?.sustain ?? {};
	const length = clampInt(sustain.length, 0, 64, 5);
	const mode = sustain.overlap === 'shrink' || sustain.overlap === 'skip' ? sustain.overlap : 'overwrite';
	const gap = clampInt(sustain.gap, 0, 64, 0);
	// 禁止覆盖: 首格被占用则整组不放置
	if (mode === 'skip' && roll._noteAtCell(tick, layer)) return null;
	let count = length;
	// 缩小长度: 遇到障碍提前收尾
	if (mode === 'shrink') {
		let effective: number | null = null;
		for (let i = 0; i <= length; i++) {
			if (!roll._noteAtCell(tick + i, layer)) continue;
			effective = i - 1 - gap;
			break;
		}
		if (effective === null) effective = length;
		if (effective < 0) return null;
		count = Math.min(length, effective);
	}
	// 曲长上限截断
	if (roll.totalTicks > 0) count = Math.max(0, Math.min(count, Math.floor(roll.totalTicks - tick - 1)));
	return { startTick: tick, layer: layer, count: count, mode: mode };
}

/** 生成延音组音符 (首音符 + count 个延音音符), 音量按配置的淡出曲线. */
function sustainGroup(roll: Roll, tick: number, layer: number, key: number): NewNote[] | null {
	const plan = sustainPlan(roll, tick, layer);
	if (!plan) return null;
	const sustain = brushConfig(roll)?.sustain ?? {};
	const startVel = placeVelocity(roll);
	const velocities = sustainVelocities(roll, plan.count, startVel, !!sustain.fade,
		clampInt(sustain.minVel, 1, 100, 10), sustain.ease || 'linear', sustain.volumeMode);
	const group: NewNote[] = [];
	for (let i = 0; i <= plan.count; i++) {
		const cellTick = plan.startTick + i;
		// skip 模式: 已有音符的格子跳过 (不放置, 不替换)
		if (plan.mode === 'skip' && roll._noteAtCell(cellTick, plan.layer)) continue;
		group.push({
			tick: cellTick,
			layer: plan.layer,
			instrument: roll.currentInstrument,
			key: key,
			velocity: velocities[i],
			pan: 50,
			pitch: 0,
		});
	}
	return group;
}

/** 延音组的逐格音量: off 恒定 / custom 按缓动曲线淡出 / timbre 交给应用层的音色包络. */
function sustainVelocities(
	roll: Roll,
	count: number,
	startVel: number,
	fade: boolean,
	minVel: number,
	ease: string,
	volumeMode: string | undefined,
): number[] {
	const velocities = [startVel];
	const mode = volumeMode === 'off' || volumeMode === 'custom' || volumeMode === 'timbre'
		? volumeMode
		: fade ? 'custom' : 'off';
	// 1 tick 的毫秒数 (NBS tempo 单位: tick/秒)
	const tempo = Math.max(1, roll._intents?.ticksPerSecond?.() ?? 20);
	const msPerTick = 1000 / tempo;
	for (let i = 1; i <= count; i++) {
		if (mode === 'timbre') {
			velocities.push(clampInt(Math.round(roll._intents?.sustainVelocity?.(
				roll.currentInstrument, startVel, i * msPerTick,
			) ?? startVel), 1, 100, startVel));
			continue;
		}
		if (mode !== 'custom') {
			velocities.push(startVel);
			continue;
		}
		const p = i / count;
		const value = Math.round(startVel - (startVel - minVel) * easeAt(ease, p));
		velocities.push(clampInt(value, 1, 100, 100));
	}
	return velocities;
}

function easeAt(ease: string, p: number): number {
	if (ease === 'easeIn') return p * p;
	if (ease === 'easeOut') return 1 - (1 - p) * (1 - p);
	if (ease === 'quadIn') return p * p * p;
	if (ease === 'quadOut') return 1 - Math.pow(1 - p, 3);
	return p;
}

/** 在指定格放置一组延音. */
function placeSustainAt(roll: Roll, tick: number, layer: number, isStart: boolean): void {
	const keyValue = selectedKey(roll);
	const key = keyValue >= 0 ? keyValue : layer;
	const group = sustainGroup(roll, tick, layer, key);
	if (!group || group.length === 0) return;
	if (isStart && roll._intents?.onAddNotes) {
		roll._intents.onAddNotes(group);
	} else if (isStart && roll._intents) {
		for (const note of group) roll._intents.onAddNote(note.tick, note.layer, note.key);
	} else {
		for (const note of group) addNoteLocal(roll, note);
		roll._intents?.onNotesChanged?.([]);
	}
	// 试听提示音: 仅一笔手势的首音符触发
	if (isStart && !roll._intents?.onAddNotes) {
		roll._intents?.onNotePreview?.(group[0].instrument, group[0].key);
	}
}

/** 悬停预览: 与放置完全一致的位置集合 (不落库). */
function computeSustainPreview(roll: Roll, tick: number, layer: number): { tick: number; layer: number; velocity: number }[] | null {
	const plan = sustainPlan(roll, tick, layer);
	if (!plan) return null;
	const sustain = brushConfig(roll)?.sustain ?? {};
	const velocities = sustainVelocities(roll, plan.count, placeVelocity(roll), !!sustain.fade,
		clampInt(sustain.minVel, 1, 100, 10), sustain.ease || 'linear', sustain.volumeMode);
	const cells: { tick: number; layer: number; velocity: number }[] = [];
	for (let i = 0; i <= plan.count; i++) {
		const cellTick = plan.startTick + i;
		if (plan.mode === 'skip' && roll._noteAtCell(cellTick, plan.layer)) continue;
		cells.push({ tick: cellTick, layer: plan.layer, velocity: velocities[i] });
	}
	return cells;
}

/** 悬停时更新延音预览 (只在变化时重绘). */
export function updateSustainPreview(roll: Roll, x: number, y: number): void {
	const brush = brushConfig(roll);
	const wanted = !!brush && brush.mode === 'sustain' && brush.sustain?.preview !== false
		&& (roll.currentTool === 'brush' || roll.currentTool === 'default');
	let next: { tick: number; layer: number; velocity: number }[] | null = null;
	if (wanted && x >= roll._currentPanelWidth && y >= roll._cfg.timelineHeight) {
		const tick = roll._screenToTick(x);
		const layer = roll._screenToLayer(y);
		if (tick >= 0 && layer >= 0 && layer < roll.trackCount) next = computeSustainPreview(roll, tick, layer);
	}
	const previous = roll._hoverSustainCells;
	if (!changedSustainPreview(previous, next)) return;
	roll._hoverSustainCells = next;
	roll._fullRedrawNeeded = true;
	roll.requestRender();
}

function changedSustainPreview(
	previous: { tick: number; layer: number }[] | null,
	next: { tick: number; layer: number }[] | null,
): boolean {
	if (!previous !== !next) return true;
	if (!previous || !next) return false;
	if (previous.length !== next.length) return true;
	for (let i = 0; i < previous.length; i++) {
		if (previous[i].tick !== next[i].tick || previous[i].layer !== next[i].layer) return true;
	}
	return false;
}

// ============ 橡皮 ============
/**
 * 中键扫除的握手: 命中音符时接管中键并记一次撤销点, 返回是否接管.
 *
 * 只在编辑区生效; 片段模式、只读模式与时间栏/轨道栏上中键仍是平移.
 */
export function middleEraseStart(roll: Roll, x: number, y: number): boolean {
	if (roll.segmentsEditMode || isReadOnlyMode(roll)) return false;
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return false;
	if (!noteAt(roll, x, y)) return false;
	roll._intents?.onEditStart?.();
	roll._isErasing = true;
	roll._erasedNoteIds = {};
	middleEraseAt(roll, x, y);
	return true;
}

/** 中键扫过的单格: 有音符就删, 同一手势内不重复删同一个. */
export function middleEraseAt(roll: Roll, x: number, y: number): void {
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return;
	const hit = noteAt(roll, x, y);
	if (!hit?.id || roll._erasedNoteIds[hit.id]) return;
	roll._erasedNoteIds[hit.id] = true;
	removeNotesByIds(roll, [hit.id]);
	roll._intents?.onNotesChanged?.([]);
}

/** 橡皮: 单格 / 连续 / 区域三种模式 (配置来自创作辅助). */
export function eraseAt(roll: Roll, x: number, y: number): void {
	if (x < roll._currentPanelWidth || y < roll._cfg.timelineHeight) return;
	const config = eraserConfig(roll);
	const mode = config ? config.mode : 'single';
	if (mode === 'single') {
		const hit = noteAt(roll, x, y);
		if (!hit?.id) return;
		removeNotesByIds(roll, [hit.id]);
		roll._intents?.onNotesChanged?.([]);
		return;
	}
	if (mode === 'chain') {
		const hit = noteAt(roll, x, y);
		if (!hit?.id) return;
		const chain = collectChainNotes(roll, hit);
		removeNotesByIds(roll, chain);
		roll._intents?.onNotesChanged?.([]);
		return;
	}
	// 区域清除
	const cx = roll._screenToTick(x);
	const cy = roll._screenToLayer(y);
	if (cy < 0 || cy >= roll.trackCount) return;
	const radius = clampInt(config?.area?.radius, 0, 32, 3);
	const square = config?.area?.shape === 'square';
	const ids: string[] = [];
	for (const note of roll.notes) {
		if (!note.id) continue;
		const dx = note.tick - cx;
		const dy = note.layer - cy;
		const inRange = square
			? Math.abs(dx) <= radius && Math.abs(dy) <= radius
			: dx * dx + dy * dy <= radius * radius;
		if (inRange) ids.push(note.id);
	}
	if (ids.length === 0) return;
	removeNotesByIds(roll, ids);
	roll._intents?.onNotesChanged?.([]);
}

/** 连续清除: 从命中音符 8 方向扩散, 只收下满足同类判定的邻居. */
function collectChainNotes(roll: Roll, start: RollNote): string[] {
	const chain = eraserConfig(roll)?.chain ?? {};
	const sim = chain.sim ?? {};
	const limit = clampInt(chain.limit, 1, 1024, 64);
	const wantInstrument = !!sim.instrument;
	const wantKey = !!sim.key;
	const wantVelocity = !!sim.velocity;
	// (tick_layer) → note 索引, 邻居查找才是 O(1)
	const cells: Record<string, RollNote> = {};
	for (const note of roll.notes) cells[note.tick + '_' + note.layer] = note;
	const ids: string[] = start.id ? [start.id] : [];
	const visited: Record<string, boolean> = {};
	if (start.id) visited[start.id] = true;
	const queue: RollNote[] = [start];
	const dirs = [
		[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1],
	];
	while (queue.length > 0 && ids.length < limit) {
		const current = queue.shift() as RollNote;
		for (const [dx, dy] of dirs) {
			const tick = current.tick + dx;
			const layer = current.layer + dy;
			if (tick < 0 || layer < 0 || layer >= roll.trackCount) continue;
			const neighbour = cells[tick + '_' + layer];
			if (!neighbour?.id || visited[neighbour.id]) continue;
			if (wantInstrument && neighbour.instrument !== start.instrument) continue;
			if (wantKey && neighbour.key !== start.key) continue;
			if (wantVelocity && neighbour.velocity !== start.velocity) continue;
			visited[neighbour.id] = true;
			ids.push(neighbour.id);
			queue.push(neighbour);
			if (ids.length >= limit) return ids;
		}
	}
	return ids;
}
