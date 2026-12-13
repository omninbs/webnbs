/**
 * Note, selection and clipboard surface of the roll.
 *
 * The roll's note array, the selection record and the clipboard are edited here — this is the one
 * lane that writes the note document on the instance. Everything is the legacy body with `this`
 * spelled out, so a caller sees the same fields and gets the same numbers: one note per
 * (tick, layer) cell, ids allocated from a counter that is rebuilt from the notes themselves, and
 * a repaint requested after every mutation.
 *
 * Play-time highlighting lives beside it because it is keyed by note id: `highlightPlayingNotes`
 * lights the notes the transport just triggered, `highlightTriggeredTracks` lights their track
 * rows. Both expire on the 30fps animation loop that `roll.ts` drives through
 * `_processPlayHighlights`, which is why this module also owns that pruner — the placeholder in
 * `roll.ts` only expires note highlights and would leave track highlights lit forever.
 *
 * Edits are local. `interactions.ts` (the mouse lane that would publish `setRollIntents`) does not
 * exist yet, so no edit is routed through a host callback; once it lands, the four authoritative
 * calls to redirect are `addNote`, `removeNotesByIds`, `updateNote` and `paste`, and the selection
 * writers (`_selectNote`, `selectNotes`, `clearSelection`) are where a host-owned selection would
 * be mirrored instead of replaced.
 *
 * The methods are mixed onto `Roll` by `installNotesMethods`, exactly like `rollViewMethods`.
 */

import { INSTRUMENT_COLORS } from './config';
import type { PlayHighlight, Roll, RollNote } from './roll';

// ============ 形状 ============
/** 放置一个音符时可给的字段; 缺省值见 `addNote` (tick/layer 默认 0, 其余取自当前乐器). */
export interface NoteDraft {
	tick?: number;
	layer?: number;
	instrument?: number;
	key?: number;
	velocity?: number;
	pan?: number;
	pitch?: number;
}

/**
 * 播放触发时的一条轨道高亮.
 *
 * 时长与颜色在触发那一刻定下, 之后只做淡出; 同一轨道允许多个实例并发叠加, 呈现彩色闪烁.
 * 除 legacy 的 `color` 外还记下 `instrument`, 自定义音色 (>= 20) 的颜色可由面板自行解析.
 */
export interface TrackHighlight extends PlayHighlight {
	/** 触发音符音色对应的颜色 (渐变淡出的基色). */
	color: string;
	/** 触发音量 (0-100), 决定高亮中心位置与亮度. */
	volume: number;
	/** 触发音调; 音轨栏按它定位高亮列. */
	key: number;
	/** 触发音色. */
	instrument: number;
}

/** 音符播放高亮时长 (ms), 与 legacy 的 `_animDuration` 相同. */
const PLAY_HIGHLIGHT_MS = 1000;
/** 轨道触发高亮时长 (ms); legacy 用 `_animDuration || 600`. */
const TRACK_HIGHLIGHT_MS = 600;
/** 同一轨道并发高亮上限: 密集音符下丢弃最旧实例, 避免叠加过曝与无限增长. */
const MAX_TRACK_HIGHLIGHTS = 6;
/** 超过这个数量的删除不再排队动画, 避免动画队列过重. */
const MAX_DELETE_ANIMS = 30;

// ============ 辅助 ============
/** 音符 id; 缺 id 时补一个 (进入 Roll 的音符都应有 id). */
function idOf(roll: Roll, note: RollNote): string {
	if (!note.id) note.id = roll._nextId();
	return note.id;
}

/** 剪贴板里的一条音符: 只留数据字段, 不带 id. */
function clipboardEntry(note: RollNote): RollNote {
	return {
		tick: note.tick,
		layer: note.layer,
		instrument: note.instrument,
		key: note.key,
		velocity: note.velocity,
		pan: note.pan,
		pitch: note.pitch,
	};
}

/** 音色颜色: 内置 20 色循环取模, 与 legacy 的 `_getInstrumentColor` 一致. */
function instrumentColor(instrument: number): string {
	const index = typeof instrument === 'number' && Number.isFinite(instrument) ? instrument : 0;
	const count = INSTRUMENT_COLORS.length;
	return INSTRUMENT_COLORS[((index % count) + count) % count];
}

/**
 * 调用可能由其他 lane 混入的可选方法 (拖拽快照 `_snapDragPositions`、删除动画
 * `_addDeleteAnimation`); 尚未混入时静默跳过, 本模块不依赖它们存在.
 */
function callOptional(roll: Roll, name: string, args: readonly unknown[]): void {
	const fn = (roll as unknown as Record<string, unknown>)[name];
	if (typeof fn === 'function') (fn as (...callArgs: unknown[]) => unknown).call(roll, ...args);
}

// ============ 方法 ============
/**
 * Note, selection, clipboard and play-highlight methods of `Roll`.
 *
 * Each method declares `this: Roll` because it is mixed onto the prototype: the body is the legacy
 * body with `this._x` intact.
 */
export const rollNotesMethods = {
	// ============ 音符查找 ============
	/** 屏幕坐标下的音符; 从后往前找, 与绘制顺序一致 (后画的在上). */
	_getNoteAt(this: Roll, x: number, y: number): RollNote | null {
		const cellW = this._cfg.cellW * this._zoomX();
		const cellH = this._cfg.cellH * this._zoomY();
		for (let i = this.notes.length - 1; i >= 0; i--) {
			const note = this.notes[i];
			const nx = this._tickToScreen(note.tick);
			const ny = this._layerBaseY(note.layer);
			if (x >= nx && x < nx + cellW && y >= ny && y < ny + cellH) return note;
		}
		return null;
	},

	/** 屏幕矩形覆盖到的音符 (含边缘相接); 两个角点顺序任意. */
	_getNotesInRect(this: Roll, x1: number, y1: number, x2: number, y2: number): RollNote[] {
		const minX = Math.min(x1, x2);
		const maxX = Math.max(x1, x2);
		const minY = Math.min(y1, y2);
		const maxY = Math.max(y1, y2);
		const cellW = this._cfg.cellW * this._zoomX();
		const cellH = this._cfg.cellH * this._zoomY();
		const result: RollNote[] = [];
		for (const note of this.notes) {
			const nx = this._tickToScreen(note.tick);
			const ny = this._layerBaseY(note.layer);
			if (nx + cellW >= minX && nx <= maxX && ny + cellH >= minY && ny <= maxY) result.push(note);
		}
		return result;
	},

	/** 音符在 `notes` 中的下标; 找不到返回 -1. */
	_findNoteById(this: Roll, id: string): number {
		for (let i = 0; i < this.notes.length; i++) {
			if (this.notes[i].id === id) return i;
		}
		return -1;
	},

	// ============ 选区 ============
	/**
	 * 选中一个音符 (`additive` 为 false 时先清空).
	 *
	 * legacy 还会把音符记到 `_touchedNote` 并回调 `onSelectionChanged`; 新模型里选区由宿主回写
	 * (roll-mount 的 `setSelection`), 因此这里只改本实例的选区记录.
	 */
	_selectNote(this: Roll, note: RollNote | null | undefined, additive: boolean): void {
		if (!additive) this.selectedNotes = {};
		if (note) this.selectedNotes[idOf(this, note)] = true;
	},

	/** 反选一个音符 (已选则取消, 未选则加入). */
	_toggleSelection(this: Roll, note: RollNote): void {
		const id = idOf(this, note);
		if (this.selectedNotes[id]) delete this.selectedNotes[id];
		else this.selectedNotes[id] = true;
	},

	/** 清空选区记录 (不重绘; 需要重绘的入口用 `clearSelection`). */
	_clearSelection(this: Roll): void {
		this.selectedNotes = {};
	},

	/** 清空选区并重绘. */
	clearSelection(this: Roll): void {
		this._clearSelection();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 全选. */
	selectAll(this: Roll): void {
		this.selectedNotes = {};
		for (const note of this.notes) this.selectedNotes[idOf(this, note)] = true;
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 选中某一轨的全部音符 (`additive` 为 false 时先清空). */
	selectNotesInLayer(this: Roll, layer: number, additive: boolean): void {
		if (!additive) this.selectedNotes = {};
		for (const note of this.notes) {
			if (note.layer === layer) this.selectedNotes[idOf(this, note)] = true;
		}
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 用一组 id 替换选区; 不做存在性校验, 传入的残留 id 只会出现在 `getSelectedNoteIds` 里. */
	selectNotes(this: Roll, noteIds: readonly string[]): void {
		this.selectedNotes = {};
		for (const id of noteIds) this.selectedNotes[id] = true;
		this._fullRedrawNeeded = true;
		this.render();
	},

	/**
	 * 按音色筛选当前选区: 取消选中 `ignoreInstruments` 里的音色.
	 *
	 * 当前无选择时先全选再筛选 (等价于"在全部音符里筛选"), 与 legacy 一致.
	 */
	filterSelectionByInstrument(this: Roll, ignoreInstruments: readonly number[]): void {
		const ignoreSet: Record<number, boolean> = {};
		for (const instrument of ignoreInstruments) ignoreSet[instrument] = true;

		// 无选择时先全选
		if (Object.keys(this.selectedNotes).length === 0) {
			this.selectedNotes = {};
			for (const note of this.notes) this.selectedNotes[idOf(this, note)] = true;
		}

		// 移除忽略音色的音符
		for (const note of this.notes) {
			if (note.id && ignoreSet[note.instrument]) delete this.selectedNotes[note.id];
		}

		this._fullRedrawNeeded = true;
		this.render();
	},

	// ============ 数据入口 ============
	/**
	 * 整体替换音符列表.
	 *
	 * 底层防重叠: 同一 (tick, layer) 只保留第一个音符, 从根源杜绝「一个格子多个音符」; 缺 id 的
	 * 补一个, 并把 id 计数器重置到最大序号之后 (删除留下的 id 空洞会撞上旧 id). 选区和播放高亮
	 * 一起作废, 因为旧 id 已经不再指向任何音符.
	 */
	setNotes(this: Roll, notes: RollNote[] | null | undefined): void {
		this._segKeyDirty = true;
		const src = notes || [];
		const seen: Record<string, boolean> = {};
		const cleaned: RollNote[] = [];
		for (const note of src) {
			const slot = note.tick + '_' + note.layer;
			if (seen[slot]) continue;
			seen[slot] = true;
			cleaned.push(note);
		}
		this.notes = cleaned;
		for (const note of this.notes) idOf(this, note);
		this._recalcNoteIdCounter();
		this.selectedNotes = {};
		this._playHighlights = {};
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 放置一个音符, 返回新音符; 同格已有的音符先被删掉 (一格只能有一个音符). */
	addNote(this: Roll, draft: NoteDraft): RollNote {
		const tick = draft.tick || 0;
		const layer = draft.layer || 0;
		// 完全不允许同一个格子出现多个音符: 先删除该位置现有的音符
		for (let i = this.notes.length - 1; i >= 0; i--) {
			const existing = this.notes[i];
			if (existing.tick === tick && existing.layer === layer) this.notes.splice(i, 1);
		}
		const note: RollNote = {
			id: this._nextId(),
			tick,
			layer,
			instrument: draft.instrument !== undefined ? draft.instrument : this.currentInstrument,
			key: draft.key !== undefined ? draft.key : layer,
			velocity: draft.velocity || 100,
			pan: draft.pan || 50,
			pitch: draft.pitch || 0,
		};
		this.notes.push(note);
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
		return note;
	},

	/** 删除一个音符并从选区里摘掉它. */
	removeNote(this: Roll, noteId: string): void {
		for (let i = this.notes.length - 1; i >= 0; i--) {
			if (this.notes[i].id === noteId) {
				this.notes.splice(i, 1);
				break;
			}
		}
		delete this.selectedNotes[noteId];
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 删除某一轨的全部音符; 一个都没删时不重绘. */
	removeNotesInLayer(this: Roll, layer: number): void {
		let removed = false;
		for (let i = this.notes.length - 1; i >= 0; i--) {
			const note = this.notes[i];
			if (note.layer !== layer) continue;
			if (note.id) delete this.selectedNotes[note.id];
			this.notes.splice(i, 1);
			removed = true;
		}
		if (!removed) return;
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/**
	 * 按 id 批量删除音符.
	 *
	 * 一次删除是一个撤销步: 先把要删的音符排队进删除动画 (数量少时才算), 再整体重建列表, 因此
	 * 上层只看到一次变更. 空列表也重绘一次, 让调用方的状态与画面同步.
	 */
	removeNotesByIds(this: Roll, noteIds: readonly string[]): void {
		if (!noteIds || noteIds.length === 0) {
			this._fullRedrawNeeded = true;
			this.render();
			return;
		}
		const idsMap: Record<string, boolean> = {};
		for (const id of noteIds) idsMap[id] = true;

		// 找出被删的音符, 传入动画
		const removed: RollNote[] = [];
		for (const note of this.notes) {
			if (note.id && idsMap[note.id]) removed.push(note);
		}
		if (removed.length <= MAX_DELETE_ANIMS) {
			for (const note of removed) callOptional(this, '_addDeleteAnimation', [note]);
		}

		// 立即从主列表删除
		const kept: RollNote[] = [];
		for (const note of this.notes) {
			if (!note.id || !idsMap[note.id]) kept.push(note);
		}
		this.notes = kept;
		for (const id of noteIds) delete this.selectedNotes[id];
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 改一个音符的字段; tick 变化时重建空间索引. */
	updateNote(this: Roll, noteId: string, updates: Partial<RollNote>): void {
		const index = this._findNoteById(noteId);
		if (index < 0) return;
		// 字段名是运行期才知道的, 索引签名赋值是这里唯一不需要按字段分支的写法
		const target = this.notes[index] as unknown as Record<string, unknown>;
		for (const key of Object.keys(updates)) {
			target[key] = (updates as Record<string, unknown>)[key];
		}
		// tick 变化需要重建索引
		if (updates.tick !== undefined) this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 当前选中的音符 (按 `notes` 顺序). */
	getSelectedNotes(this: Roll): RollNote[] {
		const result: RollNote[] = [];
		for (const note of this.notes) {
			if (note.id && this.selectedNotes[note.id]) result.push(note);
		}
		return result;
	},

	/** 选区记录的 id 列表 (可能含已删除音符的残留 id, 与 legacy 一致). */
	getSelectedNoteIds(this: Roll): string[] {
		return Object.keys(this.selectedNotes);
	},

	// ============ 剪贴板 ============
	/** 删除选中的音符 (一次批量删除). */
	deleteSelected(this: Roll): void {
		const ids = Object.keys(this.selectedNotes);
		this.removeNotesByIds(ids);
	},

	/** 把选中的音符拷进剪贴板 (只留数据字段, 不带 id). */
	copySelected(this: Roll): void {
		this.clipboard = this.getSelectedNotes().map(clipboardEntry);
	},

	/** 剪贴板里是否有内容. */
	hasClipboard(this: Roll): boolean {
		return this.clipboard.length > 0;
	},

	/**
	 * 粘贴剪贴板, 返回新音符并让它们成为选区.
	 *
	 * 目标 layer 先夹到 [0, trackCount-1] (避免粘到屏幕外, 且不改变音调 `key`), tick 不小于 0;
	 * 被覆盖位置上的旧音符会被删掉, 保证一格只有一个音符.
	 */
	paste(this: Roll, offsetTick?: number, offsetLayer?: number): RollNote[] {
		// 注意: 不能用 || 默认值, offset 为 0 时会被错误替换为 1, 导致粘贴位置偏移一格
		const deltaTick = typeof offsetTick === 'number' ? offsetTick : 1;
		const deltaLayer = typeof offsetLayer === 'number' ? offsetLayer : 0;
		const newNotes: RollNote[] = [];
		// 收集所有新音符的目标位置, 用于检测冲突
		const newPositions: Record<string, string> = {};
		for (const src of this.clipboard) {
			// clamp layer 到 [0, trackCount-1], 防止粘贴到屏幕外
			const newLayer = Math.max(0, Math.min(this.trackCount - 1, src.layer + deltaLayer));
			const newTick = Math.max(0, src.tick + deltaTick);
			const id = this._nextId();
			const note: RollNote = {
				id,
				tick: newTick,
				layer: newLayer,
				instrument: src.instrument,
				// 保留原音符 key (音调), 不随 layer 变化
				key: typeof src.key === 'number' ? src.key : newLayer,
				velocity: src.velocity,
				pan: src.pan,
				pitch: src.pitch,
			};
			this.notes.push(note);
			newNotes.push(note);
			newPositions[newTick + '_' + newLayer] = id;
		}

		// 底层防重叠: 删除被新音符覆盖的旧音符 (同一 tick+layer 位置, 且不是新粘贴的)
		const toRemove: string[] = [];
		for (let i = this.notes.length - 1; i >= 0; i--) {
			const oldNote = this.notes[i];
			const occupant = newPositions[oldNote.tick + '_' + oldNote.layer];
			if (!occupant || !oldNote.id) continue;
			if (occupant === oldNote.id) continue; // 跳过新音符
			toRemove.push(oldNote.id);
		}
		if (toRemove.length > 0) this.removeNotesByIds(toRemove);

		this.selectedNotes = {};
		for (const note of newNotes) this.selectedNotes[idOf(this, note)] = true;
		// 关键: 初始化拖拽基准, 使粘贴的音符可以立即被拖动
		callOptional(this, '_snapDragPositions', []);
		// 粘贴后不自动翻页 (保持当前视图), 仅标记索引脏和重绘
		this._markNoteIndexDirty();
		this._fullRedrawNeeded = true;
		this.render();
		return newNotes;
	},

	/** 复制选中音符并立即向后错一拍粘贴 (返回新音符). */
	duplicateSelected(this: Roll): RollNote[] {
		const selected = this.getSelectedNotes();
		if (selected.length === 0) return [];
		this.clipboard = selected.map(clipboardEntry);
		return this.paste(1, 0);
	},

	// ============ 当前值 ============
	/** 设置当前乐器; 之后放置的音符默认用它. */
	setInstrument(this: Roll, instrument: number): void {
		this.currentInstrument = instrument;
	},

	/** 设置当前选中的音调 (来自钢琴键盘); 未设置时为 undefined, 与 legacy 一致. */
	setSelectedKey(this: Roll, key: number): void {
		this._selectedKey = Number.isFinite(key) ? key : -1;
	},

	/** 当前选中的音调; 未设置过时返回 undefined. */
	getSelectedKey(this: Roll): number | undefined {
		const key = this._selectedKey;
		return typeof key === 'number' && key >= 0 ? key : undefined;
	},

	// ============ 播放高亮 ============
	/**
	 * 点亮这一批刚被播放的音符 (按 id 记 1s 的播放高亮).
	 *
	 * 只在动画循环没跑时补一次清理与启动, 避免每批音符都重入循环.
	 */
	highlightPlayingNotes(this: Roll, noteArray: readonly RollNote[] | null | undefined): void {
		if (!noteArray || noteArray.length === 0) return;
		const now = performance.now();
		const duration = PLAY_HIGHLIGHT_MS;
		for (const note of noteArray) {
			if (!note || !note.id) continue;
			this._playHighlights[note.id] = { startTime: now, duration };
		}
		if (!this._animLoopRunning) {
			this._processPlayHighlights();
			if (this._hasActiveHighlights()) this._startAnimLoop();
		}
	},

	/** 清掉所有播放高亮 (音符与轨道). */
	clearPlayHighlights(this: Roll): void {
		this._playHighlights = {};
		this.clearTrackHighlights();
	},

	/**
	 * 丢弃已结束的播放高亮, 并链上轨道高亮的清理.
	 *
	 * 这个版本替换 `roll.ts` 里的占位实现: 那里的版本只清音符高亮, 轨道高亮会永不过期
	 * (`_hasActiveHighlights` 一直为真, 30fps 动画循环也停不下来), legacy 在同一个位置链了
	 * `_processTrackHighlights`.
	 */
	_processPlayHighlights(this: Roll): void {
		const now = performance.now();
		for (const id of Object.keys(this._playHighlights)) {
			const highlight = this._playHighlights[id];
			if (now - highlight.startTime >= highlight.duration) delete this._playHighlights[id];
		}
		this._processTrackHighlights();
	},

	/** 开关音符触发时的轨道高亮; 关闭时立刻清掉现有高亮. */
	setTrackHighlightEnabled(this: Roll, enabled: boolean): void {
		this.trackHighlightEnabled = !!enabled;
		if (!this.trackHighlightEnabled) this._trackHighlights = {};
		this._fullRedrawNeeded = true;
		this.render();
	},

	/** 清掉所有轨道高亮 (不影响播放高亮的生命周期). */
	clearTrackHighlights(this: Roll): void {
		this._trackHighlights = {};
	},

	/**
	 * 播放到某个 tick 时调用: 记录该 tick 触发音符所在轨道的高亮.
	 *
	 * 同一轨道允许多个高亮实例并发叠加 (短时间内重复触发时不互相阻塞, 呈现彩色闪烁效果); 同一批
	 * 音符中同一轨道有多个音符时保留音量最大者, 由它决定高亮中心位置与颜色.
	 */
	highlightTriggeredTracks(this: Roll, noteArray: readonly RollNote[] | null | undefined): void {
		if (!this.trackHighlightEnabled || !noteArray || noteArray.length === 0) return;
		const now = performance.now();
		const duration = TRACK_HIGHLIGHT_MS;

		const best: Record<number, { volume: number; instrument: number; key: number }> = {};
		for (const note of noteArray) {
			if (!note || note.layer === undefined || note.layer === null || note.layer < 0) continue;
			let volume = note.velocity === undefined || note.velocity === null ? 100 : Number(note.velocity);
			if (!Number.isFinite(volume)) volume = 100;
			volume = Math.max(0, Math.min(100, volume));
			const previous = best[note.layer];
			if (!previous || volume > previous.volume) {
				best[note.layer] = { volume, instrument: note.instrument, key: note.key };
			}
		}

		const highlights = this._trackHighlights as Record<string, TrackHighlight[]>;
		for (const layerKey of Object.keys(best)) {
			const winner = best[Number(layerKey)];
			const list = highlights[layerKey] || (highlights[layerKey] = []);
			list.push({
				startTime: now,
				duration,
				color: instrumentColor(winner.instrument),
				volume: winner.volume,
				key: winner.key,
				instrument: winner.instrument,
			});
			// 并发上限: 密集音符下丢弃最旧实例, 避免叠加过曝与无限增长
			if (list.length > MAX_TRACK_HIGHLIGHTS) list.splice(0, list.length - MAX_TRACK_HIGHLIGHTS);
		}
		if (!this.isPlaying && !this._animLoopRunning) this._startAnimLoop();
	},

	/** 丢弃已淡出的轨道高亮实例, 列表空了连键一起删掉. */
	_processTrackHighlights(this: Roll): void {
		const now = performance.now();
		const highlights = this._trackHighlights as Record<string, TrackHighlight[]>;
		for (const layerKey of Object.keys(highlights)) {
			const list = highlights[layerKey];
			if (!list || list.length === 0) {
				delete highlights[layerKey];
				continue;
			}
			for (let i = list.length - 1; i >= 0; i--) {
				if (now - list[i].startTime >= list[i].duration) list.splice(i, 1);
			}
			if (list.length === 0) delete highlights[layerKey];
		}
	},
};

/** 本模块提供的全部方法签名. */
export type RollNotesMethodSet = typeof rollNotesMethods;

/**
 * 混入 `Roll` 的音符方法, 含它们读写的私有字段.
 *
 * 方法以对象形式混入 `Roll.prototype`; 本模块内部互调通过 `this: Roll` 的显式签名解析.
 */
export interface RollNotesMethods extends RollNotesMethodSet {}

/**
 * 把音符/选区/剪贴板方法与播放高亮挂到 `Roll.prototype` 上.
 *
 * 由 `roll.ts` 在混入相机方法之后调用一次; 收构造器而不是实例, 因为这些方法只存在于原型上.
 */
export function installNotesMethods(RollCtor: { prototype: object }): void {
	Object.assign(RollCtor.prototype, rollNotesMethods);
}

declare module './roll' {
	/** `Roll` 拿到音符/选区方法后的实例类型. */
	interface Roll extends RollNotesMethods {}
}

