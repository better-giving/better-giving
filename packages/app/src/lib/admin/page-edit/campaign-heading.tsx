import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { useId, useState } from 'react';
import { useSubmit } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { LinkBox } from '$lib/admin/link-box';
import { Refusal } from '$lib/admin/refusal';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import type { PageStatus } from '$lib/page/edit-forms';
import { PUBLISHED, PUBLISHED_FORM_ID } from '$lib/page/publish-form';
import { PageLinks } from './home-page-links';
import { formRefusal, useScreenAnswer, useScreenWrite } from './section-card';

// the head of a campaign's edit screen, over its tabs: the campaign's name and one group of controls.
// the group is the Published switch, which says whether donors can open the campaign's page, and
// beside it the link that opens that page.
//
// the switch posts at once, the value wanted against the version drawn
// ($lib/server/pages/published.ts), and shows that value while it is on its way. a press that did
// not land leaves the switch where the campaign stands. why is said under the row, clear of the
// controls, and the switch is described by it. the switch is held while any write from the screen is
// in flight, and keeps the focus throughout.
//
// pressing the switch does not move it: at the row's end, Preview page is given the room that View
// page and its copy press take. the address a blocked copy leaves stands under the row. while the
// copy press says "Copy blocked" it is wider, and only then does the switch move over.

type CampaignHeadingProps = {
	readonly name: string;
	readonly status: PageStatus;
	/** the page's version the screen was drawn at. */
	readonly version: number;
	/** the site origin used to copy the full public link. */
	readonly origin: string;
};

export function CampaignHeading({ name, status, version, origin }: CampaignHeadingProps) {
	const id = useId();
	const submit = useSubmit();
	const { writing, posted, body } = useScreenWrite();
	const refusal = formRefusal({ id: PUBLISHED_FORM_ID }, useScreenAnswer());
	const moving = posted === PUBLISHED_FORM_ID;
	const url =
		status.published && status.address !== null ? new URL(status.address, origin).href : null;
	// the address whose copy the clipboard refused, so a campaign moved to another link drops its box,
	// as a press of the switch does.
	const [blocked, setBlocked] = useState<string | null>(null);
	const on = moving ? body?.get(PUBLISHED) === 'on' : status.published;

	const press = (wanted: boolean) => {
		if (writing) return;
		setBlocked(null);
		const next = new FormData();
		next.set(WHICH_FORM, PUBLISHED_FORM_ID);
		next.set(RECORD_VERSION, String(version));
		next.set(PUBLISHED, wanted ? 'on' : 'off');
		submit(next, { method: 'post', preventScrollReset: true });
	};

	const controls = (
		<div className="adm-edit-actions">
			<label className="ds-switch-field ds-switch-field-inline">
				<span className="ds-switch-label" id={`${id}-label`}>
					Published
				</span>
				<input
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
			{url !== null && status.address !== null ? (
				<PageLinks
					key={status.address}
					href={status.address}
					url={url}
					onBlocked={() => setBlocked(url)}
				/>
			) : (
				<a
					href={status.preview}
					target="_blank"
					rel="noopener"
					aria-label="Preview page, opens in a new tab"
				>
					Preview page
				</a>
			)}
		</div>
	);

	return (
		<div className="adm-edit-header">
			<ScreenHeading
				title={name}
				status={status.ended ? <StatusWord tone="note">Ended</StatusWord> : undefined}
				primary={controls}
			/>
			<Refusal id={`${id}-refusal`}>{moving ? null : refusal}</Refusal>
			{url !== null && blocked === url ? <LinkBox url={url} label="Page link" /> : null}
		</div>
	);
}
