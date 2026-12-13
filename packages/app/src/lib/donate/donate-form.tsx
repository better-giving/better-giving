import { firstStepHeight } from '@better-giving/form/embed/reservation';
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
// draw a status box in its place. its words wear `.vh`
// (packages/form/src/styles/layout.css, which every donor page links): a screen reader reaching
// the box reads that the form is loading, on a slow link or where the script never runs, and
// nothing shows. the words are not announced, since a status already in the server's html is not a
// change, and the box carries no `aria-busy`, since it is replaced whole and nothing would clear it.
//
// the box stands at the first step this config draws (`firstStepHeight` in
// packages/form/src/embed/reservation.ts), reckoned for the card at both of the box's shapes and
// written onto it as `RESERVE_PROPERTIES`; ./page.css picks between them at the page's `30rem`
// and holds the undefined element to the same height, in place of the pasted snippet's fixed
// `RESERVED_MIN_HEIGHT`. the render after hydration swaps the element in, in one commit, carrying
// the same two properties until it is defined. from then until its config read lands the element
// holds its own wait (`.loading` in packages/form/src/styles/layout.css), which is
// `RESERVED_MIN_HEIGHT` and which no page rule reaches.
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

/**
 * the two heights the box is drawn at, which ./page.css reads: the card on a phone, and the card
 * from the page's `30rem` on.
 */
export const RESERVE_PROPERTIES = {
	phone: '--page-form-reserve',
	wide: '--page-form-reserve-wide'
} as const;

/**
 * the card's width from the page's `30rem` on: `--page-box` in ./page.css at a 16px root, which is
 * wide enough for the card's wide inset (./page-box.spec.ts). the Donation page's profile column is
 * wider still, and a step there stands no taller than at this width.
 */
export const WIDE_CARD_PX = 416;

/**
 * the card on a 375px phone: the viewport less a `--page-gutter` on each side (./page.css), which is
 * 340.25px there, taken down to the pixel.
 */
export const PHONE_CARD_PX = 340;

/** the box's two heights for `config`, as the properties ./page.css reads. */
function reserveStyle(config: FormConfig, programOnPage: boolean): CSSProperties {
	const height = (card: number) => `${firstStepHeight(config, { programOnPage }, card)}px`;
	return {
		[RESERVE_PROPERTIES.phone]: height(PHONE_CARD_PX),
		[RESERVE_PROPERTIES.wide]: height(WIDE_CARD_PX)
	} as CSSProperties;
}

// false on the server and through hydration, true from the render after it and on a client mount.
const noChange = () => () => {};
const inBrowser = () => true;
const onServer = () => false;

export type DonateFormProps = {
	/**
	 * the served config of the settings row the form takes gifts against, whose `formId` the element
	 * names and whose first step the box is reserved for; in the preview, the draft's.
	 */
	readonly config: FormConfig;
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
	/** the editor's preview: the element is defined with `config` in place of its own read. */
	readonly preview?: boolean | undefined;
};

export function DonateForm({
	config,
	program,
	programId,
	openMonthly = false,
	openTribute = false,
	onProgram,
	preview = false
}: DonateFormProps) {
	const node = useRef<HTMLElement>(null);
	const hydrated = useSyncExternalStore(noChange, inBrowser, onServer);
	const reserve = reserveStyle(config, program !== undefined || programId !== undefined);

	useEffect(() => {
		const element = node.current;
		if (!hydrated || onProgram === undefined || element === null) return;
		const told = (event: Event) => onProgram((event as CustomEvent<ProgramHeld>).detail);
		element.addEventListener(PROGRAM_EVENT, told);
		return () => element.removeEventListener(PROGRAM_EVENT, told);
	}, [hydrated, onProgram]);

	useEffect(() => {
		if (!preview) return;
		void import('@better-giving/form/element').then(({ createFormRuntime, defineDonateForm }) => {
			defineDonateForm(createFormRuntime(window.location.origin, document, async () => config));
		});
	}, [preview, config]);

	return (
		<>
			{preview ? null : <script src={LOADER_PATH} async />}
			{hydrated ? (
				<bg-donate-form
					ref={node}
					style={reserve}
					form={config.formId}
					program={program}
					program-id={programId}
					open-monthly={openMonthly ? '' : undefined}
					open-tribute={openTribute ? '' : undefined}
				/>
			) : (
				<div data-gift-form-reserve="" role="status" style={reserve}>
					<span className="vh">{copy.GIFT_FORM_LOADING}</span>
				</div>
			)}
		</>
	);
}
