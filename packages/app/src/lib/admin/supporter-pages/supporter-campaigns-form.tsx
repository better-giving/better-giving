import { useId, useState } from 'react';
import { Refusal } from '$lib/admin/refusal';
import { Decision, refusalOf, type ReviewAction, reviewBody, SETTING } from './supporter-pages';
import type { SupporterTabData } from './supporter-tab';

export function SupporterCampaignsForm({
	tab,
	reviewAction
}: {
	tab: SupporterTabData;
	reviewAction: ReviewAction;
}) {
	const id = useId();
	const [waiting, setWaiting] = useState<readonly string[] | null>(null);
	const { pending, answer } = reviewAction;
	// the route keeps the last answer across a change of tab, and by then the list is read again.
	const [openingAnswer] = useState(answer);
	const old = answer === openingAnswer;
	// another form being sent holds the switch, and only its own says it is saving.
	const saving = pending && reviewAction.sending === SETTING.id;
	if (!tab.enabled && waiting) setWaiting(null);
	return (
		<div>
			<label className="ds-switch-field ds-switch-field-inline">
				<span className="ds-switch-label" id={`${id}-label`}>
					Let supporters start campaigns
				</span>
				<input
					type="checkbox"
					// biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox carries its own checked state (switch-css.usage.md).
					role="switch"
					className="ds-switch"
					aria-labelledby={`${id}-label`}
					aria-describedby={`${id}-refusal`}
					aria-busy={saving || undefined}
					aria-disabled={pending || undefined}
					checked={tab.enabled}
					onChange={() => {
						if (pending) return;
						if (tab.enabled) setWaiting(tab.waitingIds);
						else reviewAction.submit(reviewBody(SETTING, { enabled: 'on', ids: '', message: '' }));
					}}
				/>
				<span role="status" className="ds-sr-only">
					{saving
						? 'Saving…'
						: !old && answer?.landed === 'updated'
							? `Supporter campaigns turned ${tab.enabled ? 'on' : 'off'}.`
							: ''}
				</span>
			</label>
			<Refusal className="adm-under" id={`${id}-refusal`}>
				{waiting || old ? null : refusalOf(SETTING, reviewAction)}
			</Refusal>
			{waiting && (
				<Decision
					reviewAction={reviewAction}
					id={SETTING.id}
					waiting={waiting.length}
					title="Turn off supporter campaigns?"
					confirm="Turn off"
					onCancel={() => setWaiting(null)}
					messageLabel={`Message to the waiting ${waiting.length === 1 ? 'supporter' : 'supporters'}`}
				>
					<input type="hidden" name="ids" value={waiting.join(',')} />
					<p className="adm-prose">
						Live campaigns will stay as they are. Supporters won’t be able to start new campaigns or
						send changes to live ones.
					</p>
				</Decision>
			)}
		</div>
	);
}
