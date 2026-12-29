import { describe, expect, it } from 'vitest';
import { boxLabelled, button, mountScreen, one, submit, submitTwice } from '../area/area.testing';
import { START_SENDING } from '../area/copy';
import { NEXT_START_FORM } from '../area/forms';
import { NextCampaign } from './next-campaign';

// Create campaign for a signed-in supporter: campaign boxes without name/email, spam check slot,
// start note, intent=start submission, double-submit guard, and whole-form refusal alert.

function mountNext(over: Partial<Parameters<typeof NextCampaign>[0]> = {}) {
	return mountScreen(() => (
		<NextCampaign
			orgName="Harbor Light"
			listHref="/fundraise/pages"
			here="/fundraise/pages/new"
			sending={false}
			challenge={<div data-challenge="">Spam check</div>}
			{...over}
		/>
	));
}

describe('NextCampaign', () => {
	it('renders the heading, breadcrumbs, campaign boxes without name/email, and start note', () => {
		const { root } = mountNext();
		expect(one(root, 'h1').textContent).toBe('Create campaign');
		const crumbs = [...root.querySelectorAll('nav a')].map((a) => [
			a.textContent,
			a.getAttribute('href')
		]);
		expect(crumbs).toEqual([['My campaigns', '/fundraise/pages']]);
		expect(boxLabelled(root, 'Campaign name')).toBeTruthy();
		expect(boxLabelled(root, 'Story')).toBeTruthy();
		expect(boxLabelled(root, 'Amount to raise')).toBeTruthy();
		expect(root.querySelector('input[name="name"]')).toBeNull();
		expect(root.querySelector('input[name="email"]')).toBeNull();
		expect(root.querySelector('[data-challenge]')?.textContent).toBe('Spam check');
		expect(root.textContent).toContain('Harbor Light');
	});

	it('posts the campaign boxes with intent=start and blocks duplicate submits in one tick', async () => {
		const { root, posted } = mountNext();
		const form = one<HTMLFormElement>(root, `form#${NEXT_START_FORM.id}`);
		boxLabelled(root, 'Campaign name').value = 'Winter coat drive';
		boxLabelled(root, 'Story').value = 'Warm coats for neighbors this winter.';
		boxLabelled(root, 'Amount to raise').value = '500';

		await submitTwice(form);
		expect(posted).toHaveLength(1);
		expect(posted[0]?.get('intent')).toBe('start');
		expect(posted[0]?.get('title')).toBe('Winter coat drive');
	});

	it('shows a whole-form refusal alert tied to the submit button and disables resubmits while sending', async () => {
		const refused = mountNext({ refused: 'too_many' });
		const alert = one(refused.root, `#${NEXT_START_FORM.id}-refused`);
		expect(alert.getAttribute('role')).toBe('alert');
		expect(alert.textContent).toContain('Too many');
		expect(button(refused.root, 'Create campaign').getAttribute('aria-describedby')).toBe(alert.id);

		const sending = mountNext({ sending: true });
		const press = button(sending.root, START_SENDING.press);
		expect(press.getAttribute('aria-busy')).toBe('true');
		await submit(one<HTMLFormElement>(sending.root, `form#${NEXT_START_FORM.id}`));
		expect(sending.posted).toHaveLength(0);
	});
});
