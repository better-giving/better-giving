import {
	LockedSection,
	type SectionLock,
	useSectionLock
} from '@better-giving/operator/components/forms/LockedSection';
import { SettingsSave } from '@better-giving/operator/components/shell/SettingsLayout';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import type { getFormProps } from '@conform-to/react';
import {
	type ComponentType,
	createContext,
	type ReactNode,
	type SubmitEvent,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState
} from 'react';
import { Form, useActionData, useFormAction, useNavigation } from 'react-router';
import { UNREACHED } from '../unreached';
import { useReportChanged } from './edit-tabs';
import { type AdminActionData, recordVersion, resultFor, whichForm } from '../use-admin-form';
import { WHICH_FORM } from '$lib/forms/definition';

// one section card on a page's edit screen: its own `<form>`, its heading, its boxes, and its own
// Save at its foot. every card posts to the screen's one action under its form id
// ($lib/page/edit-forms.ts), against the version the screen was drawn at, and the save writes the
// page ($lib/server/pages/section-saves.ts).
//
// the Save is offered only while the card holds something its save would write (`changed`, read by
// the card as the save stores each box, ./changed.ts) and nothing holds it (`held`: a photo still
// being resized, cut or uploaded). while any write from the screen is in flight every card's
// Save is held: the version each card carries is the
// page's, so a second press before the first lands would carry the version the first moved past and
// be refused.
//
// a card standing in a tab tells it whether it holds unsaved edits, which draws the tab's dot.

/** the screen's writes as the cards read them: whether one is in flight, which form posted it, and what. */
export function useScreenWrite() {
	const navigation = useNavigation();
	const here = useFormAction();
	const writing = navigation.state !== 'idle' && navigation.formAction === here;
	const body = writing ? navigation.formData : undefined;
	const posted = body?.get(WHICH_FORM);
	return { writing, posted: typeof posted === 'string' ? posted : null, body };
}

const CardReset = createContext<{
	readonly afterDiscard: boolean;
	readonly discarded: AdminActionData;
	readonly discard: (id: string) => void;
} | null>(null);

/** Discard remounts just the owner of the card's controlled fields, photo and conform state.
 * The route still carries the last rejection until another press, so leave it off the new form. */
export function editableCard<Props extends object>(Fields: ComponentType<Props>) {
	return function EditableCard(props: Props) {
		const answer = useScreenAnswer();
		const [reset, setReset] = useState({ key: 0, id: '', discarded: undefined as AdminActionData });
		useLayoutEffect(() => {
			if (!reset.id) return;
			const form = document.forms.namedItem(reset.id);
			const targets = form?.querySelectorAll<HTMLElement>(
				'input:not([type="hidden"], [type="file"], [disabled]), textarea, select, [contenteditable="true"], button:not([disabled]), a[href]'
			);
			// the card can come back locked, its boxes out of reach under the pane. and a radio group takes
			// the focus on its checked one, where a tab into it lands.
			[...(targets ?? [])]
				.find(
					(target) => !target.closest('[inert]') && !target.matches('[type="radio"]:not(:checked)')
				)
				?.focus();
		}, [reset]);
		return (
			<CardReset.Provider
				value={{
					afterDiscard: !!reset.id,
					discarded: reset.discarded,
					discard: (id) => setReset({ key: reset.key + 1, id, discarded: answer })
				}}
			>
				<Fields key={reset.key} {...props} />
			</CardReset.Provider>
		);
	};
}

/** the answer the screen's action came back with. */
export function useScreenAnswer(): AdminActionData {
	const answer = useActionData() as AdminActionData;
	return useContext(CardReset)?.discarded === answer ? undefined : answer;
}

/** the last answer's refusal of `form` that no box carries, or null. */
export function formRefusal(form: { readonly id: string }, answer: AdminActionData) {
	return resultFor(form, answer)?.error?.['']?.at(-1) ?? null;
}

/**
 * the one sentence a photo's press says: a crop or an upload that failed, or the save's own refusal
 * of `box` in `form`. each answer is heard once, so a new pick clears what the last one said and a
 * second refusal in the same words shows again. an answer about another card leaves the sentence
 * standing; a landed save of this one takes it away, and so does Reset to default.
 */
export function usePhotoRefusal(
	form: { readonly id: string },
	box: string
): [string | null, (refused: string | null) => void] {
	const answer = useScreenAnswer();
	const said = resultFor(form, answer)?.error?.[box]?.[0] ?? null;
	const [refused, setRefused] = useState(said);
	const [heard, setHeard] = useState(answer);
	if (heard !== answer) {
		setHeard(answer);
		if (said !== null || answer?.saved === form.id || answer?.reset === true) setRefused(said);
	}
	return [refused, setRefused];
}

/**
 * state seeded from `seed` and put back on it whenever the seed changes, which is what a landed
 * save's revalidation brings. a card whose seed did not move keeps what is typed in it.
 */
export function useSeeded<T>(seed: unknown, init: () => T): [T, (next: T) => void] {
	const key = JSON.stringify(seed);
	const [held, setHeld] = useState(() => ({ key, value: init() }));
	if (held.key !== key) {
		const next = { key, value: init() };
		setHeld(next);
		return [next.value, (value) => setHeld({ key, value })];
	}
	return [held.value, (value) => setHeld({ key, value })];
}

type SectionCardProps = {
	/** conform's form props (`getFormProps`), for the form the card mounted through `useAdminForm`. */
	readonly form: ReturnType<typeof getFormProps>;
	readonly title: string;
	/** the title is read and not drawn: the first field names this card. */
	readonly titleHidden?: boolean | undefined;
	/** the fields stand on the page with no card round them, and the title is read and not drawn. */
	readonly bare?: boolean | undefined;
	/** the page's version the screen was drawn at. */
	readonly version: number;
	/** the card holds something its save would write. */
	readonly changed: boolean;
	/** something the card waits on before it may save: a photo being resized, cut or uploaded. */
	readonly held?: boolean | undefined;
	/** run before conform's pass, with the form about to post: the end date's time zone. */
	readonly beforeSubmit?: ((form: HTMLFormElement) => void) | undefined;
	readonly hint?: ReactNode;
	/** what the card waits on before its boxes can be used. */
	readonly lock?: SectionLock | undefined;
	readonly children: ReactNode;
};

export function SectionCard({
	form,
	title,
	titleHidden = false,
	bare = false,
	version,
	changed,
	held = false,
	beforeSubmit,
	hint,
	lock,
	children
}: SectionCardProps) {
	const { writing, posted } = useScreenWrite();
	const answer = useScreenAnswer();
	const pending = posted === form.id;
	const [locked, focus] = useSectionLock(lock);
	const reset = useContext(CardReset);
	const footer = useRef<HTMLElement>(null);
	const [confirmation, setConfirmation] = useState<{ answer: AdminActionData; shown: boolean }>({
		answer: undefined,
		shown: false
	});
	// The router keeps the action result even after the next edit is undone.
	if (!pending && !changed && answer?.saved === form.id && answer !== confirmation.answer) {
		setConfirmation({ answer, shown: true });
	} else if (changed && confirmation.shown) {
		setConfirmation({ ...confirmation, shown: false });
	}
	useEffect(() => {
		if (!confirmation.shown) return;
		const row = footer.current;
		const expire = () => setConfirmation({ ...confirmation, shown: false });
		const timer = setTimeout(() => {
			// Saved is the row's only remaining focus target.
			if (row?.contains(document.activeElement))
				row.addEventListener('focusout', expire, { once: true });
			else expire();
		}, 2000);
		return () => {
			clearTimeout(timer);
			row?.removeEventListener('focusout', expire);
		};
	}, [confirmation]);
	const saved = confirmation.shown;
	const open = changed || pending || saved;
	// Discard remounts the fields. the new card starts with the old row closing.
	const [row, setRow] = useState<'dirty' | 'saved' | null>(reset?.afterDiscard ? 'dirty' : null);
	const label = saved ? 'saved' : 'dirty';
	if (open && row !== label) setRow(label);
	useLayoutEffect(() => {
		if (open || !row) return;
		const exit = footer.current?.getAnimations?.()[0];
		if (!exit) {
			setRow(null);
			return;
		}
		const remove = () => setRow(null);
		exit.addEventListener('finish', remove);
		exit.addEventListener('cancel', remove);
		return () => {
			exit.removeEventListener('finish', remove);
			exit.removeEventListener('cancel', remove);
		};
	}, [open, row]);
	useReportChanged(changed);
	const refusal = formRefusal(form, answer);
	const retry =
		refusal === UNREACHED || refusal === 'Saving failed and nothing was changed. Try again.';
	const submit = (event: SubmitEvent<HTMLFormElement>) => {
		// Conform posts Add and Remove locally, even on an untouched card.
		if (event.nativeEvent.submitter?.getAttribute('name') === '__intent__') {
			form.onSubmit(event);
			return;
		}
		if (writing || !changed || held) {
			event.preventDefault();
			return;
		}
		beforeSubmit?.(event.currentTarget);
		form.onSubmit(event);
	};

	return (
		<Form method="post" {...form} onSubmit={submit} preventScrollReset>
			<input {...whichForm(form.id)} />
			<input {...recordVersion(version)} />
			<section
				className={bare ? 'adm-edit-card adm-edit-card--bare' : 'ds-card adm-edit-card'}
				aria-labelledby={`${form.id}-title`}
			>
				<h2
					id={`${form.id}-title`}
					className={titleHidden || bare ? 'adm-vh' : 'ds-card-header adm-cardtitle'}
				>
					{title}
				</h2>
				{locked === undefined ? (
					<div className={bare ? 'adm-stack' : 'ds-card-body adm-stack'} {...focus}>
						{hint ? <p className="adm-hint">{hint}</p> : null}
						{children}
					</div>
				) : (
					<LockedSection lock={locked} focus={focus} className="ds-card-body adm-stack">
						{children}
					</LockedSection>
				)}
				{row ? (
					<footer ref={footer} inert={!open} className="adm-edit-footer">
						<div className="ds-card-footer adm-actions">
							{refusal && !pending ? (
								<p
									className="adm-momentary adm-momentary--blocked"
									id={`${form.id}-refusal`}
									role="alert"
								>
									{retry ? (
										<>
											Not saved.<span className="adm-vh"> Try again.</span>
										</>
									) : (
										<MarkedText text={refusal} />
									)}
								</p>
							) : null}
							<SettingsSave
								form={form.id}
								state={pending ? 'saving' : changed && (writing || held) ? 'pristine' : row}
								saveLabel={retry ? 'Try again' : 'Save changes'}
								describedBy={refusal && !pending ? `${form.id}-refusal` : undefined}
								onDiscard={() => reset?.discard(form.id)}
							/>
						</div>
					</footer>
				) : null}
			</section>
		</Form>
	);
}
