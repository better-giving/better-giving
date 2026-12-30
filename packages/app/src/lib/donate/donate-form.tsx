import type { FormConfig } from '@better-giving/form/v1';
import {
	type DetailedHTMLProps,
	type HTMLAttributes,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore
} from 'react';
import type { GiftFormReserve } from '../server/pages/reserve';
import * as copy from './copy';
import type { FormPrefill } from './prefill';
import { ShareCard, type ShareProps } from './sections/share';

// the gift form on a donor page: the `<bg-donate-form>` element packages/form ships, the one an
// integrator pastes, mounted by react. every donor page mounts it here and nowhere else.
//
// the page loads the element the way a pasted snippet does, through the same-origin loader
// (`LOADER_PATH`), never a hashed runtime address, which changes every build. `'self'` in the donor
// policy's script-src (../../document-policy.ts) is what lets both load. react hoists the async
// script into the head and draws it once however many forms a page holds.
//
// a page not published has no served configuration: `GET /api/v1/forms/:id/config` refuses its form.
// so the preview of a page defines the element on its own document instead, with a runtime whose
// config read answers the loader's config (`createFormRuntime` in
// packages/form/src/embed/runtime.ts), and loads no script. the definition is the document's and the
// first one stands, so the read answers from what was last drawn (`PREVIEWED` below), and a preview
// redraws by mounting its element again.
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
// container; this writes the steps into a sheet beside the box, a container query on that column
// for each, and the one that holds hands the box the form's `--donate-reserve`, in place of the
// pasted snippet's fixed `RESERVED_MIN_HEIGHT`. a query on the page's own width would
// have to know how wide each page draws its card; the column is that width.
// the render after hydration swaps the element into the same column, in one commit, so the same
// step holds it: ./page.css keeps it at that height until it is defined, and from then until its
// config read lands the element's own wait (`.loading` in packages/form/src/styles/layout.css)
// stands at the same `--donate-reserve`. the sheet is a plain `<style>`, as ./page-root.tsx's brand
// scale is: the donor policy's style-src allows inline sheets (../../document-policy.ts).
//
// the attributes are strings, an absent one standing for "not set": react 19 sets a custom
// element's attribute from a string.

type DonateFormAttributes = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
	readonly form: string;
	readonly 'program-id'?: string | undefined;
	readonly 'open-amount'?: string | undefined;
	readonly 'open-frequency'?: string | undefined;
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

/** the box's column, whose `data-gift-form` is the name its sheet selects it by. */
export const GIFT_FORM_COLUMN = '[data-gift-form]';

/** the container ./page.css makes the column, which the steps query. */
export const GIFT_FORM_CONTAINER = 'gift-form';

/**
 * the form's published reserve, `RESERVE_PROPERTY` in packages/form/src/embed/reservation.ts, whose
 * module reads the form's sheets and so is no import of a donor page's script.
 */
const BOX_RESERVE_PROPERTY = '--donate-reserve';

/** the loader's steps as a sheet: each `--donate-reserve` from its card width on, in `name`'s column. */
function reserveSheet(name: string, reserve: GiftFormReserve): string {
	const box = `[data-gift-form="${name}"] > :is([data-gift-form-reserve], bg-donate-form)`;
	return reserve.steps
		.map(({ from, height }, at) => {
			const rule = `${box} { ${BOX_RESERVE_PROPERTY}: ${height}px; }`;
			return at === 0
				? rule
				: `@container ${GIFT_FORM_CONTAINER} (min-width: ${from}px) { ${rule} }`;
		})
		.join('\n');
}

/** the landing's id, which Donate in the site nav links to (./site-nav.tsx). */
export const GIFT_FORM_ID = 'donate';

/**
 * where Donate in the site nav lands: the first thing in a page's `.page-box`, ahead of the form. it
 * is in the server's html, so a press while the form is still loading lands on it. once the form has
 * loaded, the donor's next tab goes into it.
 */
export function GiftFormLanding() {
	return (
		<p className="vh page-gift-landing" id={GIFT_FORM_ID} tabIndex={-1}>
			{copy.GIFT_FORM_LANDING}
		</p>
	);
}

/** each previewed form's config as last drawn, by form id. the browser's alone. */
const PREVIEWED = new Map<string, FormConfig>();

// false on the server and through hydration, true from the render after it and on a client mount.
const noChange = () => () => {};
const inBrowser = () => true;
const onServer = () => false;

export type DonateFormProps = {
	/**
	 * the served config of the settings row the form takes gifts against, whose `formId` the element
	 * names; in the preview, the loader's.
	 */
	readonly config: FormConfig;
	/**
	 * the height of the first step `config` draws on this page, at every card width: the loader's
	 * `giftFormReserve` ($lib/server/pages/reserve.ts), reckoned with the program select where
	 * `config` offers a choice.
	 */
	readonly reserve: GiftFormReserve;
	/** the program a program page was drawn for, credited whatever the form's program setting says. */
	readonly programId?: string | undefined;
	/** validated query-param prefill passed to `<bg-donate-form>` as `open-amount` and `open-frequency`. */
	readonly prefill?: FormPrefill | undefined;
	/**
	 * an editor's preview: the element is defined with `config` in place of its own read, and with
	 * no spam check. nothing in it is there to be pressed, so the caller holds it `inert`.
	 */
	readonly preview?: boolean | undefined;
	/** the public page offered in an inline share card after a gift; never shown on previews. */
	readonly share?: ShareProps | undefined;
};

export function DonateForm({
	config,
	reserve,
	programId,
	prefill,
	preview = false,
	share
}: DonateFormProps) {
	const hydrated = useSyncExternalStore(noChange, inBrowser, onServer);
	const name = useId();
	const showShare = share !== undefined && !preview;
	// keyed to the form and share address so switching either hides a previous gift's share card.
	const shareKey = `${config.formId}\0${share?.sharing.url ?? ''}`;
	const [thankedFor, setThankedFor] = useState<string | null>(null);
	const thanked = thankedFor === shareKey;

	// written as it is drawn, not in an effect: an element mounted by this render reads its config in
	// the commit, ahead of every effect.
	if (preview && hydrated) PREVIEWED.set(config.formId, config);
	useEffect(() => {
		if (!preview) return;
		void import('@better-giving/form/element').then(({ createFormRuntime, defineDonateForm }) => {
			defineDonateForm({
				...createFormRuntime(window.location.origin, document, async (id) => PREVIEWED.get(id)),
				challenge: () => ({ reset() {}, stop() {} })
			});
		});
	}, [preview]);

	// the column keeps the box's height while the element takes its place and until it is defined.
	// webkit lays this container out before it styles what is new inside it, so without the hold the
	// page is briefly shorter by the whole form, and a donor scrolled near its end is moved up.
	const column = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const held = column.current;
		if (held === null) return;
		if (!hydrated) {
			held.style.minHeight = `${held.offsetHeight}px`;
			return;
		}
		void customElements.whenDefined('bg-donate-form').then(() => {
			// the form's wait is laid out under the held height first, so letting go moves nothing.
			void held.offsetHeight;
			held.style.minHeight = '';
		});
	}, [hydrated]);

	useEffect(() => {
		const held = column.current;
		if (held === null || !showShare) return;
		const onSuccess = () => setThankedFor(shareKey);
		const onReady = () => setThankedFor(null);
		held.addEventListener('bg-donate:success', onSuccess);
		held.addEventListener('bg-donate:ready', onReady);
		return () => {
			held.removeEventListener('bg-donate:success', onSuccess);
			held.removeEventListener('bg-donate:ready', onReady);
		};
	}, [showShare, shareKey]);

	return (
		<>
			<div data-gift-form={name} ref={column}>
				{preview ? null : <script src={LOADER_PATH} async />}
				{/* plain children: react's server renderer leaves quotes in a `<style>` as they are. */}
				<style>{reserveSheet(name, reserve)}</style>
				{hydrated ? (
					<bg-donate-form
						form={config.formId}
						program-id={programId}
						open-amount={prefill?.amount}
						open-frequency={prefill?.frequency}
					/>
				) : (
					<div data-gift-form-reserve="" role="status">
						<span className="vh">{copy.GIFT_FORM_LOADING}</span>
					</div>
				)}
			</div>
			{thanked && showShare ? <ShareCard {...share} className="page-share-after-gift" /> : null}
		</>
	);
}
