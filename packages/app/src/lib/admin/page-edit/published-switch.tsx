import { Button } from '@better-giving/operator/components/controls/Button';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { useId } from 'react';
import { useSubmit } from 'react-router';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import type { PageStatus } from '$lib/page/edit-forms';
import { PUBLISHED, PUBLISHED_FORM_ID } from '$lib/page/publish-form';
import { formRefusal, useScreenAnswer, useScreenWrite } from './section-card';

// a campaign's Published switch, over its edit screen's tabs: whether donors can open its page, with
// where the page stands beneath it and the links that open it, each in a new tab.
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
	/** the site address the campaign's link follows — `example.org/`. */
	readonly host: string;
};

export function PublishedSwitch({ status, version, host }: PublishedSwitchProps) {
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
		submit(next, { method: 'post' });
	};

	return (
		<div className="adm-stack adm-stack--tight">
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
					aria-describedby={`${id}-hint ${id}-refusal`}
					aria-busy={moving || undefined}
					aria-disabled={writing || undefined}
					checked={on}
					onChange={(event) => press(event.currentTarget.checked)}
				/>
				<span className="ds-switch-hint" id={`${id}-hint`}>
					{standing(status, host)}
				</span>
			</label>
			<p
				id={`${id}-refusal`}
				role="status"
				className={refusal === null || moving ? 'adm-vh' : undefined}
			>
				{refusal === null || moving ? null : (
					<StatusWord register="momentary" blocked mark="circle-alert">
						{refusal}
					</StatusWord>
				)}
			</p>
			<div className="adm-actions">
				{status.state === 'live' ? null : (
					<Button
						as="a"
						href={status.preview}
						target="_blank"
						rel="noopener"
						markAfter="external-link"
					>
						Preview page
					</Button>
				)}
				{status.published && status.address !== null ? (
					<Button
						as="a"
						href={status.address}
						target="_blank"
						rel="noopener"
						markAfter="external-link"
					>
						View live page
					</Button>
				) : null}
			</div>
		</div>
	);
}

/** what donors get at the campaign's address now. */
function standing(status: PageStatus, host: string): string {
	if (!status.published) return 'Donors can’t see it.';
	if (status.address === null) return 'It has ended, and another campaign uses its link.';
	if (status.state === 'ended') return 'Its page shows that it has ended and takes no gifts.';
	return `Donors can see it at ${host}${status.address.slice(1)}.`;
}
