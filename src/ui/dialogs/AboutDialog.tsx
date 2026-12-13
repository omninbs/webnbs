/**
 * About surface: what the app is, which build is running and where it is published.
 *
 * The card is the brand block with the application mark, the short capability line, then the
 * facts. The version comes from the build define and the licence mirrors `package.json`. The only
 * contact channels are the repository and its issue tracker; nothing here touches the network.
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

const REPOSITORY = 'https://github.com/omninbs/webnbs';
const REPOSITORY_LABEL = 'github.com/omninbs/webnbs';
const ISSUES = 'https://github.com/omninbs/webnbs/issues';
const ISSUE_LABEL = 'github.com/omninbs/webnbs/issues';

export function AboutDialog({ onClose }: DialogViewProps) {
	const [logoMissing, setLogoMissing] = useState(false);
	return (
		<Dialog
			title={t('dialog.about.title')}
			icon="fa-circle-info"
			width={380}
			bodyClass="about-body"
			onClose={onClose}
			closeLabel={t('common.close')}
			footer={
				<Button variant="primary" class="about-close-btn" onClick={onClose}>
					{t('common.close')}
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
					<p>{t('dialog.about.tagline')}</p>
				</div>
			</div>
			<div class="about-details">
				<p class="about-capabilities">{t('dialog.about.features')}</p>
				<p>
					{t('dialog.about.version')} <strong>{__APP_VERSION__}</strong>
				</p>
				<p>
					{t('dialog.about.source')}{' '}
					<a href={REPOSITORY} target="_blank" rel="noopener noreferrer">
						{REPOSITORY_LABEL}{' '}
						<i class="fa-solid fa-arrow-up-right-from-square" />
					</a>
				</p>
				<p>
					{t('dialog.about.issues')}{' '}
					<a href={ISSUES} target="_blank" rel="noopener noreferrer">
						{ISSUE_LABEL}{' '}
						<i class="fa-solid fa-arrow-up-right-from-square" />
					</a>
				</p>
				<p>
					{t('dialog.about.license')}: <strong>{LICENSE}</strong>
				</p>
			</div>
		</Dialog>
	);
}
