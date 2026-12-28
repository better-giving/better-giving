import { Button } from '@better-giving/operator/components/controls/Button';
import { Field } from '@better-giving/operator/components/forms/Field';
import {
	LOCK_ACTION_CLASS,
	LockedSection,
	LockNote
} from '@better-giving/operator/components/forms/LockedSection';
import { Mark } from '@better-giving/operator/components/status/Mark';

/*
 * a section that can't be used yet: with a choice of what it needs and a press that leads there, and
 * for a reader who has no way to change it.
 */
export default function FormsLockedSectionPreview() {
	return (
		<div className="adm-stack">
			<LockedSection
				framed
				className="adm-stack"
				lock={{
					need: 'A benefit needs one-time gifts by at least one of these',
					options: [
						{ key: 'card', mark: <Mark name="credit-card" />, label: 'Card' },
						{ key: 'ach', mark: <Mark name="building-2" />, label: 'Bank account' }
					],
					answer: (
						<Button type="button" variant="primary" className={LOCK_ACTION_CLASS}>
							Go to Ways to give
						</Button>
					)
				}}
			>
				<Field id="forms-locked-benefit" label="Benefit" />
			</LockedSection>
			<LockedSection
				framed
				className="adm-stack"
				lock={{
					need: 'A benefit needs one-time gifts by Card',
					answer: <LockNote>Ask whoever set up this site to turn it on.</LockNote>
				}}
			>
				<Field id="forms-locked-member" label="Benefit" />
			</LockedSection>
		</div>
	);
}
