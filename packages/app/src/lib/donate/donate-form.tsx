import type { FormConfig } from '@better-giving/form/v1';
import {
	type DetailedHTMLProps,
	type HTMLAttributes,
	useEffect,
	useId,
	useRef,
	useSyncExternalStore
} from 'react';
import type { GiftFormReserve } from '../server/pages/reserve';
import * as copy from './copy';
import { giftAgreement } from './gift-terms';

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
// the box stands at the first step this config draws, which the loader reckons on the server
// (`giftFormReserve` in $lib/server/pages/reserve.ts) as steps across the card's widths. the box
// stands in a column of its own, as wide as the card, which ./page.css makes the `gift-form`
// container and holds to the page's box; this writes the steps into a sheet beside the box, a
// container query on that column for each, and the one that holds hands the box the form's
// `--donate-reserve`, in place of the pasted snippet's fixed `RESERVED_MIN_HEIGHT`. a query on the
// page's own width would have to know how wide each page draws its card; the column is that width.
// the render after hydration swaps the element into the same column, in one commit, so the same
// step holds it: ./page.css keeps it at that height until it is defined, and from then until its
// config read lands the element's own wait (`.loading` in packages/form/src/styles/layout.css)
// stands at the same `--donate-reserve`. the sheet is a plain `<style>`, as ./page-root.tsx's brand
// scale is: the donor policy's style-src allows inline sheets (../../document-policy.ts).
//
// where the config names a fiscal sponsor, the donor's agreement to its terms (./gift-terms.ts)
// stands in the column right under the form, on every step it draws. it is the page's sentence and
// no part of the form, which draws the same card with a sponsor or without one.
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

/** the box's column, whose `data-gift-form` is the name its sheet selects it by. */
export const GIFT_FORM_COLUMN = '[data-gift-form]';

/** the container ./page.css makes the column, which the steps query. */
export const GIFT_FORM_CONTAINER = 'gift-form';

/** the panel's height, which ./page.css takes the card's edge and inset off on the card layout. */
export const RESERVE_PANEL_PROPERTY = '--page-form-reserve-panel';

/**
 * the form's published reserve, `RESERVE_PROPERTY` in packages/form/src/embed/reservation.ts, whose
 * module reads the form's sheets and so is no import of a donor page's script.
 */
export const BOX_RESERVE_PROPERTY = '--donate-reserve';

/** the loader's steps as a sheet: each `--donate-reserve` from its card width on, in `name`'s column. */
function reserveSheet(name: string, reserve: GiftFormReserve): string {
	const column = `[data-gift-form="${name}"]`;
	const box = `${column} > :is([data-gift-form-reserve], bg-donate-form)`;
	return [
		`${column} { ${RESERVE_PANEL_PROPERTY}: ${reserve.panel}px; }`,
		...reserve.steps.map(({ from, height }, at) => {
			const rule = `${box} { ${BOX_RESERVE_PROPERTY}: ${height}px; }`;
			return at === 0
				? rule
				: `@container ${GIFT_FORM_CONTAINER} (min-width: ${from}px) { ${rule} }`;
		})
	].join('\n');
}

// false on the server and through hydration, true from the render after it and on a client mount.
const noChange = () => () => {};
const inBrowser = () => true;
const onServer = () => false;

export type DonateFormProps = {
	/**
	 * the served config of the settings row the form takes gifts against, whose `formId` the element
	 * names; in the preview, the draft's.
	 */
	readonly config: FormConfig;
	/**
	 * the height of the first step `config` draws on this page, at every card width: the loader's
	 * `giftFormReserve` ($lib/server/pages/reserve.ts), reckoned for the program select this page
	 * leaves to the form or takes off it, and for the dedication `openTribute` opens.
	 */
	readonly reserve: GiftFormReserve;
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
	reserve,
	program,
	programId,
	openMonthly = false,
	openTribute = false,
	onProgram,
	preview = false
}: DonateFormProps) {
	const node = useRef<HTMLElement>(null);
	const hydrated = useSyncExternalStore(noChange, inBrowser, onServer);
	const name = useId();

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
		<div data-gift-form={name}>
			{preview ? null : <script src={LOADER_PATH} async />}
			{/* plain children: react's server renderer leaves quotes in a `<style>` as they are. */}
			<style>{reserveSheet(name, reserve)}</style>
			{hydrated ? (
				<bg-donate-form
					ref={node}
					form={config.formId}
					program={program}
					program-id={programId}
					open-monthly={openMonthly ? '' : undefined}
					open-tribute={openTribute ? '' : undefined}
				/>
			) : (
				<div data-gift-form-reserve="" role="status">
					<span className="vh">{copy.GIFT_FORM_LOADING}</span>
				</div>
			)}
			{config.sponsor === undefined ? null : (
				<p className="page-gift-agreement">
					{giftAgreement(config.sponsor).map((run) =>
						typeof run === 'string' ? (
							run
						) : (
							<a
								key={run.href}
								href={run.href}
								target="_blank"
								rel="noopener noreferrer"
								aria-label={`${run.text}, opens in a new tab`}
							>
								{run.text}
							</a>
						)
					)}
				</p>
			)}
		</div>
	);
}
