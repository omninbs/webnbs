/**
 * Roll configuration: the geometry, palette and label tables the canvas draws from.
 *
 * Geometry is counted in cells: one tick is one cell wide and one track row is one cell high, so
 * every pixel figure here scales with the desktop/mobile cell size and with zoom. The numbers are
 * the legacy editor's, unchanged, because the canvas has to line up with the CSS chrome around it.
 *
 * Display settings are plain functions of their input: the caller resolves a stored preference and
 * passes it in, so nothing here reads a store, a global object or localStorage.
 */

// ============ 顶部导航条高度档位 ============
// 「时间栏视图高度」设置: 小(当前尺寸, 默认) / 中 / 大
export const TIMELINE_BAR_HEIGHTS = { small: 28, medium: 48, large: 72 } as const;
export type TimelineBarLevel = keyof typeof TIMELINE_BAR_HEIGHTS;

/** 时间轴标尺 (显示 tick 数字) 高度, 固定. */
export const RULER_BAR_HEIGHT = 28;

/** 主画布设备像素预算: 超过后按 √(预算/显示面积) 降低渲染比例. */
export const RENDER_PIXEL_BUDGET = 3200000;

/** 当前时间栏高度档位 (进程级, 与 legacy 的 gTimelineBarLevel 一致, 由所有 roll 共享). */
let timelineBarLevel: TimelineBarLevel = 'small';
/** 当前时间栏高度 (px), 由档位换算. */
let timelineBarHeight: number = TIMELINE_BAR_HEIGHTS.small;

/** 当前「时间栏视图高度」档位. */
export function getTimelineBarLevel(): TimelineBarLevel {
	return timelineBarLevel;
}

/** 当前时间栏高度 (px): 进度条 / 导航条那一层的高度. */
export function getTimelineBarHeight(): number {
	return timelineBarHeight;
}

/**
 * 设置「时间栏视图高度」: 'small'(默认) / 'medium' / 'large'.
 *
 * 非法档位回退到 'small', 与 legacy 相同; 返回归一化后的档位, 调用方据此更新自己的配置.
 */
export function setTimelineBarLevel(level: TimelineBarLevel): TimelineBarLevel {
	const next: TimelineBarLevel = TIMELINE_BAR_HEIGHTS[level] ? level : 'small';
	timelineBarLevel = next;
	timelineBarHeight = TIMELINE_BAR_HEIGHTS[next];
	return next;
}

/** 输入能力判定: 窄视口或触屏都按移动端给格子尺寸. */
export function isMobileViewport(): boolean {
	return window.innerWidth < 768 || 'ontouchstart' in window;
}

/** 画布几何配置; `timelineHeight` 与 `progressBarHeight` 随时间栏档位/位置变化. */
export interface RollConfig {
	/** 每个网格单元宽度 (tick 方向): 桌面 32px, 移动端 24px. */
	cellW: number;
	/** 每个网格单元高度 (layer 方向): 桌面 32px, 移动端 24px. */
	cellH: number;
	/** 左侧音轨信息区宽度 (显示 Layer / M / S / ☒). */
	sidePanelWidth: number;
	/** 顶部总高度 (导航条 + 时间轴标尺), 时间栏在底部时为 0. */
	timelineHeight: number;
	/** 顶部导航条高度 (含音符缩略 map, 可由设置调整). */
	progressBarHeight: number;
	/** 长按触发延迟 0.6s. */
	longPressDelay: number;
	doubleTapDelay: number;
	defaultZoom: number;
	gridLineColor: string;
	gridBeatColor: string;
	selectionColor: string;
	selectionBorder: string;
}

/** 按当前视口与时间栏档位生成一份新配置; 调用方持有它, 不缓存到模块里. */
export function getConfig(): RollConfig {
	const isMobile = isMobileViewport();
	return {
		cellW: isMobile ? 24 : 32,
		cellH: isMobile ? 24 : 32,
		sidePanelWidth: 134,
		timelineHeight: timelineBarHeight + RULER_BAR_HEIGHT,
		progressBarHeight: timelineBarHeight,
		longPressDelay: 600,
		doubleTapDelay: 300,
		defaultZoom: isMobile ? 1.2 : 1.0,
		gridLineColor: 'rgba(255,255,255,0.06)',
		gridBeatColor: 'rgba(255,255,255,0.12)',
		selectionColor: 'rgba(237,87,0,0.25)',
		selectionBorder: '#ed5700',
	};
}

// ============ NBS 乐器颜色 (增强对比度) ============
/** 20 个 NBS 音色 (0~19) 的方块颜色; 自定义音色 (>= 20) 由调用方提供. */
export const INSTRUMENT_COLORS = [
	'#e8a840', // 0 Harp - 亮金
	'#6b3a1f', // 1 Double Bass - 深棕
	'#d43030', // 2 Bass Drum - 鲜红
	'#e8d44d', // 3 Snare Drum - 亮黄
	'#c0c0c0', // 4 Click - 银灰
	'#4a8c2a', // 5 Guitar - 深绿
	'#40b8e8', // 6 Flute - 亮蓝
	'#f0e060', // 7 Bell - 金黄
	'#e8a0c0', // 8 Chime - 粉红
	'#f070a0', // 9 Xylophone - 玫红
	'#90a8c8', // 10 Iron Xylophone - 钢蓝
	'#d09020', // 11 Cow Bell - 橙棕
	'#b07030', // 12 Didgeridoo - 棕橙
	'#ffe040', // 13 Bit - 亮黄
	'#e05050', // 14 Banjo - 红
	'#b080e0', // 15 Pling - 紫
	'#c46b3d', // 16 Copper Horn - 铜橙
	'#8b6f47', // 17 Exposed Copper Horn - 斑驳棕
	'#5c8b5c', // 18 Weathered Copper Horn - 锈蚀绿
	'#3d7a6b', // 19 Oxidized Copper Horn - 氧化青
] as const;

/**
 * 内置音色的基音偏移 (相对竖琴的半音数), 用于片段「物理音调」预览的纵向映射.
 *
 * 与 MIDI 导入的「智能音色替换」同一套音域偏移量: 那边定义「实际音高 = NBS key + 21 +
 * offset」, 预览只需比较相对音高, 因此省去常数 21, 直接 key + offset.
 */
export const INSTRUMENT_OFFSET_FALLBACK: Readonly<Record<number, number>> = {
	0: 0, 1: -24, 5: -12, 6: 12, 7: 24, 8: 24, 9: 24, 10: 0,
	11: 12, 12: -24, 13: 0, 14: 0, 15: 0, 16: 0, 17: 0, 18: 0, 19: -12,
};

/** 竖琴基准 key, 也是自定义音色偏移的锚点. */
export const CUSTOM_BASE_KEY = 33;

/** 物理音调换算的输入: 内置表可由调用方覆盖, 自定义音色只提供基准 key. */
export interface InstrumentOffsetOptions {
	/** 自定义音色的基准 key (取自音色设置), 缺省为竖琴基准 key. */
	readonly customBaseKey?: number;
	/** 覆盖内置偏移表 (例如应用层从 MIDI 导入表同步). */
	readonly offsetTable?: Readonly<Record<number, number>>;
}

/**
 * 音色的基音偏移 (半音).
 *
 * 自定义音色 (instrument >= 20) 用其基准 key 相对竖琴基准 key 的差值, 内置音色查表,
 * 表里没有的返回 0, 与 legacy 一致.
 */
export function instrumentBaseOffset(instrument: number, options: InstrumentOffsetOptions = {}): number {
	const index = Number.isFinite(instrument) ? instrument : 0;
	if (index >= 20) {
		const custom = options.customBaseKey;
		const baseKey = typeof custom === 'number' && Number.isFinite(custom) ? custom : CUSTOM_BASE_KEY;
		return baseKey - CUSTOM_BASE_KEY;
	}
	const table = options.offsetTable ?? INSTRUMENT_OFFSET_FALLBACK;
	return table[index] || 0;
}

/** 参与物理音调换算的最小音符形状. */
export interface PitchSourceNote {
	readonly key?: number;
	readonly instrument?: number;
}

/** 片段的「物理音调」: 音色基准偏移 + 音符 key. */
export function segPhysicalPitch(note: PitchSourceNote | null | undefined, options: InstrumentOffsetOptions = {}): number {
	const key = note && typeof note.key === 'number' && Number.isFinite(note.key) ? note.key : 0;
	const instrument = note && typeof note.instrument === 'number' && Number.isFinite(note.instrument) ? note.instrument : 0;
	return key + instrumentBaseOffset(instrument, options);
}

// NBS key 0 is MIDI A0; labels must use the MIDI pitch class, not key % 12.
/** 升号音名. */
export const PITCH_LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
/** 降号音名. */
export const PITCH_LABELS_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** 音调标签的显示开关; 缺省升号 + 带八度数字, 与主界面默认设置一致. */
export interface PitchLabelOptions {
	/** 用降号记号 (Db/Eb/...). */
	readonly flat?: boolean;
	/** 追加八度数字 (如 A4/C5). */
	readonly octave?: boolean;
}

/** NBS key → 音名 (+ 八度数字): key 0 是 MIDI A0, 所以按 MIDI 音级换算而不是 key % 12. */
export function pitchClassLabel(pitchKey: number, options: PitchLabelOptions = {}): string {
	const index = (((pitchKey + 9) % 12) + 12) % 12;
	const names = options.flat ? PITCH_LABELS_FLAT : PITCH_LABELS;
	const octave = options.octave === undefined ? true : options.octave;
	return names[index] + (octave ? String(Math.floor((pitchKey + 21) / 12) - 1) : '');
}

// ============ 音符显示配置 (设置 → 显示 → 音符显示) ============
/** 档位语义: 「小」= 旧版的「中」尺寸, 中/大整体上移一级. */
export type NoteSizeLevel = 'small' | 'medium' | 'large';
/** 音符上的文字/图标的四角锚点. */
export type NoteCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** 音符上图标/文字的尺寸、位置与颜色; `v` 是迁移版本号. */
export interface NoteDisplayConfig {
	v: number;
	iconSize: NoteSizeLevel;
	iconPos: NoteCorner;
	pitchSize: NoteSizeLevel;
	pitchColor: string;
	pitchPos: NoteCorner;
	blockSize: NoteSizeLevel;
	blockColor: string;
	blockPos: NoteCorner;
	indexSize: NoteSizeLevel;
	indexColor: string;
	indexPos: NoteCorner;
	markOutOfRange: boolean;
}

/** 当前音符显示配置的版本; 低版本存档在读取时按档位重排迁移一次. */
export const NOTE_DISPLAY_VERSION = 3;

/** 音符显示配置的出厂值. */
export const DEFAULT_NOTE_DISPLAY_CFG: Readonly<NoteDisplayConfig> = {
	v: NOTE_DISPLAY_VERSION,
	iconSize: 'small', iconPos: 'bottom-right',
	pitchSize: 'small', pitchColor: '#ffffff', pitchPos: 'top-left',
	blockSize: 'small', blockColor: '#ffffff', blockPos: 'bottom-left',
	indexSize: 'small', indexColor: '#ffffff', indexPos: 'top-right',
	markOutOfRange: true,
};

/** 一份可写的出厂音符显示配置. */
export function createNoteDisplayConfig(): NoteDisplayConfig {
	return { ...DEFAULT_NOTE_DISPLAY_CFG };
}

/**
 * 合并一份已存储的音符显示配置.
 *
 * 只读取已知字段; 存档版本不是当前版本时按 v1/v2 → v3 的档位重排迁移 (原「中」视为「小」,
 * 所有 *Size 下移一级), 保证老存档的视觉尺寸不变, 迁移结果带当前版本号.
 */
export function mergeNoteDisplayConfig(stored: unknown): NoteDisplayConfig {
	const next = createNoteDisplayConfig();
	if (!stored || typeof stored !== 'object') return next;
	const patch = stored as Partial<NoteDisplayConfig> & Record<string, unknown>;
	const writable = next as unknown as Record<string, unknown>;
	for (const key of Object.keys(next) as (keyof NoteDisplayConfig)[]) {
		const value = patch[key];
		if (value !== undefined && value !== null) writable[key] = value;
	}
	if (patch.v !== NOTE_DISPLAY_VERSION) {
		const shift: Record<string, NoteSizeLevel> = { large: 'medium', medium: 'small', small: 'small' };
		next.iconSize = shift[next.iconSize] ?? next.iconSize;
		next.pitchSize = shift[next.pitchSize] ?? next.pitchSize;
		next.blockSize = shift[next.blockSize] ?? next.blockSize;
		next.indexSize = shift[next.indexSize] ?? next.indexSize;
		next.v = NOTE_DISPLAY_VERSION;
	}
	return next;
}

/** 四角锚点 → [水平靠右?, 垂直靠下?], 绘制方按它切换 textAlign / textBaseline. */
export function noteCornerFlags(corner: NoteCorner): [boolean, boolean] {
	return [
		corner === 'top-right' || corner === 'bottom-right',
		corner === 'bottom-left' || corner === 'bottom-right',
	];
}

/** 按档位计算文字字号: 随音符块宽度缩放, 小 = 0.30×/12px 上限, 中 = 0.40×/16px, 大 = 0.52×/22px. */
export function noteTextSize(mode: NoteSizeLevel, blockWidth: number): number {
	const factor = mode === 'large' ? 0.52 : (mode === 'small' ? 0.30 : 0.40);
	const max = mode === 'large' ? 22 : (mode === 'small' ? 12 : 16);
	return Math.max(6, Math.min(blockWidth * factor, max));
}

/** 按档位计算音色图标边长: 与文字同一套档位语义, 最小值 5px. */
export function noteIconSize(mode: NoteSizeLevel, blockWidth: number): number {
	const factor = mode === 'large' ? 0.50 : (mode === 'small' ? 0.28 : 0.38);
	const max = mode === 'large' ? 24 : (mode === 'small' ? 12 : 18);
	return Math.max(5, Math.min(blockWidth * factor, max));
}

// ============ Minecraft 方块与键盘映射 ============
/** Minecraft 音符盒标准方块名 (对应 NBS instrument 0~19), 顺序必须与音色索引严格一致. */
export const NOTE_BLOCK_NAMES = [
	'泥土', '橡木木板', '石头', '沙子', '玻璃', '羊毛', '黏土', '金块', '浮冰', '骨头块',
	'铁块', '灵魂沙', '南瓜', '绿宝石块', '干草块', '萤石',
	'铜块', '斑驳铜块', '风化铜块', '氧化铜块',
] as const;

/** 点击次数基准: 最低音 F#3 (NBS key 33), 每次右键升半音, 共 24 档. */
export const NOTE_BLOCK_BASE_KEY = 33;

/** 音符盒右键点击次数 (0~23): 从 key 33 起每半音一档, 回绕. */
export function noteBlockClicks(pitchKey: number): number {
	if (typeof pitchKey !== 'number' || !Number.isFinite(pitchKey)) return 0;
	return ((pitchKey - NOTE_BLOCK_BASE_KEY) % 24 + 24) % 24;
}

/** 键盘钢琴映射: NBS key → 键盘按键名. */
export const KEY_LABELS: Readonly<Record<number, string>> = {
	36: 'Z', 37: 'S', 38: 'X', 39: 'D', 40: 'C', 41: 'V', 42: 'G', 43: 'B', 44: 'H', 45: 'N', 46: 'J', 47: 'M',
	48: 'Q', 49: '2', 50: 'W', 51: '3', 52: 'E', 53: 'R', 54: '5', 55: 'T', 56: '6', 57: 'Y', 58: '7', 59: 'U',
	60: 'I', 61: '9', 62: 'O', 63: '0', 64: 'P', 65: '[', 66: '=', 67: ']',
};

/** Minecraft 音符盒标准音域下界 (NBS key 33 = F#3); 越界音符仍可播放但音色偏离原版. */
export const MINECRAFT_PITCH_MIN = 33;
/** Minecraft 音符盒标准音域上界 (NBS key 57 = F#5). */
export const MINECRAFT_PITCH_MAX = 57;

// ============ 片段编辑模式配色 ============
// 工具型界面: 中性冷灰阶承载层级, 只用一种低饱和蓝作为强调色.
// 不使用渐变/发光/多彩色块, 保证长时间注视不刺眼.
/** 片段编辑模式 (多轨剪辑时间线) 的整组配色. */
export const SEG_THEME = {
	bg: '#181818',              // 画布底色
	areaBg: '#1d1d1d',          // 片段绘画区底色
	laneEven: '#1d1d1d',        // 偶数轨道
	laneOdd: '#1d1d1d',         // 奇数轨道
	divider: 'rgba(255,255,255,0.07)',   // 轨道/分割分隔线
	block: '#303030',           // 片段块 (略提亮, 与底色拉开层次)
	blockSelected: '#414141',   // 选中片段块
	blockBorder: 'rgba(170,170,170,0.55)',     // 未选中边框 (冷蓝灰, 明显可辨)
	blockBorderSelected: '#ffffff',
	chip: 'rgba(0,0,0,0.55)',   // 片段名称底色
	text: '#e6e6e6',            // 主要文字
	textDim: '#a3a3a3',         // 次要文字
	textFaint: '#787878',       // 提示文字
	accent: '#6fa9e6',          // 唯一强调色 (低饱和蓝)
	accentSoft: 'rgba(111,169,230,0.16)',
	accentLine: 'rgba(111,169,230,0.55)',
} as const;

// ============ 颜色工具 ============
/** 8 位颜色分量. */
export interface Rgb {
	r: number;
	g: number;
	b: number;
}

/** '#rgb' / '#rrggbb' → 分量; 非 6/3 位的输入按 parseInt 的容错结果处理, 与 legacy 一致. */
export function hexToRgb(hex: string): Rgb {
	let h = hex.replace('#', '');
	if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
	const num = parseInt(h, 16);
	return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

/** 分量 → 'rgb(r,g,b)', 越界先夹到 0~255. */
export function rgbToStr(r: number, g: number, b: number): string {
	return 'rgb(' + Math.round(Math.max(0, Math.min(255, r))) + ','
		+ Math.round(Math.max(0, Math.min(255, g))) + ','
		+ Math.round(Math.max(0, Math.min(255, b))) + ')';
}

/** 颜色乘一个亮度系数, 用于悬停/按下/静音等派生色. */
export function multiplyColor(hex: string, factor: number): string {
	const c = hexToRgb(hex);
	return rgbToStr(c.r * factor, c.g * factor, c.b * factor);
}

/** 数值夹取 (min <= v <= max, 越界或非数字回退 fallback), 取整. */
export function clampInt(v: number, min: number, max: number, fallback: number): number {
	let value = v;
	if (typeof value !== 'number' || Number.isNaN(value)) value = fallback;
	return Math.max(min, Math.min(max, Math.round(value)));
}
