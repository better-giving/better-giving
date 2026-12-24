import { PageLinks } from './home-page-links';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { useId } from 'react';
import { useSubmit } from 'react-router';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import type { PageStatus } from '$lib/page/edit-forms';
import { PUBLISHED, PUBLISHED_FORM_ID } from '$lib/page/publish-form';
import { formRefusal, useScreenAnswer, useScreenWrite } from './section-card';

// a campaign's Published switch, over its edit screen's tabs: whether donors can open its page, and the link that opens it.
//
// the switch posts at once, the value wanted against the version drawn
// ($lib/server/pages/published.ts), and shows that value while it is on its way. a press that did
// not land leaves the switch where the campaign stands and is said beneath it, in a region that is
// there before it speaks and that the switch is described by. it is held while any write from the
// screen is in flight, and keeps the focus throughout.

type PublishedSwitchProps = {
	readonly status: PageStatus;
	/** the page's version the screen was drawn at. */
	readonly version: number;
	/** the site origin used to copy the full public link. */
	readonly origin: string;
};

export function PublishedSwitch({ status, version, origin }: PublishedSwitchProps) {
	const id = useId();
	const submit = useSubmit();
	const { writing, posted, body } = useScreenWrite();
	const refusal = formRefusal({ id: PUBLISHED_FORM_ID }, useScreenAnswer());
	const moving = posted === PUBLISHED_FORM_ID;
	const on = moving ? body?.get(PUBLISHED) === 'on' : status.published;

	const press = (wanted: boolean) => {
		if (writing) return;
		const next = new FormData();
		next.set(WHICH_FORM, PUBLISHED_FORM_ID);
		next.set(RECORD_VERSION, String(version));
		next.set(PUBLISHED, wanted ? 'on' : 'off');
		submit(next, { method: 'post', preventScrollReset: true });
	};

	return (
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
			<p
				id={`${id}-refusal`}
				role="status"
				className={refusal === null || moving ? 'adm-vh' : undefined}
			>
				{refusal === null || moving ? null : (
					<StatusWord register="momentary" blocked mark="circle-alert">
						Not changed. Try again.
					</StatusWord>
				)}
			</p>

			{status.published && status.address !== null ? (
				<PageLinks
					key={status.address}
					href={status.address}
					url={new URL(status.address, origin).href}
				/>
			) : (
				<a
					href={status.preview}
					target="_blank"
					rel="noopener"
					aria-label="Preview, opens in a new tab"
				>
					Preview
				</a>
			)}
		</div>
	);
}
