import sample from '../samples/gift_refunded.json' with { type: 'json' };
import { hookTrigger } from './hook.js';

export default hookTrigger({
	key: 'gift_refunded',
	noun: 'Refund',
	label: 'Gift Refunded',
	description:
		'Triggers when your organization refunds a gift, loses a dispute or receives a bank return. Refunds set source to refund, and lost disputes and bank returns set source to dispute. For disputes and bank returns, occurred_at is the opening time, or the closing time if the opening was never recorded, and delivery can follow weeks later. This event includes the full gift and can arrive before New Gift. A refund that fails after delivery sends no follow-up event. New source values may be added without changing existing ones.',
	sample
});
