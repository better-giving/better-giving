import { InlineChoices } from '@better-giving/operator/components/forms/InlineChoices';

/* a few short choices on one line, as boxes and as radios. in the refused group the edge is on the
   box the sentence names and on no other. */
export default function FormsInlineChoicesPreview() {
	return (
		<div className="adm-stack">
			<div className="adm-named">
				<h3 id="forms-inline-often">How often</h3>
				<InlineChoices
					type="checkbox"
					labelledBy="forms-inline-often"
					errorId="forms-inline-often-err"
					onCheck={() => {}}
					items={[
						{ value: 'one_time', label: 'One-time', checked: true },
						{ value: 'monthly', label: 'Monthly', checked: true, invalid: true },
						{ value: 'yearly', label: 'Yearly', checked: false }
					]}
				/>
				<div className="adm-refusal" id="forms-inline-often-err">
					<p className="adm-refusal__what">Monthly needs a method that repeats</p>
					<p>Tick Card or PayPal, or untick Monthly.</p>
				</div>
			</div>
			<div className="adm-named">
				<h3 id="forms-inline-source">Ways to give</h3>
				<InlineChoices
					type="radio"
					labelledBy="forms-inline-source"
					onCheck={() => {}}
					items={[
						{ value: 'site', label: 'Same as the site', checked: true },
						{ value: 'own', label: 'Just for this form', checked: false }
					]}
				/>
			</div>
		</div>
	);
}
