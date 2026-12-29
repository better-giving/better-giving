import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { boxLabelled, button, mountScreen, one, submit, submitTwice } from '../area/area.testing';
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

const chooseGoalMode = (root: HTMLElement, mode: 'none' | 'fixed' | 'smart') =>
	act(() => {
		one<HTMLInputElement>(root, `input[name="goal_mode"][value="${mode}"]`).click();
	});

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
		expect(one<HTMLInputElement>(root, 'input[name="goal_mode"][value="none"]').checked).toBe(true);
		expect(boxLabelled(root, 'Amount to raise').closest('[hidden]')).not.toBeNull();
		expect(root.querySelector('input[name="name"]')).toBeNull();
		expect(root.querySelector('input[name="email"]')).toBeNull();
		expect(root.querySelector('[data-challenge]')?.textContent).toBe('Spam check');
		expect(root.textContent).toContain('Harbor Light');
	});

	it('posts No goal when a signed-in supporter leaves the goal untouched', async () => {
		const { root, posted } = mountNext();
		boxLabelled(root, 'Campaign name').value = 'Winter coat drive';
		boxLabelled(root, 'Story').value = 'Warm coats for neighbors this winter.';
		await submit(one<HTMLFormElement>(root, `form#${NEXT_START_FORM.id}`));
		expect(posted).toHaveLength(1);
		expect(posted[0]?.getAll('goal_mode')).toEqual(['none']);
		expect(posted[0]?.getAll('goal').filter(Boolean)).toEqual([]);
	});

	it('reveals the Smart goal note only when Smart goal is selected, and posts Fixed amount when picked', async () => {
		const { root, posted } = mountNext();
		const smartRadio = one<HTMLInputElement>(root, 'input[name="goal_mode"][value="smart"]');
		const noteId = smartRadio
			.getAttribute('aria-describedby')
			?.split(' ')
			.find((id) => id.endsWith('-note'));
		expect(noteId).toBeTruthy();
		expect(one(root, `#${noteId}`).hidden).toBe(true);

		chooseGoalMode(root, 'smart');
		expect(one(root, `#${noteId}`).hidden).toBe(false);
		expect(one(root, `#${noteId}`).textContent).toBe(
			'A smart goal starts at $100 and doubles each time gifts reach it.'
		);

		chooseGoalMode(root, 'fixed');
		expect(one(root, `#${noteId}`).hidden).toBe(true);
		const form = one<HTMLFormElement>(root, `form#${NEXT_START_FORM.id}`);
		boxLabelled(root, 'Campaign name').value = 'Winter coat drive';
		boxLabelled(root, 'Story').value = 'Warm coats for neighbors this winter.';
		boxLabelled(root, 'Amount to raise').value = '500';
		chooseGoalMode(root, 'none');
		expect(new FormData(form).getAll('goal')).toEqual(['']);
		chooseGoalMode(root, 'fixed');
		expect(boxLabelled(root, 'Amount to raise').closest('[hidden]')).toBeNull();
		expect(boxLabelled(root, 'Amount to raise').value).toBe('500');

		await submitTwice(form);
		expect(posted).toHaveLength(1);
		expect(posted[0]?.get('intent')).toBe('start');
		expect(posted[0]?.get('goal_mode')).toBe('fixed');
		expect(posted[0]?.get('goal')).toBe('500');
		expect(posted[0]?.get('title')).toBe('Winter coat drive');
	});

	it('shows a whole-form refusal alert tied to the submit button and disables resubmits while sending', async () => {
		const refused = mountNext({ refused: 'too_many' });
		const alert = one(refused.root, `#${NEXT_START_FORM.id}-refused`);
		expect(alert.getAttribute('role')).toBe('alert');
		expect(alert.textContent).toContain('Too many');
		expect(button(refused.root, 'Create campaign').getAttribute('aria-describedby')).toBe(alert.id);

		const sending = mountNext({ sending: true });
		const press = button(sending.root, 'Create campaign');
		expect(
			[...sending.root.querySelectorAll('[role="status"]')].map((region) => region.textContent)
		).toContain('Keep this tab open while we create your campaign.');
		expect(press.getAttribute('aria-busy')).toBe('true');
		boxLabelled(sending.root, 'Campaign name').value = 'Winter coat drive';
		boxLabelled(sending.root, 'Story').value = 'Warm coats for neighbors this winter.';
		await submit(one<HTMLFormElement>(sending.root, `form#${NEXT_START_FORM.id}`));
		expect(sending.posted).toHaveLength(0);
	});
});
