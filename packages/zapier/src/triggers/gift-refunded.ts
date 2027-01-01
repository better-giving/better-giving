import sample from '../samples/gift_refunded.json' with { type: 'json' };
import { hookTrigger } from './hook.js';

export default hookTrigger({
	key: 'gift_refunded',
	noun: 'Refund',
	label: 'Gift Refunded',
	description:
		'Triggers when your organization refunds a gift, loses a dispute or receives a bank return. Refunds use source "refund". Lost disputes and bank returns use "dispute". For disputes, occurred_at is the opening date, or the closing date if the opening was never recorded. Delivery can follow weeks later. This event includes the full gift and can arrive before New Gift. A refund that fails after delivery sends no follow-up event. New sources may appear. Existing source values keep their meanings.',
	sample
});
