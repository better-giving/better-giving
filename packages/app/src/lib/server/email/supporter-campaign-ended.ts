import { supporterCampaignEnded } from '@better-giving/emails';
import { renderEmail } from '@better-giving/emails/render';
import type { MailDeps } from './alert';
import type { SendResult } from './provider';

// a supporter campaign ended by staff, mailed to the supporter. what it says is
// packages/emails/src/templates/supporter-campaign-ended.tsx's; no database here, so the caller
// resolves the organisation's name, figures and optional pinned page address first.

export type SupporterCampaignEndedInput = supporterCampaignEnded.SupporterCampaignEndedData & {
	readonly to: string;
};

/** never throws for a delivery failure: the port's answer is returned as it came. */
export async function sendSupporterCampaignEndedEmail(
	deps: Pick<MailDeps, 'email'>,
	{ to, ...data }: SupporterCampaignEndedInput
): Promise<SendResult> {
	const message = await renderEmail(supporterCampaignEnded.template(data));
	return deps.email.send({ to, ...message });
}
