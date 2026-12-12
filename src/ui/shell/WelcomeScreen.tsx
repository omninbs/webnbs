/**
 * The first screen: what the editor offers when nothing is open.
 *
 * It is the previous editor's overlay element for element — the brand column, the ways in, the recent
 * list and the resume row — and it appears only for a session that has nothing to show, because a
 * recovered draft already belongs in the editor rather than behind a welcome card.
 *
 * Presses are command ids and store calls: 新建, 打开 and 导入 go through their file commands, 继续上次
 * restores the draft or the newest stored file, and a recent row opens that stored document. The
 * overlay dismisses itself as soon as a document gains content, so a cancelled picker leaves it up.
 */

import { useEffect, useState } from 'preact/hooks';
import { effect } from '@preact/signals';
import { runCommand } from '@/app/commands';
import { t } from '@/app/i18n';
import {
	hasOpenContent,
	hasRecoverableContent,
	openStored,
	recentDocuments,
	restorableProject,
	resumeLast,
	type RestorableProject,
} from '@/app/store/documents';
import { toast } from '@/app/store/ui';
import logoUrl from '@/assets/logo.png';

export function WelcomeScreen() {
	const [open, setOpen] = useState(() => !hasRecoverableContent());
	const [logoMissing, setLogoMissing] = useState(false);

	// The overlay belongs to an empty session: the first document that gains content dismisses it.
	useEffect(
		() =>
			effect(() => {
				if (hasOpenContent()) setOpen(false);
			}),
		[],
	);

	if (!open) return null;

	const restorable = restorableProject();
	const recents = recentDocuments();

	const createNew = (): void => {
		setOpen(false);
		runCommand('file.new');
	};

	const resume = (): void => {
		if (!resumeLast()) toast(t('暂无可恢复的项目'), 'error');
	};

	const openRecent = (id: string): void => {
		if (!openStored(id)) toast(t('本地数据已被清理'), 'error');
	};

	return (
		<div class="welcome-overlay" id="welcome-screen">
			<div class="welcome-card" role="dialog" aria-label={t('欢迎使用 webnbs')}>
				<div class="welcome-side">
					{logoMissing ? (
						<div
							class="welcome-logo"
							style="display:flex;align-items:center;justify-content:center"
						>
							<i class="fa-solid fa-music" style="font-size:72px;color:var(--accent)" />
						</div>
					) : (
						<img
							class="welcome-logo"
							src={logoUrl}
							alt="webnbs"
							onError={() => setLogoMissing(true)}
						/>
					)}
					<h2 class="welcome-title">webnbs</h2>
					<p class="welcome-version">
						<span class="welcome-version-label">{t('版本')}</span>
						<span id="welcome-version">{__APP_VERSION__}</span>
					</p>
					<p class="welcome-version-state">{t('已为最新版本！')}</p>
					<p class="welcome-tagline">{t('一个开源的 Minecraft 音乐制作软件')}</p>
					<a
						class="welcome-link"
						href="https://webnbs.com"
						target="_blank"
						rel="noopener noreferrer"
					>
						webnbs.com
					</a>
					<div class="welcome-social">
						<p class="welcome-social-title">{t('关注 webnbs：')}</p>
						<p class="welcome-social-row">
							<a
								href="https://github.com/COM1919/MiauNoteBlock"
								target="_blank"
								rel="noopener noreferrer"
							>
								GitHub
							</a>
							<span class="welcome-sep">|</span>
							<a href="mailto:3451392772@qq.com">{t('反馈邮箱')}</a>
							<span class="welcome-sep">|</span>
							<a
								class="welcome-social-text"
								href="https://qm.qq.com/q/HY3Wxsgy0"
								target="_blank"
								rel="noopener noreferrer"
							>
								QQ 群 2156069838
							</a>
						</p>
					</div>
				</div>

				<div class="welcome-main">
					<p class="welcome-prompt">{t('要做什么？')}</p>

					<button class="welcome-action" id="welcome-new" type="button" onClick={createNew}>
						<i class="fa-solid fa-plus" />
						<span>{t('创建歌曲')}</span>
					</button>

					<button
						class="welcome-action"
						id="welcome-open"
						type="button"
						onClick={() => runCommand('file.open')}
					>
						<i class="fa-solid fa-folder-open" />
						<span>{t('打开歌曲')}</span>
					</button>

					<div class="welcome-recent">
						<p class="welcome-recent-title">{t('最近歌曲：')}</p>
						<div class="welcome-recent-list" id="welcome-recent-list">
							{recents.length === 0 ? (
								<div class="welcome-recent-empty">{t('暂无最近打开的项目')}</div>
							) : (
								recents.map((entry) => (
									<button
										key={entry.id}
										type="button"
										class={`welcome-recent-item${entry.missing ? ' missing' : ''}`}
										disabled={entry.missing}
										onClick={() => openRecent(entry.id)}
									>
										<span
											class="welcome-recent-name"
											title={
												entry.missing ? t('本地数据已被清理') : entry.name
											}
										>
											{entry.name}
										</span>
										<span class="welcome-recent-time">
											{formatRelativeTime(entry.ts) || entry.date}
										</span>
									</button>
								))
							)}
						</div>
					</div>

					<a
						class="welcome-action"
						id="welcome-community"
						href="https://bbs.webnbs.com"
						target="_blank"
						rel="noopener noreferrer"
					>
						<i class="fa-solid fa-comments" />
						<span class="welcome-action-text">
							<span class="welcome-action-title">
								{t('红石音乐社区')}
								<span class="welcome-new-badge">NEW</span>
							</span>
							<span class="welcome-action-sub">{t('前往 bbs.webnbs.com')}</span>
						</span>
					</a>

					<button
						class="welcome-action"
						id="welcome-midi"
						type="button"
						onClick={() => runCommand('file.importMidi')}
					>
						<i class="fa-solid fa-file-audio" />
						<span>{t('从 MIDI 文件生成')}</span>
					</button>

					<button
						class="welcome-action welcome-action-primary"
						id="welcome-resume"
						type="button"
						disabled={!restorable}
						style={restorable ? undefined : 'opacity:0.45;cursor:default'}
						onClick={resume}
					>
						<i class="fa-solid fa-clock-rotate-left" />
						<span>{t('打开上一次的项目')}</span>
						<span class="welcome-resume-hint" id="welcome-resume-hint">
							{restorable ? resumeHint(restorable) : t('暂无记录')}
						</span>
					</button>
				</div>
			</div>
		</div>
	);
}

/** The resume row's hint: how old the recoverable project is and how much it holds. */
function resumeHint(target: RestorableProject): string {
	const count = `${target.noteCount} ${t('音符')}`;
	const when = formatRelativeTime(target.savedAt);
	return when ? `${when} · ${count}` : count;
}

/** Age of a stored timestamp in the previous editor's wording; empty when it has no timestamp. */
function formatRelativeTime(ts: number): string {
	if (!ts || typeof ts !== 'number') return '';
	const minutes = Math.floor(Math.max(0, Date.now() - ts) / 60_000);
	if (minutes < 1) return t('刚刚');
	if (minutes < 60) return `${minutes} ${t('分钟前')}`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours} ${t('小时前')}`;
	const days = Math.floor(hours / 24);
	if (days < 7) return `${days} ${t('天前')}`;
	if (days < 30) return `${Math.floor(days / 7)} ${t('周前')}`;
	const months = Math.floor(days / 30);
	if (months < 12) return `${months} ${t('个月前')}`;
	return `${Math.floor(months / 12)} ${t('年前')}`;
}
