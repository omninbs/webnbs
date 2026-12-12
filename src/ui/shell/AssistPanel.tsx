/**
 * The 创作辅助 floating panel: the settings each pointer tool reads while placing or erasing.
 *
 * The markup keeps the legacy ids and classes, so the ported stylesheet draws the same panel, tabs,
 * segmented rows and function blocks. Only the section for the current tool is shown: brush and
 * default share the placement settings, eraser has its own, select has the four operations and find,
 * and performance has the legacy empty state.
 *
 * Settings are store projections; every control writes through a clamped store setter, which saves
 * and hands the object to the roll. The panel is draggable by its header, closes on Escape or its
 * own button, and shows the legacy mask below 769 px. Dialogs are portalled with the panel so the
 * fixed positioning is never relative to the blurred toolbar.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { runCommand } from '@/app/commands';
import { assistDialog, closeAssistDialog, closeAssistPanel, registerAssistCommands } from '@/app/commands/assist';
import {
	assistConfig,
	assistOpen,
	setAreaRadius,
	setAreaShape,
	setBrushMode,
	setChainLimit,
	setChainSimilarity,
	setEraserMode,
	setNormalVelocity,
	setSustainEase,
	setSustainGap,
	setSustainLength,
	setSustainMinVelocity,
	setSustainOverlap,
	setSustainPreview,
	setSustainVolumeMode,
	type ChainSimilarityKey,
} from '@/app/store/assist';
import { tool } from '@/app/store/tool';
import { ArpeggioDialog } from '@/ui/dialogs/ArpeggioDialog';
import { ClearSustainDialog } from '@/ui/dialogs/ClearSustainDialog';
import { PitchShiftDialog } from '@/ui/dialogs/PitchShiftDialog';
import { SustainFillDialog } from '@/ui/dialogs/SustainFillDialog';

// The toolbar mounts this module before the first render; registering here keeps the ids usable
// even when the shell's boot list has not been updated yet. main.tsx may call it again harmlessly.
registerAssistCommands();

const CHAIN_FIELDS: readonly { key: ChainSimilarityKey; label: string }[] = [
	{ key: 'instrument', label: '音色' },
	{ key: 'key', label: '音调' },
	{ key: 'velocity', label: '音量' },
];

const EASES = [
	{ value: 'linear', label: '线性' },
	{ value: 'easeIn', label: '缓入' },
	{ value: 'easeOut', label: '缓出' },
	{ value: 'quadIn', label: '二次缓入' },
	{ value: 'quadOut', label: '二次缓出' },
] as const;

export function AssistPanel() {
	const open = assistOpen.value;
	const dialog = assistDialog.value;
	const config = assistConfig.value;
	const brush = config.brush;
	const sustain = brush.sustain;
	const eraser = config.eraser;
	const currentTool = tool.value;
	const panel = useRef<HTMLDivElement>(null);
	const header = useRef<HTMLDivElement>(null);
	const drag = useRef<{ dx: number; dy: number } | null>(null);
	const [position, setPosition] = useState({ left: 0, top: 0 });
	const [narrow, setNarrow] = useState(() => window.innerWidth <= 768);

	useLayoutEffect(() => {
		if (!open) return;
		const node = panel.current;
		const button = document.getElementById('btn-assist');
		if (!node || !button) return;
		const width = node.offsetWidth || 300;
		const rect = button.getBoundingClientRect();
		const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
		const top = Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - 60));
		setPosition({ left, top });
	}, [open]);

	useEffect(() => {
		const query = window.matchMedia('(max-width: 768px)');
		const sync = (): void => setNarrow(query.matches);
		sync();
		query.addEventListener('change', sync);
		return () => query.removeEventListener('change', sync);
	}, []);

	useEffect(() => {
		if (!open) return;
		function onKeyDown(event: KeyboardEvent): void {
			if (event.key !== 'Escape') return;
			closeAssistPanel();
		}
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [open]);

	function onHeaderPointerDown(event: PointerEvent): void {
		const target = event.target instanceof Element ? event.target : null;
		if (target?.closest('.assist-panel-close')) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		const node = panel.current;
		if (!node) return;
		drag.current = { dx: event.clientX - node.offsetLeft, dy: event.clientY - node.offsetTop };
		header.current?.setPointerCapture(event.pointerId);
		event.preventDefault();
	}

	function onHeaderPointerMove(event: PointerEvent): void {
		const session = drag.current;
		if (!session) return;
		setPosition({
			left: Math.max(0, event.clientX - session.dx),
			top: Math.max(0, event.clientY - session.dy),
		});
	}

	function onHeaderPointerUp(event: PointerEvent): void {
		drag.current = null;
		if (header.current?.hasPointerCapture(event.pointerId)) {
			header.current.releasePointerCapture(event.pointerId);
		}
	}

	function readNumber(event: Event, min: number, max: number, fallback: number, apply: (value: number) => void): void {
		const parsed = Number.parseInt((event.target as HTMLInputElement).value, 10);
		apply(Number.isNaN(parsed) ? fallback : Math.max(min, Math.min(max, parsed)));
	}

	const showBrush = currentTool === 'brush' || currentTool === 'default';
	const showEraser = currentTool === 'eraser';
	const showSelect = currentTool === 'select';
	const showEmpty = currentTool === 'performance';

	if (!open && !dialog) return null;

	return createPortal(
		<>
			{open && narrow ? (
				<div
					class="assist-panel-mask"
					id="assist-panel-mask"
					style="display:block !important;position:fixed;inset:0;z-index:100299;background:rgba(0,0,0,0.32)"
					onClick={closeAssistPanel}
				/>
			) : null}
			{open ? (
				<div
					class="assist-panel"
					id="assist-panel"
					ref={panel}
					aria-hidden="false"
					style={`left:${position.left}px;top:${position.top}px`}
				>
					<div
						class="assist-panel-header"
						id="assist-panel-header"
						ref={header}
						onPointerDown={onHeaderPointerDown}
						onPointerMove={onHeaderPointerMove}
						onPointerUp={onHeaderPointerUp}
						onPointerCancel={onHeaderPointerUp}
					>
						<i class="fa-solid fa-wand-magic-sparkles" style="margin-right:6px;" />
						<span>创作辅助</span>
						<button
							class="assist-panel-close"
							id="assist-panel-close"
							title="关闭"
							onClick={(event) => {
								event.stopPropagation();
								closeAssistPanel();
							}}
						>
							&times;
						</button>
					</div>
					<div class="assist-panel-body">
						<div
							class="assist-section"
							id="assist-section-brush"
							style={showBrush ? undefined : 'display:none;'}
						>
							<div class="assist-tabs">
								<button
									class={`assist-tab${brush.mode === 'normal' ? ' active' : ''}`}
									data-assist-tab="normal"
									onClick={() => setBrushMode('normal')}
								>
									普通放置
								</button>
								<button
									class={`assist-tab${brush.mode === 'sustain' ? ' active' : ''}`}
									data-assist-tab="sustain"
									onClick={() => setBrushMode('sustain')}
								>
									延音放置
								</button>
							</div>
							<div
								class="assist-tab-body"
								id="assist-tab-normal"
								style={brush.mode === 'normal' ? undefined : 'display:none;'}
							>
								<div class="assist-row">
									<label>音符音量</label>
									<input
										class="assist-number"
										type="number"
										id="assist-normal-velocity"
										min="1"
										max="100"
										step="1"
										value={String(brush.normal.velocity)}
										onInput={(event) => readNumber(event, 1, 100, 100, setNormalVelocity)}
									/>
								</div>
							</div>
							<div
								class="assist-tab-body"
								id="assist-tab-sustain"
								style={brush.mode === 'sustain' ? undefined : 'display:none;'}
							>
								<div class="assist-row">
									<label>预览显示</label>
									<button
										class={`assist-toggle${sustain.preview ? ' active' : ''}`}
										id="assist-sustain-preview"
										type="button"
										onClick={() => setSustainPreview(!sustain.preview)}
									>
										{sustain.preview ? '开' : '关'}
									</button>
								</div>
								<div class="assist-row">
									<label>延音长度 N</label>
									<input
										class="assist-number"
										type="number"
										id="assist-sustain-length"
										min="0"
										max="64"
										step="1"
										value={String(sustain.length)}
										onInput={(event) => readNumber(event, 0, 64, 5, setSustainLength)}
									/>
								</div>
								<div class="assist-row">
									<label>覆盖逻辑</label>
								</div>
								<div class="assist-seg" id="assist-overwrite-seg">
									{[
										['overwrite', '直接覆盖'],
										['shrink', '缩小长度'],
										['skip', '禁止覆盖'],
									].map(([value, label]) => (
										<button
											key={value}
											class={`assist-seg-btn${sustain.overlap === value ? ' active' : ''}`}
											data-assist-overwrite={value}
											onClick={() => setSustainOverlap(value as typeof sustain.overlap)}
										>
											{label}
										</button>
									))}
								</div>
								<div
									class="assist-row"
									id="assist-shrink-gap-row"
									style={sustain.overlap === 'shrink' ? undefined : 'display:none;'}
								>
									<label>留空长度 K</label>
									<input
										class="assist-number"
										type="number"
										id="assist-sustain-gap"
										min="0"
										max="64"
										step="1"
										value={String(sustain.gap)}
										onInput={(event) => readNumber(event, 0, 64, 0, setSustainGap)}
									/>
								</div>
								<div class="assist-row">
									<label>带音量延音</label>
								</div>
								<div class="assist-seg" id="assist-volmode-seg">
									{[
										['off', '关闭'],
										['custom', '自定义淡出'],
										['timbre', '使用音色数据'],
									].map(([value, label]) => (
										<button
											key={value}
											class={`assist-seg-btn${sustain.volumeMode === value ? ' active' : ''}`}
											data-assist-volmode={value}
											onClick={() => setSustainVolumeMode(value as typeof sustain.volumeMode)}
										>
											{label}
										</button>
									))}
								</div>
								<div
									class="assist-fade-options"
									id="assist-fade-options"
									style={sustain.volumeMode === 'custom' ? undefined : 'display:none;'}
								>
									<div class="assist-row">
										<label>最小音量</label>
										<input
											class="assist-number"
											type="number"
											id="assist-sustain-minvel"
											min="1"
											max="100"
											step="1"
											value={String(sustain.minVel)}
											onInput={(event) => readNumber(event, 1, 100, 10, setSustainMinVelocity)}
										/>
									</div>
									<div class="assist-row">
										<label>淡出样式</label>
									</div>
									<div class="assist-seg" id="assist-ease-seg">
										{EASES.map((entry) => (
											<button
												key={entry.value}
												class={`assist-seg-btn${sustain.ease === entry.value ? ' active' : ''}`}
												data-assist-ease={entry.value}
												onClick={() => setSustainEase(entry.value)}
											>
												{entry.label}
											</button>
										))}
									</div>
								</div>
							</div>
						</div>

						<div
							class="assist-section"
							id="assist-section-eraser"
							style={showEraser ? undefined : 'display:none;'}
						>
							<div class="assist-tabs">
								<button
									class={`assist-tab${eraser.mode === 'single' ? ' active' : ''}`}
									data-assist-tab="single"
									onClick={() => setEraserMode('single')}
								>
									单独擦除
								</button>
								<button
									class={`assist-tab${eraser.mode === 'area' ? ' active' : ''}`}
									data-assist-tab="area"
									onClick={() => setEraserMode('area')}
								>
									区域清除
								</button>
								<button
									class={`assist-tab${eraser.mode === 'chain' ? ' active' : ''}`}
									data-assist-tab="chain"
									onClick={() => setEraserMode('chain')}
								>
									连续清除
								</button>
							</div>
							<div
								class="assist-tab-body"
								id="assist-tab-single"
								style={eraser.mode === 'single' ? undefined : 'display:none;'}
							>
								<div class="assist-row">
									<label>点击或拖动以删除单个音符</label>
								</div>
							</div>
							<div
								class="assist-tab-body"
								id="assist-tab-area"
								style={eraser.mode === 'area' ? undefined : 'display:none;'}
							>
								<div class="assist-row">
									<label>清除半径 R</label>
									<input
										class="assist-number"
										type="number"
										id="assist-area-radius"
										min="0"
										max="32"
										step="1"
										value={String(eraser.area.radius)}
										onInput={(event) => readNumber(event, 0, 32, 3, setAreaRadius)}
									/>
								</div>
								<div class="assist-row">
									<label>区域形状</label>
								</div>
								<div class="assist-seg" id="assist-area-shape-seg">
									{[
										['circle', '圆形'],
										['square', '正方形'],
									].map(([value, label]) => (
										<button
											key={value}
											class={`assist-seg-btn${eraser.area.shape === value ? ' active' : ''}`}
											data-assist-shape={value}
											onClick={() => setAreaShape(value as typeof eraser.area.shape)}
										>
											{label}
										</button>
									))}
								</div>
							</div>
							<div
								class="assist-tab-body"
								id="assist-tab-chain"
								style={eraser.mode === 'chain' ? undefined : 'display:none;'}
							>
								<div class="assist-row">
									<label>同类判定 (AND)</label>
								</div>
								<div class="assist-seg assist-chain-seg" id="assist-chain-similar-seg">
									{CHAIN_FIELDS.map((field) => (
										<button
											key={field.key}
											class={`assist-seg-btn${eraser.chain.sim[field.key] ? ' active' : ''}`}
											data-assist-similar={field.key}
											onClick={() => setChainSimilarity(field.key, !eraser.chain.sim[field.key])}
										>
											{field.label}
										</button>
									))}
								</div>
								<div class="assist-row">
									<label>数量限制</label>
									<input
										class="assist-number"
										type="number"
										id="assist-chain-limit"
										min="1"
										max="1024"
										step="1"
										value={String(eraser.chain.limit)}
										onInput={(event) => readNumber(event, 1, 1024, 64, setChainLimit)}
									/>
								</div>
							</div>
						</div>

						<div
							class="assist-section"
							id="assist-section-select"
							style={showSelect ? undefined : 'display:none;'}
						>
							<div class="assist-func-block">
								<div class="assist-func-title">
									<i class="fa-solid fa-fill-drip" /> 延音填充
								</div>
								<div class="assist-func-desc">可视化调整间隔，实时预览填充后的疏密</div>
								<button
									class="assist-apply-btn"
									id="assist-open-sustain-fill"
									type="button"
									onClick={() => runCommand('assist.sustainFill')}
								>
									打开设置…
								</button>
							</div>
							<div class="assist-func-block">
								<div class="assist-func-title">
									<i class="fa-solid fa-eraser" /> 清除延音
								</div>
								<div class="assist-func-desc">拖动滑块选择留空长度，预览截短效果</div>
								<button
									class="assist-apply-btn"
									id="assist-open-clear-sustain"
									type="button"
									onClick={() => runCommand('assist.clearSustain')}
								>
									打开设置…
								</button>
							</div>
							<div class="assist-func-block">
								<div class="assist-func-title">
									<i class="fa-solid fa-music" /> 音调偏移
								</div>
								<div class="assist-func-desc">用半音轨拖动选择升降幅度，支持预设</div>
								<button
									class="assist-apply-btn"
									id="assist-open-pitch-shift"
									type="button"
									onClick={() => runCommand('assist.pitchShift')}
								>
									打开设置…
								</button>
							</div>
							<div class="assist-func-block">
								<div class="assist-func-title">
									<i class="fa-solid fa-arrows-up-down" /> 上下起伏
								</div>
								<div class="assist-func-desc">在音轨矩阵中点亮每个音符的目标轨</div>
								<button
									class="assist-apply-btn"
									id="assist-open-arpeggio"
									type="button"
									onClick={() => runCommand('assist.arpeggio')}
								>
									打开设置…
								</button>
							</div>
							<button
								class="assist-find-btn"
								id="assist-find-btn"
								type="button"
								onClick={() => {
									closeAssistPanel();
									runCommand('find.open');
								}}
							>
								<i class="fa-solid fa-magnifying-glass" style="margin-right:6px;" />查找音符
							</button>
						</div>

						<div
							class="assist-section"
							id="assist-section-empty"
							style={showEmpty ? undefined : 'display:none;'}
						>
							<div class="assist-empty">该工具暂无创作辅助功能</div>
						</div>
					</div>
				</div>
			) : null}
			<AssistDialogHost />
		</>,
		document.body,
	);
}

function AssistDialogHost() {
	const kind = assistDialog.value;
	if (kind === null) return null;
	const close = (): void => {
		closeAssistDialog();
	};
	if (kind === 'sustain-fill') return <SustainFillDialog onClose={close} />;
	if (kind === 'clear-sustain') return <ClearSustainDialog onClose={close} />;
	if (kind === 'pitch-shift') return <PitchShiftDialog onClose={close} />;
	return <ArpeggioDialog onClose={close} />;
}
