import { describe, expect, it } from 'vitest';
import { button, mountScreen, ORG, one, submit, submitTwice } from './area.testing';
import { OpenLink, type OpenLinkProps, PublishClosed } from './open-link';

// the screen a mailed link opens on: one press that spends the link, named by what the link does.

const open = (props: Partial<OpenLinkProps> = {}) =>
	mountScreen(() => (
		<OpenLink org={ORG} purpose="sign_in" token="t0ken" opening={false} {...props} />
	));

describe('opening a mailed link', () => {
	it('names a sign-in link’s press Continue', () => {
		const { root } = open();
		expect(one(root, 'h1').textContent).toBe('Sign in');
		expect(button(root, 'Continue').type).toBe('submit');
	});

	it('names a confirm link’s press explicitly', () => {
		const { root } = open({ purpose: 'confirm' });
		expect(one(root, 'h1').textContent).toBe('Confirm your email');
		expect(button(root, 'Confirm and send for approval').type).toBe('submit');
	});

	it('posts the link’s token', async () => {
		const { root, posted } = open();
		await submit(one<HTMLFormElement>(root, 'main form'));
		expect(posted).toHaveLength(1);
		expect(posted[0]?.get('token')).toBe('t0ken');
	});

	it('posts once on a double press, before the router says the first is out', async () => {
		const { root, posted } = open({ purpose: 'confirm' });
		const form = one<HTMLFormElement>(root, 'main form');
		await submit(form);
		await submit(form);
		expect(posted).toHaveLength(1);
	});

	it.each(['confirm', 'sign_in'] as const)(
		'posts once on two presses in one tick of a %s link',
		async (purpose) => {
			const { root, posted } = open({ purpose });
			await submitTwice(one<HTMLFormElement>(root, 'main form'));
			expect(posted).toHaveLength(1);
			expect(posted[0]?.get('token')).toBe('t0ken');
		}
	);

	it('posts nothing on a press while the opening is out', async () => {
		const { root, posted } = open({ opening: true });
		await submit(one<HTMLFormElement>(root, 'main form'));
		expect(posted).toHaveLength(0);
	});

	it('shows a confirm link’s page, its title and photo, before sending', () => {
		const { root } = open({
			purpose: 'confirm',
			page: { title: 'Keep the pantry trucks running this winter', photo: 'img-1' }
		});
		expect(one(root, 'h2').textContent).toBe('Keep the pantry trucks running this winter');
		const drawn = [...root.querySelectorAll('main img, main button')];
		expect(drawn.map((node) => node.getAttribute('src') ?? node.textContent)).toEqual([
			'img-1',
			'Confirm and send for approval'
		]);
	});

	it('shows a confirm link’s page without a photo when it has none', () => {
		const { root } = open({ purpose: 'confirm', page: { title: 'Pantry run', photo: null } });
		expect(one(root, 'h2').textContent).toBe('Pantry run');
		expect(root.querySelector('main img')).toBeNull();
	});

	it('holds the press while the opening is out', () => {
		const { root } = open({ opening: true });
		expect(button(root, 'Continue').getAttribute('aria-busy')).toBe('true');
	});
});

describe('a confirm link while supporter campaigns are off', () => {
	it('says how long the campaign is kept and the way back to it, with no press to send it', () => {
		const { root } = mountScreen(() => (
			<PublishClosed
				org={ORG}
				held="New campaigns paused"
				deletedAt="2026-11-18T12:00:00.000Z"
				signInHref="/fundraise/sign-in"
				donateHref="/"
			/>
		));
		expect(one(root, 'h1').textContent).toBe('You can’t send your campaign right now');
		expect(one(root, 'main').textContent).toContain(
			'New campaigns paused Your campaign is saved until Nov 18, 2026.'
		);
		expect(root.querySelector('main button')).toBeNull();
		expect([...root.querySelectorAll('main a')].map((a) => a.getAttribute('href'))).toEqual([
			'/fundraise/sign-in',
			'/'
		]);
	});
});
