import { describe, expect, it } from 'vitest';
import { WEBHOOK_EVENT_GROUPS, WEBHOOK_EVENT_TYPES } from './catalog';

// the wire names are a receiver's `switch` cases and a destination's stored subscriptions, so the
// list is written out here rather than read back off ./catalog.ts: a rename fails this spec. the
// screen's labels and groups are ../../routes/_app.admin.integrations.webhooks.new.dom.spec.tsx's.

describe('the webhook event catalog', () => {
	it('is the nine wire names, in the order a screen lists them', () => {
		expect(WEBHOOK_EVENT_TYPES).toEqual([
			'gift.made',
			'gift.refunded',
			'gift.dispute_opened',
			'donor.added',
			'donor.updated',
			'recurring_gift.started',
			'recurring_gift.updated',
			'recurring_gift.charge_failed',
			'recurring_gift.ended'
		]);
	});

	// the screen spec reads the groups' labels and never the wire name each one files.
	it('files each wire name under exactly one group, in the catalog’s order', () => {
		expect(WEBHOOK_EVENT_GROUPS.flatMap((group) => group.events.map(([event]) => event))).toEqual(
			WEBHOOK_EVENT_TYPES
		);
	});
});
