import {
	type InputHTMLAttributes,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState
} from 'react';
import { RichTextEditor } from '$lib/admin/rich-text/rich-text-editor';
import { plainText } from '$lib/rich-text/document';
import { storyDocument } from '$lib/supporters/story';
import { charactersLeft, counted } from './copy';

// one box of a supporter's form, in the registry's field classes (field-css): the label above, the
// box, then the refusal under it. it is the contract packages/operator's `Field.jsx` keeps —
// `${id}-err` describes the box, `aria-invalid` follows the refusal — drawn without that component's
// `adm-*` classes, which only the /admin sheet (packages/operator/src/styles/adm.css) draws. the
// start form stands on a donor-dressed screen and in the dashboard, so a box wears the registry's
// classes alone, which both link.
//
// conform finds the first refused box by its `name` on the form it owns (`report` in
// @conform-to/dom), so a box needs nothing more than its `name` for a refused submit to land on it.

/** what conform knows of one box, and the sentence its refusal is said in. */
export type BoxState = {
	readonly id: string;
	readonly name: string;
	readonly defaultValue?: string | undefined;
	/** the sentence under the box, or nothing while it is not refused. */
	readonly error?: string | undefined;
};

type Shared = {
	readonly box: BoxState;
	readonly label: string;
};

export function TextField({
	box,
	label,
	prefix,
	...attributes
}: Shared &
	Pick<
		InputHTMLAttributes<HTMLInputElement>,
		| 'type'
		| 'autoComplete'
		| 'inputMode'
		| 'placeholder'
		| 'onKeyDown'
		| 'onInput'
		| 'onCompositionEnd'
	> & {
		/** a sign at the box's start, said by the label rather than read out: the goal's `$`. */
		readonly prefix?: string | undefined;
	}) {
	const { id, name, defaultValue, error } = box;
	const input = useRef<HTMLInputElement>(null);
	const control = (
		<input
			id={id}
			name={name}
			defaultValue={defaultValue}
			ref={input}
			className={prefix === undefined ? 'ds-field-input' : undefined}
			aria-invalid={error ? 'true' : undefined}
			aria-describedby={error ? `${id}-err` : undefined}
			{...attributes}
		/>
	);
	return (
		<div className="ds-field">
			<label className="ds-label" htmlFor={id}>
				{label}
			</label>
			{prefix === undefined ? (
				control
			) : (
				<div className="ds-field-input-container">
					{/* a press on the sign focuses the box, as a press on the label does. */}
					<span
						className="ds-field-affix ds-field-prefix"
						aria-hidden="true"
						onMouseDown={(event) => {
							event.preventDefault();
							input.current?.focus();
						}}
					>
						{prefix}
					</span>
					{control}
				</div>
			)}
			<Refusal id={id} error={error} />
		</div>
	);
}

/**
 * an optional calendar day box, in field-css's classes: `data-required="false"` appends
 * "(optional)" via CSS, and `data-manual-invalid` leaves validity styling to `aria-invalid` so a
 * stored end date still live today is not painted red before submit.
 */
export function DateField({ box, label, min }: Shared & { readonly min?: string | undefined }) {
	const { id, name, defaultValue, error } = box;
	return (
		<div className="ds-field">
			<label className="ds-label" data-required="false" htmlFor={id}>
				{label}
			</label>
			<input
				id={id}
				name={name}
				type="date"
				defaultValue={defaultValue}
				min={min}
				data-manual-invalid=""
				className="ds-field-input"
				aria-invalid={error ? 'true' : undefined}
				aria-describedby={error ? `${id}-err` : undefined}
			/>
			<Refusal id={id} error={error} />
		</div>
	);
}

/** how long the typing has to stop before the count's crossing is said. */
const SETTLED_MS = 1000;

/** the share of the cap from which the counter takes the warning ink (field-css.usage.md). */
const NEAR = 0.9;

function focusIfFirstInvalid(form: HTMLFormElement, id: string) {
	const first = form.querySelector<HTMLElement>('[aria-invalid="true"]');
	if (first?.id === id) first.focus();
}

/**
 * the story’s box: the shared editor with the count of the story's text, in characters, against its
 * cap under it, in field-css's counter. the count is drawn for the eye and describes the box; a crossing into the
 * last tenth of the cap is said once the typing stops, in a status kept on the page.
 */
export function StoryField({ box, label, max }: Shared & { readonly max: number }) {
	const { id, name, defaultValue, error } = box;
	const baseline = useMemo(() => storyDocument(defaultValue ?? ''), [defaultValue]);
	const [story, setStory] = useState(baseline);
	const used = plainText(story).length;
	const [reset, setReset] = useState(0);
	const host = useRef<HTMLDivElement>(null);
	const [said, setSaid] = useState('');
	const settling = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	/** the length last typed, read when the typing stops. */
	const latest = useRef(used);
	useEffect(() => () => clearTimeout(settling.current), []);
	// the editor writes a hidden field. notify Conform after React has committed its new value.
	useEffect(() => {
		if (story === baseline) return;
		host.current
			?.querySelector('input[type="hidden"]')
			?.dispatchEvent(new Event('input', { bubbles: true }));
	}, [story, baseline]);
	// conform finds a hidden input for the story. if it is the first invalid field, a refused submit
	// sends focus to the editable surface instead: at once where the box is refused already, and
	// from the effect under this one where the submit is what refuses it.
	const awaiting = useRef(false);
	const putBack = useEffectEvent(() => {
		clearTimeout(settling.current);
		settling.current = undefined;
		awaiting.current = false;
		setSaid('');
		setStory(baseline);
		setReset((value) => value + 1);
	});
	useEffect(() => {
		const form = host.current?.closest('form');
		if (!form) return;
		const onReset = () => putBack();
		const onSubmit = (event: SubmitEvent) => {
			// conform checks a refused form's boxes again on each input by submitting it through a button
			// of this name. nobody pressed that one, so the focus stays where the supporter is typing.
			if (event.submitter?.getAttribute('name') === '__intent__') {
				awaiting.current = false;
				return;
			}
			awaiting.current = true;
			queueMicrotask(() => focusIfFirstInvalid(form, id));
		};
		form.addEventListener('reset', onReset);
		form.addEventListener('submit', onSubmit);
		return () => {
			form.removeEventListener('reset', onReset);
			form.removeEventListener('submit', onSubmit);
		};
	}, [id]);
	useEffect(() => {
		const form = host.current?.closest('form');
		if (!error || !awaiting.current || !form) return;
		awaiting.current = false;
		focusIfFirstInvalid(form, id);
	}, [error, id]);
	const near = used >= max * NEAR;
	return (
		<div className="ds-field" ref={host}>
			<RichTextEditor
				key={reset}
				name={name}
				id={id}
				defaultValue={baseline}
				label={label}
				error={error}
				describedBy={`${id}-count`}
				onChange={(doc) => {
					const typed = plainText(doc).length;
					const crossed = typed >= max * NEAR !== near;
					latest.current = typed;
					setStory(doc);
					// a crossing waits for the typing to stop, and every key until then puts it off.
					if (!crossed && settling.current === undefined) return;
					clearTimeout(settling.current);
					settling.current = setTimeout(() => {
						settling.current = undefined;
						const now = latest.current;
						setSaid(now >= max * NEAR ? charactersLeft(Math.max(0, max - now)) : '');
					}, SETTLED_MS);
				}}
			/>
			<div className="ds-field-meta">
				<span
					className="ds-field-counter"
					id={`${id}-count`}
					data-state={near ? 'near' : undefined}
					aria-hidden="true"
				>
					{counted(used, max)}
				</span>
			</div>
			<p className="ds-sr-only" role="status">
				{said}
			</p>
		</div>
	);
}

/** the sentence under a refused box. */
function Refusal({ id, error }: { readonly id: string; readonly error?: string | undefined }) {
	return error ? (
		<p className="ds-field-err" id={`${id}-err`}>
			{error}
		</p>
	) : null;
}
