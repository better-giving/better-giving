import { Button } from '@better-giving/operator/components/controls/Button';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { useSubmit } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { Refusal } from '$lib/admin/refusal';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import type { PageStatus } from '$lib/page/edit-forms';
import { PUBLISHED, PUBLISHED_FORM_ID } from '$lib/page/publish-form';
import { useTips } from '$lib/use-tips';
import { type CampaignAddress, CampaignLinkDialog } from './campaign-link';
import { formRefusal, useScreenAnswer, useScreenWrite } from './section-card';

// the head of a campaign's edit screen, over its tabs: the campaign's name and one group of controls.
// the group is the Published switch, which says whether donors can open the campaign's page, and
// beside it Campaign link, which opens the page's address and QR code (./campaign-link.tsx). a
// campaign donors can't open has no address to hand out, so Preview page stands there instead.
//
// under 40rem (page-header-css's narrow breakpoint), Campaign link and Preview page collapse to bare
// icon buttons (`ds-icon-bare`, with `link` and `eye` glyphs and `ds-tip` tooltips) so the mobile
// header stays compact.
//
// the switch posts at once, the value wanted against the version drawn
// ($lib/server/pages/published.ts), and shows that value while it is on its way. a press that did
// not land leaves the switch where the campaign stands. why is said under the row, clear of the
// controls, and the switch is described by it. the switch is held while any write from the screen is
// in flight, and keeps the focus throughout.
//
// pressing the switch does not move it: Campaign link and Preview page are one width at every size.

/* page-header-css's 40rem breakpoint, matching PageHeading.jsx. */
const NARROW = '(width < 40rem)';

function subscribeNarrow(changed: () => void) {
	const query = matchMedia(NARROW);
	query.addEventListener('change', changed);
	return () => query.removeEventListener('change', changed);
}
const narrowNow = () => matchMedia(NARROW).matches;
// the server draws the wide header; on a phone the button collapses to a bare icon on hydration.
const narrowOnServer = () => false;

type CampaignHeadingProps = {
	readonly name: string;
	readonly status: PageStatus;
	/** the page's version the screen was drawn at. */
	readonly version: number;
	/** null while donors can't open the campaign. */
	readonly link: CampaignAddress | null;
};

export function CampaignHeading({ name, status, version, link }: CampaignHeadingProps) {
	useTips();
	const id = useId();
	const tipId = `${id}-tip`;
	const narrow = useSyncExternalStore(subscribeNarrow, narrowNow, narrowOnServer);
	const submit = useSubmit();
	const { writing, posted, body } = useScreenWrite();
	const refusal = formRefusal({ id: PUBLISHED_FORM_ID }, useScreenAnswer());
	const moving = posted === PUBLISHED_FORM_ID;
	const [open, setOpen] = useState(false);
	// a campaign closed to donors under the open dialog takes the dialog away, and it stays away when
	// the campaign is published again.
	if (open && link === null) setOpen(false);
	const switchRef = useRef<HTMLInputElement>(null);
	const on = moving ? body?.get(PUBLISHED) === 'on' : status.published;

	const press = (wanted: boolean) => {
		if (writing) return;
		const next = new FormData();
		next.set(WHICH_FORM, PUBLISHED_FORM_ID);
		next.set(RECORD_VERSION, String(version));
		next.set(PUBLISHED, wanted ? 'on' : 'off');
		submit(next, { method: 'post', preventScrollReset: true });
	};

	const action = narrow ? (
		link === null ? (
			<>
				<a
					href={status.preview}
					target="_blank"
					rel="noopener"
					className="ds-icon-bare ds-icon-bare-sm adm-edit-icon"
					data-ds-tip={tipId}
					aria-label="Preview page, opens in a new tab"
				>
					<Mark name="eye" />
				</a>
				<span id={tipId} className="ds-tip" popover="manual" role="tooltip" aria-hidden="true">
					Preview page
				</span>
			</>
		) : (
			<>
				<button
					type="button"
					className="ds-icon-bare ds-icon-bare-sm adm-edit-icon"
					aria-haspopup="dialog"
					data-ds-tip={tipId}
					aria-label="Campaign link"
					onClick={() => setOpen(true)}
				>
					<Mark name="link" />
				</button>
				<span id={tipId} className="ds-tip" popover="manual" role="tooltip" aria-hidden="true">
					Campaign link
				</span>
			</>
		)
	) : link === null ? (
		<Button
			as="a"
			href={status.preview}
			target="_blank"
			rel="noopener"
			aria-label="Preview page, opens in a new tab"
		>
			Preview page
		</Button>
	) : (
		<Button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
			Campaign link
		</Button>
	);

	const controls = (
		<div className="adm-edit-actions">
			<label className="ds-switch-field ds-switch-field-inline">
				<span className="ds-switch-label" id={`${id}-label`}>
					Published
				</span>
				<input
					ref={switchRef}
					type="checkbox"
					// biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox carries its checked state itself, and the registry's switch writes no `aria-checked` (switch-css.usage.md).
					role="switch"
					className="ds-switch"
					aria-labelledby={`${id}-label`}
					aria-describedby={`${id}-refusal`}
					aria-busy={moving || undefined}
					aria-disabled={writing || undefined}
					checked={on}
					onChange={(event) => press(event.currentTarget.checked)}
				/>
			</label>
			{action}
		</div>
	);

	return (
		<>
			<div className="adm-edit-header">
				<ScreenHeading
					title={name}
					status={status.ended ? <StatusWord tone="note">Ended</StatusWord> : undefined}
					primary={controls}
				/>
				<Refusal id={`${id}-refusal`}>{moving ? null : refusal}</Refusal>
			</div>
			{open && link !== null ? (
				<CampaignLinkDialog link={link} onClose={() => setOpen(false)} fallbackFocus={switchRef} />
			) : null}
		</>
	);
}
