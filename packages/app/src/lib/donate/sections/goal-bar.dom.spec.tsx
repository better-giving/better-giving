import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GoalBar } from './goal-bar';

// the goal bar wears the registry's progress-css (packages/operator/src/registry/styles): a
// progressbar named and valued in percent, the fill sized inline, the state on the track. the rule
// for the percent is in ./goal-bar.tsx.

const money = { locale: 'en-US', currency: 'USD' };

function bar(raisedMinor: number, endsAt: string | null = null) {
	const host = document.createElement('div');
	host.innerHTML = renderToStaticMarkup(
		<GoalBar goal={{ raisedMinor, goalMinor: 100_000, endsAt }} money={money} />
	);
	const track = host.querySelector<HTMLElement>('[role="progressbar"]');
	const fill = track?.querySelector<HTMLElement>('.ds-progress-fill');
	if (!track || !fill) throw new Error('no progressbar drawn');
	return {
		state: track.getAttribute('data-state'),
		label: track.getAttribute('aria-label'),
		now: track.getAttribute('aria-valuenow'),
		text: track.getAttribute('aria-valuetext'),
		width: fill.style.width,
		meta: host.querySelector('.page-goal-meta')
			? [...host.querySelectorAll('.page-goal-meta > p')].map((p) => p.textContent)
			: null,
		endsClass: host.querySelector('.page-goal-meta > .page-goal-ends')?.textContent ?? null,
		everything: host.textContent ?? '',
		hasLabel: host.querySelector('.ds-progress-label') !== null
	};
}

describe('the whole percent, rounded down', () => {
	it('draws a part-way bar with no state and no percentage label', () => {
		expect(bar(25_000)).toMatchObject({
			state: null,
			now: '25',
			text: '25% of the goal',
			width: '25%',
			hasLabel: false
		});
	});

	it('sizes a fractional share by the same whole percent it announces', () => {
		expect(bar(33_300)).toMatchObject({ state: null, now: '33', width: '33%' });
	});

	it('leaves a bar just under the goal short of full and not met', () => {
		expect(bar(99_960)).toMatchObject({
			state: null,
			now: '99',
			text: '99% of the goal',
			width: '99%',
			meta: null
		});
	});

	it('marks a tiny nonzero total empty, as nothing yet', () => {
		expect(bar(40)).toMatchObject({ state: 'empty', now: '0', width: '0%' });
		expect(bar(0)).toMatchObject({ state: 'empty', now: '0', width: '0%' });
	});

	it('marks a bar exactly at the goal met', () => {
		expect(bar(100_000)).toMatchObject({
			state: 'met',
			now: '100',
			text: '100% of the goal',
			width: '100%',
			meta: ['Goal reached']
		});
	});

	it('keeps a bar past the goal full and says the real figure', () => {
		expect(bar(150_000)).toMatchObject({
			state: 'met',
			now: '100',
			text: '150% of the goal',
			width: '100%'
		});
	});
});

it('names the bar and gives the goal reached and the end date a place each', () => {
	const drawn = bar(150_000, 'December 31');
	expect(drawn).toMatchObject({
		label: 'Progress toward the goal',
		text: '150% of the goal',
		meta: ['Goal reached', 'Ends December 31']
	});
	expect(drawn.everything).not.toContain('·');
});

it('draws an end date alone as its own line', () => {
	const drawn = bar(25_000, 'December 31');
	expect(drawn.meta).toEqual(['Ends December 31']);
	expect(drawn.endsClass).toBe('Ends December 31');
	expect(drawn.everything).not.toContain('·');
});
