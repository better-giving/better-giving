import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type Box, boxErrorId } from '../use-admin-form';

// whether a donation form asks the donor for a contribution beside their gift.
//
// one of the group components — see ./name-fields.tsx for why each takes its own boxes rather than
// a form, and why the frame around it is the mounting screen's. the section heading is the
// screen's too, so this group draws the switch row, its refusal and the footer, and nothing above.
//
// the row is the registry's switch row as packages/operator/src/registry/styles/switch-css.usage.md
// writes it: one `<label>` holding the words and a native checkbox with `role="switch"`, named by
// the label and described by the hint through ids, since the hint inside the same label would
// otherwise join the name. a native checkbox posts its name only while ticked, so an unticked
// switch submits no key and absence is the value (AGENTS.md → Forms).
//
// the switch is staged: a flip changes nothing until the screen's own Save. the hint says what the
// staged position means, so it follows the box as it is flipped rather than the stored value.

const LABEL = 'Ask for a contribution';
const HINT_ON = 'Turning this off applies a 1.5% base fee to every gift.';
const HINT_OFF = 'A 1.5% base fee applies to every gift.';

/** the switch's box: conform's id, name and messages, and whether the record has it on. */
type SwitchBox = Pick<Box, 'id' | 'name' | 'errors'> & {
	/** the stored value the box is seeded with. */
	readonly checked: boolean;
};

type FormContributionFieldsProps = {
	readonly box: SwitchBox;
	/**
	 * the group's own submit, at the foot of the group it saves. absent where a screen has one submit
	 * for every group.
	 */
	readonly footer?: ReactNode;
};

export function FormContributionFields({ box, footer }: FormContributionFieldsProps) {
	const input = useRef<HTMLInputElement>(null);
	const [on, setOn] = useState(box.checked);

	// the box is uncontrolled, so the hint is read off it: once at hydration, which catches a flip
	// made before script arrived, and after every reset of its form — the reset a landed save runs
	// (`useAdminForm` in ../use-admin-form.ts) puts the box back on its new seed and fires no
	// `change`. a browser fires `reset` before it puts the boxes back, so the box is read on the
	// task after.
	useEffect(() => {
		const box = input.current;
		if (!box) return;
		setOn(box.checked);
		const form = box.form;
		if (!form) return;
		let settling: ReturnType<typeof setTimeout> | undefined;
		const reset = () => {
			clearTimeout(settling);
			settling = setTimeout(() => setOn(box.checked), 0);
		};
		form.addEventListener('reset', reset);
		return () => {
			form.removeEventListener('reset', reset);
			clearTimeout(settling);
		};
	}, []);

	const labelId = `${box.id}-label`;
	const hintId = `${box.id}-hint`;
	const errorId = boxErrorId(box.id);
	const error = box.errors?.[0];

	return (
		<>
			<label className="ds-switch-field">
				<span className="ds-switch-text">
					<span className="ds-switch-label" id={labelId}>
						{LABEL}
					</span>
					<span className="ds-switch-hint" id={hintId}>
						{on ? HINT_ON : HINT_OFF}
					</span>
				</span>
				<input
					ref={input}
					type="checkbox"
					// biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox carries its checked state itself, and the registry's switch writes no `aria-checked` (switch-css.usage.md).
					role="switch"
					className="ds-switch"
					id={box.id}
					name={box.name}
					defaultChecked={box.checked}
					aria-labelledby={labelId}
					aria-describedby={error === undefined ? hintId : `${hintId} ${errorId}`}
					aria-invalid={error === undefined ? undefined : true}
					onChange={(event) => setOn(event.currentTarget.checked)}
				/>
			</label>

			{/* handed over as a node so a sentence marking a value with backticks draws it as code
			    (`@better-giving/operator/code-spans`). */}
			{error === undefined ? null : (
				<FieldMessage id={errorId}>
					<MarkedText text={error} />
				</FieldMessage>
			)}

			{footer ? <div className="adm-actions">{footer}</div> : null}
		</>
	);
}
