import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, UNSAFE_ErrorResponseImpl as ErrorResponseImpl } from 'react-router';
import { describe, expect, it, onTestFinished } from 'vitest';
import { ErrorState, readAnswer } from './error-state';

// a failed answer's state, mounted: whichever code it carries, its title takes focus as it is
// drawn, since a boundary draws it only where a navigation landed on the failure and focus would
// otherwise stay on the link that was pressed.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Drawn {
	status: number;
	message: string;
	arrival: string;
}

/** the state over a page whose reading is `read`, under the router its way on is made of. */
async function mount(status: number, message = '', read: () => unknown = () => null) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const pressed = document.createElement('a');
	pressed.href = '/admin/donations/gift-1';
	document.body.appendChild(pressed);
	pressed.focus();
	const root = createRoot(host);
	let redraw: (drawn: Drawn) => void = () => undefined;
	const Stub = createRoutesStub([
		{
			path: '/',
			loader: () => read(),
			HydrateFallback: () => null,
			Component: () => {
				const [drawn, setDrawn] = useState<Drawn>({ status, message, arrival: 'first' });
				redraw = setDrawn;
				return <ErrorState {...drawn} />;
			}
		}
	]);
	const draw = (code: number, said: string, arrival: string) =>
		act(() => redraw({ status: code, message: said, arrival }));
	await act(async () => root.render(<Stub initialEntries={['/']} />));
	onTestFinished(() => {
		act(() => root.unmount());
		host.remove();
		pressed.remove();
	});
	return { host, draw };
}

describe('ErrorState', () => {
	it.each([
		[404, 'Page not found'],
		[403, 'Access denied'],
		[500, 'This page couldn’t load']
	])('focuses the %s’s title as it is drawn', async (status, title) => {
		await mount(status);
		const active = document.activeElement;
		expect(active?.tagName).toBe('H1');
		expect(active?.textContent).toBe(title);
	});

	it.each([404, 403, 500])(
		'marks the %s as the operator page state, so adm.css centres it and keeps its title ringless',
		async (status) => {
			const { host } = await mount(status);
			expect(host.firstElementChild?.classList.contains('adm-pagestate')).toBe(true);
			expect(host.querySelector('h1')?.classList.contains('adm-pagestate__title')).toBe(true);
		}
	);

	/** focus moved off the drawn state, as a press on the page does before the next navigation. */
	function pressElsewhere() {
		const other = document.createElement('button');
		document.body.appendChild(other);
		onTestFinished(() => other.remove());
		other.focus();
	}

	it('focuses the refusal’s title again when a second refusal replaces the first', async () => {
		const { host, draw } = await mount(403);
		pressElsewhere();
		draw(409, 'That gift was already refunded.', 'second');
		expect(document.activeElement).toBe(host.querySelector('h1'));
	});

	it.each([404, 403, 500])(
		'focuses the %s’s title again when another arrival lands on the same failure',
		async (status) => {
			const { host, draw } = await mount(status);
			pressElsewhere();
			draw(status, '', 'second');
			expect(document.activeElement).toBe(host.querySelector('h1'));
		}
	);

	it('leaves focus where it is when the same arrival draws again', async () => {
		const { draw } = await mount(404);
		pressElsewhere();
		const pressed = document.activeElement;
		draw(404, '', 'first');
		expect(document.activeElement).toBe(pressed);
	});

	it.each([404, 403, 500])(
		'says the answer’s own sentence on the %s over the stock one',
		async (status) => {
			const { host } = await mount(status, 'That program was deleted.');
			expect(host.querySelector('.ds-page-state-body')?.textContent).toBe(
				'That program was deleted.'
			);
		}
	);

	it('reads the page again from the 500, busy and pressed once until it lands', async () => {
		let reads = 0;
		let land: (answer: null) => void = () => undefined;
		const { host } = await mount(500, '', () => {
			reads += 1;
			return reads === 1 ? null : new Promise<null>((resolve) => (land = resolve));
		});
		const retry = () => host.querySelector('button');
		expect(retry()?.textContent).toBe('Try again');

		await act(async () => retry()?.click());
		expect(retry()?.textContent).toBe('Trying again…');
		expect(retry()?.getAttribute('aria-busy')).toBe('true');
		await act(async () => retry()?.click());
		expect(reads).toBe(2);

		await act(async () => land(null));
		expect(retry()?.textContent).toBe('Try again');
	});
});

describe('readAnswer', () => {
	it('keeps the sentence an answer was thrown with', () => {
		const thrown = new ErrorResponseImpl(404, '', 'No form here.');
		expect(readAnswer(thrown)).toEqual({ status: 404, message: 'No form here.' });
	});

	// the text react router builds for an address no route answers.
	it('drops react router’s own words for an address nothing answers', () => {
		const thrown = new ErrorResponseImpl(
			404,
			'Not Found',
			'Error: No route matches URL "/admin/x"'
		);
		expect(readAnswer(thrown)).toEqual({ status: 404, message: '' });
	});
});
