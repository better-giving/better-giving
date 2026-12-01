import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { GoalBar } from './goal-bar';

// the goal bar wears the registry's progress-css (packages/operator/src/registry/styles): a
// progressbar named and valued in percent, the fill sized inline, the state on the track.

const money = { locale: 'en-US', currency: 'USD' };
const html = (raisedMinor: number, goalMinor = 100_000) =>
	renderToStaticMarkup(<GoalBar goal={{ raisedMinor, goalMinor, endsAt: null }} money={money} />);

it('draws a part-way bar with its percent and no state', () => {
	const out = html(25_000);
	expect(out).toContain('class="ds-progress-track"');
	expect(out).toContain('role="progressbar"');
	expect(out).toContain('aria-valuenow="25"');
	expect(out).toContain('style="width:25.0%"');
	expect(out).not.toContain('data-state');
	expect(out).not.toContain('ds-progress-label');
});

it('marks an empty bar and a met one', () => {
	expect(html(0)).toContain('data-state="empty"');
	const met = html(150_000);
	expect(met).toContain('data-state="met"');
	expect(met).toContain('aria-valuenow="100"');
	expect(met).toContain('Goal reached');
});
