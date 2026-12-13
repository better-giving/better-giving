import {
	PRE_UPGRADE_RESERVATION_CSS,
	RESERVED_MIN_HEIGHT
} from '@better-giving/form/embed/reservation';
import type { FormConfig } from '@better-giving/form/v1';
import {
	type CSSProperties,
	type DetailedHTMLProps,
	type HTMLAttributes,
	useEffect,
	useRef,
	useSyncExternalStore
} from 'react';
import * as copy from './copy';

// the gift form on a donor page: the `<bg-donate-form>` element packages/form ships, the one an
// integrator pastes, mounted by react. every donor page mounts it here and nowhere else.
//
// the page loads the element the way a pasted snippet does, through the same-origin loader
// (`LOADER_PATH`), never a hashed runtime address, which changes every build. `'self'` in the donor
// policy's script-src (../../document-policy.ts) is what lets both load. react hoists the async
// script into the head and draws it once however many forms a page holds.
//
// a draft has no served configuration: `GET /api/v1/forms/:id/config` refuses an unpublished form.
// so the editor's previews define the element on their own document instead, with a runtime whose
// config read answers the loader's draft (`createFormRuntime` in
// packages/form/src/embed/runtime.ts), and load no script. the definition is the document's, so the
// first draft config a preview defines it with is the one it draws.
//
// the element is never in the server's html. the loader is async and can define it before react
// hydrates, and an upgraded element appends a light-dom child (`#openPaymentBox` in
// packages/form/src/element.ts) that hydration reads as a mismatch and answers by redrawing the
// tree, which `suppressHydrationWarning` does not cover. so the server and the hydrating render
// draw a status box at the reservation's own height in its place. its words wear `.vh`
// (packages/form/src/styles/layout.css, which every donor page links): a screen reader reaching
// the box reads that the form is loading, on a slow link or where the script never runs, and
// nothing shows. the words are not announced, since a status already in the server's html is not a
// change, and the box carries no `aria-busy`, since it is replaced whole and nothing would clear it.
// the render after hydration swaps the element in, in one commit, held by the reservation rule
// until defined and by its own wait after (`.loading` in packages/form/src/styles/layout.css): the
// box and both of those are `RESERVED_MIN_HEIGHT`, so nothing moves.
//
// the attributes are strings, an absent one standing for "not set" and an empty one for a boolean
// that is on: react 19 sets a custom element's attribute from a string. events come in through a
// listener on the node, since react has no prop for a namespaced event name.

/** the program the gift holds and whether the donor can still change it (`bg-donate:program`). */
export type ProgramHeld = { readonly programId: string | null; readonly locked: boolean };

type DonateFormAttributes = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
	readonly form: string;
	readonly program?: string | undefined;
	readonly 'program-id'?: string | undefined;
	readonly 'open-monthly'?: '' | undefined;
	readonly 'open-tribute'?: '' | undefined;
};

declare module 'react' {
	namespace JSX {
		interface IntrinsicElements {
			'bg-donate-form': DonateFormAttributes;
		}
	}
}

/** `LOADER_PATH` in packages/form/src/embed/loader.ts, which the package's `exports` map does not name. */
const LOADER_PATH = '/embed.js';

const PROGRAM_EVENT = 'bg-donate:program';

const RESERVE_STYLE: CSSProperties = { minHeight: RESERVED_MIN_HEIGHT };

// false on the server and through hydration, true from the render after it and on a client mount.
const noChange = () => () => {};
const inBrowser = () => true;
const onServer = () => false;

export type DonateFormProps = {
	/** the settings row the form takes gifts against: its served config's `formId`. */
	readonly formId: string;
	/**
	 * the page's own program chooser's pick: a program's id, or `''` for where it's needed most.
	 * set, the element draws no Program select of its own; absent, it draws one where its config
	 * offers a choice.
	 */
	readonly program?: string | undefined;
	/** the program a program page was drawn for, credited whatever the form's program setting says. */
	readonly programId?: string | undefined;
	/** open on a monthly gift, where the config offers monthly. */
	readonly openMonthly?: boolean | undefined;
	/** open with the dedication open. */
	readonly openTribute?: boolean | undefined;
	/** the program the gift holds, on a form offering a choice of program. */
	readonly onProgram?: ((held: ProgramHeld) => void) | undefined;
	/** the editor's preview: the draft's config, which the element is defined with in place of its read. */
	readonly draftConfig?: FormConfig | undefined;
};

export function DonateForm({
	formId,
	program,
	programId,
	openMonthly = false,
	openTribute = false,
	onProgram,
	draftConfig
}: DonateFormProps) {
	const node = useRef<HTMLElement>(null);
	const hydrated = useSyncExternalStore(noChange, inBrowser, onServer);

	useEffect(() => {
		const element = node.current;
		if (!hydrated || onProgram === undefined || element === null) return;
		const told = (event: Event) => onProgram((event as CustomEvent<ProgramHeld>).detail);
		element.addEventListener(PROGRAM_EVENT, told);
		return () => element.removeEventListener(PROGRAM_EVENT, told);
	}, [hydrated, onProgram]);

	useEffect(() => {
		if (draftConfig === undefined) return;
		void import('@better-giving/form/element').then(({ createFormRuntime, defineDonateForm }) => {
			defineDonateForm(
				createFormRuntime(window.location.origin, document, async () => draftConfig)
			);
		});
	}, [draftConfig]);

	return (
		<>
			<style>{PRE_UPGRADE_RESERVATION_CSS}</style>
			{draftConfig === undefined ? <script src={LOADER_PATH} async /> : null}
			{hydrated ? (
				<bg-donate-form
					ref={node}
					form={formId}
					program={program}
					program-id={programId}
					open-monthly={openMonthly ? '' : undefined}
					open-tribute={openTribute ? '' : undefined}
				/>
			) : (
				<div data-gift-form-reserve="" role="status" style={RESERVE_STYLE}>
					<span className="vh">{copy.GIFT_FORM_LOADING}</span>
				</div>
			)}
		</>
	);
}
