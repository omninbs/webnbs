/**
 * About surface: what the app is, which build is running and under which licence it is offered.
 *
 * The card is the legacy about popup: the brand block with the application mark, the short
 * capability line, then the facts. The version comes from the build define and the licence mirrors
 * `package.json`; the project has no published remote, so no repository is listed, and nothing here
 * touches the network.
 *
 * Closing goes through the host's handler, so the dialog stack stays the only owner of what is
 * open.
 */

import { useState } from 'preact/hooks';
import { t } from '@/app/i18n';
import { Button, Dialog } from '@/ui/primitives';
import type { DialogViewProps } from './DialogHost';
import logoUrl from '@/assets/logo.png';

/** Mirrors the `license` field of `package.json`. */
const LICENSE = 'AGPL-3.0-only';

export function AboutDialog({ onClose }: DialogViewProps) {
	const [logoMissing, setLogoMissing] = useState(false);
	return (
		<Dialog
			title={t('关于 webnbs')}
			icon="fa-circle-info"
			width={380}
			bodyClass="about-body"
			onClose={onClose}
			closeLabel={t('关闭')}
			footer={
				<Button variant="primary" class="about-close-btn" onClick={onClose}>
					{t('关闭')}
				</Button>
			}
		>
			<div class="about-brand">
				{logoMissing ? (
					<div class="about-logo" style="display:flex;align-items:center;justify-content:center;">
						<i class="fa-solid fa-music" style="font-size:34px;color:var(--accent);" />
					</div>
				) : (
					<img
						class="about-logo"
						src={logoUrl}
						alt="webnbs"
						onError={() => setLogoMissing(true)}
					/>
				)}
				<div class="about-brand-copy">
					<h3>webnbs</h3>
					<p>{t('基于 Web 的 Minecraft 音符盒编辑器')}</p>
				</div>
			</div>
			<div class="about-details">
				<p class="about-capabilities">{t('支持 NBS 格式导入/导出、MIDI 导入和钢琴卷帘编辑')}</p>
				<p>
					{t('版本:')} <strong>{__APP_VERSION__}</strong>
				</p>
				<p>
					{t('开发者:')} <strong>COM1919</strong>
				</p>
				<p>
					{t('QQ群:')}{' '}
					<a href="https://qm.qq.com/q/HY3Wxsgy0" target="_blank" rel="noopener noreferrer">
						<strong>2156069838</strong>
					</a>
				</p>
				<p>
					{t('反馈邮箱:')}{' '}
					<a href="mailto:3451392772@qq.com">3451392772@qq.com</a>
				</p>
				<p>
					{t('开源地址:')}{' '}
					<a
						href="https://github.com/COM1919/MiauNoteBlock"
						target="_blank"
						rel="noopener noreferrer"
					>
						github.com/COM1919/MiauNoteBlock{' '}
						<i class="fa-solid fa-arrow-up-right-from-square" />
					</a>
				</p>
				<p>
					{t('许可证')}: <strong>{LICENSE}</strong>
				</p>
			</div>
		</Dialog>
	);
}
