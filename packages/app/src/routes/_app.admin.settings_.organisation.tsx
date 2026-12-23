import { SaveButton } from '@better-giving/operator/components/controls/SaveButton';
import { CodeSlab } from '@better-giving/operator/components/data/CodeSlab';
import { Field } from '@better-giving/operator/components/forms/Field';
import { FloatingField, InputGroup } from '@better-giving/operator/components/forms/InputGroup';
import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { SettingsLayout } from '@better-giving/operator/components/shell/SettingsLayout';
import { SOCIAL_PLATFORMS, type SocialPlatform } from '@better-giving/operator/console/org';
import { ORG_PROFILE_FIELD_RULES } from '@better-giving/operator/console/org-rules';
import { readSocialBox } from '@better-giving/operator/console/social-links';
import { useSaveState } from '@better-giving/operator/save-state.react';
import { getFormProps } from '@conform-to/react';
import { type ReactNode, useEffect, useEffectEvent, useId, useState } from 'react';
import { data, Form, useFetcher } from 'react-router';
import { z } from 'zod';
import { ScreenHeading } from '$lib/admin/crumbs';
import { buttonState } from '$lib/admin/save-button-state';
import { savedSection } from '$lib/admin/saved-section';
import { screenTitle } from '$lib/admin/screen-title';
import { BannerPicker } from '$lib/admin/settings/banner-picker';
import { BrandColourField } from '$lib/admin/settings/brand-colour-field';
import type { Cropped } from '$lib/admin/settings/crop-image';
import { LogoPicker } from '$lib/admin/settings/logo-picker';
import { FILLED, PICK_ANOTHER } from '$lib/admin/settings/nonprofit-finder';
import { type FinderOut, OrgFinder, StandingWord } from '$lib/admin/settings/org-finder';
import {
	FormRefusal,
	marked,
	STALE_SAVE,
	useSubmitting,
	WRITE_FAILED
} from '$lib/admin/settings/settings-card';
import { formPress } from '$lib/admin/unreached';
import { recordVersion, useAdminForm, whichForm } from '$lib/admin/use-admin-form';
import { defineForm } from '$lib/forms/definition';
import { BANNER_WIDTH_MIN, type BannerAnswer } from '$lib/org/banner';
import { countriesByName, countryChoices } from '$lib/org/countries';
import type {
	NonprofitFields,
	NonprofitLookupAnswer,
	NonprofitMatch,
	NonprofitSearchAnswer,
	NonprofitStanding
} from '$lib/org/nonprofit-answers';
import { imageSrc } from '$lib/page/image-src';
import { publishedOrigin, readAuthEnv, readPin, STAFF_USER_ID } from '$lib/server/auth';
import { invalid, parseForm, submittedForm, submittedVersion } from '$lib/server/conform';
import { loadFailed, notFound } from '$lib/server/db/load-failure';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { toFormValues } from '$lib/server/org/form-values';
import {
	orgProfileValues,
	parseOrgDetails,
	parseOrgPage,
	parseOrgSocialLinks
} from '$lib/server/org/org-input';
import {
	type OrgSave,
	orgProfileVersion,
	readOrgProfile,
	updateOrgDetails,
	updateOrgPage,
	updateOrgSocialLinks
} from '$lib/server/org/queries';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.settings_.organisation';

// what this site knows about the organization it serves, a card for each block that saves on its
// own: who it is, its social media, what its public page shows, and the links to that page. the
// logo and the banner are written by addresses of their own (./_app.admin.settings_.logo.ts,
// ./_app.admin.settings_.banner.ts).
//
// **only the deployer's session reaches this page**, the predicate ./_app.admin.members.tsx reads —
// `context.get(staff).id === STAFF_USER_ID` — checked by loader and action alike, and by ./_app.tsx
// to leave the rail's Settings row out for anyone else ($lib/admin/destinations.ts). a member's GET
// and POST are answered with not-found before reading the body.
//
// **what a profile may hold is `@better-giving/operator/console/org-rules`'s**, run in the browser
// by the forms below and again by the block's parser ($lib/server/org/org-input.ts), which stays
// the authority. every block is a save of one row, written against the version the page was drawn
// from and naming only its own columns ($lib/server/org/queries.ts).

const SCREEN_TITLE = 'Organization';

/** the address this screen answers on, and the one a save redirects back to. */
const SCREEN = '/admin/settings/organisation';

/** where the logo is put on and taken off (./_app.admin.settings_.logo.ts). */
const LOGO_ADDRESS = '/admin/settings/logo';

/** where the donation page's banner is put on and taken off (./_app.admin.settings_.banner.ts). */
const BANNER_ADDRESS = '/admin/settings/banner';

/**
 * where "Find your charity" asks: `?q=` searches by name, and `/<ein>` looks one organization up
 * (./_app.admin.settings_.nonprofits.ts, ./_app.admin.settings_.nonprofits_.$ein.ts).
 */
const NONPROFITS_ADDRESS = '/admin/settings/nonprofits';

/** the details boxes a match picked off the finder's list fills at once, from what it lists. */
const MATCH_BOXES = [
	'legal_name',
	'tax_id',
	'city',
	'region'
] as const satisfies readonly (keyof NonprofitFields & DetailsField)[];

/** the details boxes only a lookup carries, which a pick's own lookup fills after it. */
const ADDRESS_BOXES = [
	'address_line1',
	'postal_code',
	'country'
] as const satisfies readonly (keyof NonprofitFields & DetailsField)[];

/**
 * the details boxes a found lookup of a typed EIN fills; `address_line2` and the rest are left as
 * they stand.
 */
const FOUND_BOXES = [...MATCH_BOXES, ...ADDRESS_BOXES] as const;

/** what a picked match puts in the boxes it fills. */
const matchFields = (
	match: NonprofitMatch
): Pick<NonprofitFields, (typeof MATCH_BOXES)[number]> => ({
	legal_name: match.name,
	tax_id: match.ein,
	city: match.city,
	region: match.state
});

/** the body of a member's not-found. the page the layout draws does not show it; an agent reads it. */
const NOT_HERE =
	`No page at ${SCREEN} for a member’s session. The organization’s details are the ` +
	'deployer’s: sign in with `ADMIN_PASSWORD` at /login.';

/** what the social and page blocks are told while no profile is saved for them to land on. */
const NO_PROFILE = 'Save the Organization section first, then save this again.';

/**
 * one box as conform hands it over: an empty box arrives `undefined`, so a bare string would answer
 * an emptied optional box with zod's own type error. the rules are run over the boxes in each
 * form's refinement instead, each over the empty string a box stood for.
 */
const box = z.string().optional();

const DETAILS_BOXES = z.object({
	legal_name: box,
	tax_id: box,
	country: box,
	address_line1: box,
	address_line2: box,
	city: box,
	region: box,
	postal_code: box
});

const PAGE_BOXES = z.object({ mission: box, vision: box, brand_colour: box });

const SOCIAL_BOXES = z.object({
	facebook: box,
	linkedin: box,
	x: box,
	instagram: box,
	youtube: box,
	tiktok: box,
	discord: box
} satisfies Record<SocialPlatform, typeof box>);

type DetailsField = keyof typeof DETAILS_BOXES.shape;
type PageField = keyof typeof PAGE_BOXES.shape;

/**
 * runs each box's own profile rule. only the issues are read: `tax_id`'s rule re-spells what it
 * stores, and that rewrite is the server's to make.
 */
function profileRules<F extends DetailsField | PageField>(fields: readonly F[]) {
	return (held: Readonly<Partial<Record<F, string | undefined>>>, ctx: z.RefinementCtx) => {
		for (const field of fields) {
			const read = ORG_PROFILE_FIELD_RULES[field].safeParse(held[field] ?? '');
			if (read.success) continue;
			for (const issue of read.error.issues) {
				ctx.addIssue({ code: 'custom', message: issue.message, path: [field] });
			}
		}
	};
}

const DETAILS_FIELDS = Object.keys(DETAILS_BOXES.shape) as DetailsField[];
const PAGE_FIELDS = Object.keys(PAGE_BOXES.shape) as PageField[];

const DETAILS_FORM = defineForm({
	id: 'settings-details',
	schema: DETAILS_BOXES.superRefine(profileRules(DETAILS_FIELDS))
});

const SOCIAL_FORM = defineForm({
	id: 'settings-social',
	schema: SOCIAL_BOXES.superRefine((held, ctx) => {
		for (const network of SOCIAL_PLATFORMS) {
			const read = readSocialBox(network, held[network] ?? '');
			if (!read.ok) ctx.addIssue({ code: 'custom', message: read.error, path: [network] });
		}
	})
});

const PAGE_FORM = defineForm({
	id: 'settings-page',
	schema: PAGE_BOXES.superRefine(profileRules(PAGE_FIELDS))
});

/** each network's box: its name, and how its address starts. */
const SOCIAL_LABELS: Readonly<Record<SocialPlatform, { label: string; placeholder: string }>> = {
	facebook: { label: 'Facebook', placeholder: 'facebook.com/' },
	linkedin: { label: 'LinkedIn', placeholder: 'linkedin.com/' },
	x: { label: 'X (fka Twitter)', placeholder: 'x.com/' },
	instagram: { label: 'Instagram', placeholder: 'instagram.com/' },
	youtube: { label: 'YouTube', placeholder: 'youtube.com/' },
	tiktok: { label: 'Tiktok', placeholder: 'tiktok.com/' },
	discord: { label: 'Discord', placeholder: 'discord.com/' }
};

/** what a social box draws ahead of what is typed, and the start of every address stored. */
const SCHEME = 'https://';

/** an address without the scheme the box draws for it. */
const withoutScheme = (address: string) => address.replace(/^\s*https?:\/\//i, '');

/** the blocks a landed save is told apart by. */
const BLOCKS = ['details', 'social', 'page'] as const;

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const db = context.get(database);
	let profile: Awaited<ReturnType<typeof readOrgProfile>>;
	try {
		profile = await readOrgProfile(db);
	} catch (error) {
		console.error('reading the organization profile failed:', error);
		loadFailed('Settings');
	}
	// every box the forms state keyed, an absent value as an empty box: the seed is what a save
	// button is armed against ($lib/admin/use-admin-form.ts).
	const stored = profile === null ? {} : toFormValues(profile);
	const seed = <F extends DetailsField | PageField>(fields: readonly F[]) =>
		Object.fromEntries(fields.map((field) => [field, stored[field] ?? ''])) as Record<F, string>;
	const links = new Map((profile?.socialLinks ?? []).map((link) => [link.platform, link.href]));

	const { env } = context.get(platform);
	const origin = publishedOrigin(new URL(request.url), readPin(readAuthEnv(env)));

	// the save that just redirected here, taken: read and cleared on this one response.
	const landed = await takeFlash(request, SAVED_FLASH);
	return data(
		{
			details: seed(DETAILS_FIELDS),
			social: Object.fromEntries(
				SOCIAL_PLATFORMS.map((network) => [network, withoutScheme(links.get(network) ?? '')])
			) as Record<SocialPlatform, string>,
			page: seed(PAGE_FIELDS),
			countries: countriesByName(),
			links: { page: new URL('/', origin).href, donate: new URL('/donate', origin).href },
			logo:
				profile?.logoImageId == null
					? null
					: { id: profile.logoImageId, src: imageSrc(profile.logoImageId) },
			banner:
				profile?.bannerImageId == null
					? null
					: { id: profile.bannerImageId, src: imageSrc(profile.bannerImageId) },
			saved: savedSection(landed?.marker ?? null, BLOCKS),
			// the version each save is written against, carried back in its `<form>`.
			version: orgProfileVersion(profile)
		},
		// a `Set-Cookie` from a loader is sent without this route exporting `headers`.
		landed === null ? {} : { headers: { 'Set-Cookie': landed.clear } }
	);
}

/**
 * one block's save, every box of it at once: the schema's refusals and the parser's come back
 * together. **the request body is read exactly once, here** — and not at all for a member, who is
 * answered before it.
 */
export async function action({ context, request }: Route.ActionArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const db = context.get(database);
	const body = await request.formData();

	// `saveBlock` is declared in here, beside the type it takes: at module level it would ship to the
	// browser with what it imports.
	type Block<T> = {
		readonly block: (typeof BLOCKS)[number];
		readonly submission: Pick<ReturnType<typeof parseForm>, 'ok' | 'reject'>;
		readonly parsed:
			| { readonly ok: true; readonly value: T }
			| { readonly ok: false; readonly errors: Readonly<Record<string, string>> };
		readonly write: (version: Date, value: T) => Promise<OrgSave>;
	};

	async function saveBlock<T>({ block, submission, parsed, write }: Block<T>) {
		if (!parsed.ok || !submission.ok) {
			return invalid(
				400,
				submission.reject({ fieldErrors: parsed.ok ? {} : listed(parsed.errors) })
			);
		}
		const version = submittedVersion(body);
		let saved: OrgSave;
		try {
			saved = await write(version, parsed.value);
		} catch (e) {
			console.error(`saving the organization's ${block} failed:`, e);
			return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
		}
		if (saved !== 'saved') {
			const refusal = saved === 'stale' ? STALE_SAVE : NO_PROFILE;
			return invalid(409, submission.reject({ formErrors: [refusal] }));
		}
		return redirectWithFlash(request, SAVED_FLASH, SCREEN, block);
	}

	switch (submittedForm(body, [DETAILS_FORM.id, SOCIAL_FORM.id, PAGE_FORM.id])) {
		case DETAILS_FORM.id:
			return saveBlock({
				block: 'details',
				submission: parseForm(body, DETAILS_FORM),
				parsed: parseOrgDetails(orgProfileValues(body)),
				write: (version, details) => updateOrgDetails(db, version, details)
			});
		case SOCIAL_FORM.id:
			return saveBlock({
				block: 'social',
				submission: parseForm(body, SOCIAL_FORM),
				parsed: parseOrgSocialLinks(body),
				write: (version, links) => updateOrgSocialLinks(db, version, links)
			});
		default:
			return saveBlock({
				block: 'page',
				submission: parseForm(body, PAGE_FORM),
				parsed: parseOrgPage(orgProfileValues(body)),
				write: (version, page) => updateOrgPage(db, version, page)
			});
	}
}

/**
 * a press whose request never reached the server, answered in the browser as the refusal of the
 * form that was pressed rather than with the error boundary ($lib/admin/unreached.ts).
 */
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

/** one sentence per box, as a rejection carries a box's messages. */
function listed(errors: Readonly<Record<string, string>>): Record<string, string[]> {
	return Object.fromEntries(Object.entries(errors).map(([box, sentence]) => [box, [sentence]]));
}

export default function Organization({ loaderData, actionData }: Route.ComponentProps) {
	return (
		<>
			<ScreenHeading title={SCREEN_TITLE} />
			<Column wide>
				<SettingsLayout>
					<DetailsCard data={loaderData} actionData={actionData} />
					<SocialCard data={loaderData} actionData={actionData} />
					<PageCard data={loaderData} actionData={actionData} />
					<LinksCard links={loaderData.links} />
				</SettingsLayout>
			</Column>
		</>
	);
}

type LoaderData = Route.ComponentProps['loaderData'];

type CardProps = {
	readonly data: LoaderData;
	readonly actionData: Route.ComponentProps['actionData'];
};

/** the state one block's Save draws. */
function useBlockSave(
	stated: { readonly id: string },
	{ landed, changed }: { readonly landed: boolean; readonly changed: boolean }
) {
	return buttonState(useSaveState({ landed, changed, pending: useSubmitting(stated) }));
}

/** one block: a card holding a form of its own, and the Save that posts it. */
function BlockCard({
	title,
	form,
	formProps,
	version,
	save,
	saves,
	children
}: {
	readonly title: string;
	readonly form: { readonly id: string; readonly errors: string[] | undefined };
	readonly formProps: ReturnType<typeof getFormProps>;
	readonly version: number;
	readonly save: ReturnType<typeof useBlockSave>;
	/** what Save saves, said to a reader alone: the page draws one Save a card. */
	readonly saves: string;
	readonly children: ReactNode;
}) {
	const named = <span className="adm-vh"> {saves}</span>;
	return (
		<section className="ds-card" aria-labelledby={`${form.id}-title`}>
			<Form method="post" preventScrollReset className="ds-card-body adm-stack" {...formProps}>
				<h2 className="adm-cardtitle" id={`${form.id}-title`}>
					{title}
				</h2>
				<input {...whichForm(form.id)} />
				<input {...recordVersion(version)} />
				{children}
				<FormRefusal errors={form.errors} />
				<div className="adm-cardsave">
					<SaveButton state={save} label={<>Save{named}</>} doneLabel={<>Saved{named}</>} />
				</div>
			</Form>
		</section>
	);
}

function DetailsCard({
	data: { details, countries, logo, saved, version },
	actionData
}: CardProps) {
	const [form, fields] = useAdminForm(DETAILS_FORM, actionData, { defaultValue: details });
	const save = useBlockSave(DETAILS_FORM, {
		// `!actionData`: a refused write answers with a rejection rather than a redirect, so the
		// marker the last landing published may still be on the page.
		landed: saved === 'details' && !actionData,
		changed: form.dirty
	});
	const finder = useOrgFinder(details.legal_name === '', JSON.stringify(details));

	// a pick and a found lookup put their values in the boxes as edits, which arm the save and save
	// nothing.
	const pick = (match: NonprofitMatch) => {
		const values = matchFields(match);
		for (const field of MATCH_BOXES)
			form.update({ name: fields[field].name, value: values[field] });
		finder.filledFrom(match);
		finder.props.onFetchAddress(match.ein);
	};
	const fill = useEffectEvent((answer: NonprofitLookupAnswer | undefined) => {
		if (answer?.outcome !== 'found') return;
		for (const field of finder.fills)
			form.update({ name: fields[field].name, value: answer.fields[field] });
		finder.filledFrom(answer);
	});
	useEffect(() => {
		fill(finder.lookup);
	}, [finder.lookup]);

	return (
		<BlockCard
			title="Organization"
			form={form}
			formProps={getFormProps(form)}
			version={version}
			save={save}
			saves="organization"
		>
			<LogoControl logo={logo} />
			<p className="adm-hint">
				Every receipt carries these. Filled from the IRS list; check the name’s capitals. No form
				goes live until the EIN and registered name are in.
			</p>
			<div className="adm-findswap">
				<Field
					key={fields.legal_name.key}
					{...marked(fields.legal_name)}
					label="Registered name"
					placeholder="Better Giving"
				/>
				{finder.open ? null : (
					<button
						type="button"
						className="ds-text-btn ds-text-btn-primary ds-text-btn-sm"
						onClick={finder.reopen}
					>
						{PICK_ANOTHER}
					</button>
				)}
			</div>
			{finder.open ? <OrgFinder {...finder.props} onPick={pick} /> : null}
			<Field
				key={fields.tax_id.key}
				{...marked(fields.tax_id)}
				label="EIN"
				placeholder="12-3456789"
				className="adm-num"
				inputMode="numeric"
			/>
			<SelectWithNote
				key={fields.country.key}
				{...marked(fields.country)}
				label="Headquarters"
				options={countryChoices(countries, fields.country.defaultValue ?? '')}
			/>
			<InputGroup legend="Address on receipts">
				<FloatingField
					key={fields.address_line1.key}
					{...marked(fields.address_line1)}
					label="Street"
					span={2}
					autoComplete="address-line1"
				/>
				<FloatingField
					key={fields.address_line2.key}
					{...marked(fields.address_line2)}
					label="Suite, floor or unit"
					optional
					span={2}
					autoComplete="address-line2"
				/>
				<FloatingField
					key={fields.city.key}
					{...marked(fields.city)}
					label="City"
					autoComplete="address-level2"
				/>
				<FloatingField
					key={fields.region.key}
					{...marked(fields.region)}
					label="State, province or county"
					optional
					autoComplete="address-level1"
				/>
				<FloatingField
					key={fields.postal_code.key}
					{...marked(fields.postal_code)}
					label="Postal code"
					optional
					autoComplete="postal-code"
				/>
			</InputGroup>
			{/* mounted in every state, so the sentence arriving in it is a change a reader is told. */}
			<p className="adm-hint adm-findnote" role="status">
				{finder.filled === null ? null : (
					<>
						{FILLED} <StandingWord standing={finder.filled} />
					</>
				)}
			</p>
		</BlockCard>
	);
}

function SocialCard({ data: { social, saved, version }, actionData }: CardProps) {
	const [form, fields] = useAdminForm(SOCIAL_FORM, actionData, { defaultValue: social });
	const save = useBlockSave(SOCIAL_FORM, {
		landed: saved === 'social' && !actionData,
		changed: form.dirty
	});
	return (
		<BlockCard
			title="Social Media"
			form={form}
			formProps={getFormProps(form)}
			version={version}
			save={save}
			saves="social media"
		>
			{SOCIAL_PLATFORMS.map((network) => (
				<Field
					key={fields[network].key ?? network}
					{...marked(fields[network])}
					{...SOCIAL_LABELS[network]}
					prefix={SCHEME}
					inputMode="url"
					// a pasted address brings the scheme the box already draws. taken off before conform,
					// which listens on the document, reads the box.
					onChange={(event) => {
						const { value } = event.currentTarget;
						const bare = withoutScheme(value);
						if (bare !== value) event.currentTarget.value = bare;
					}}
				/>
			))}
		</BlockCard>
	);
}

function PageCard({ data: { page, banner, saved, version }, actionData }: CardProps) {
	const [form, fields] = useAdminForm(PAGE_FORM, actionData, { defaultValue: page });
	const save = useBlockSave(PAGE_FORM, {
		landed: saved === 'page' && !actionData,
		changed: form.dirty
	});
	return (
		<BlockCard
			title="Your public page"
			form={form}
			formProps={getFormProps(form)}
			version={version}
			save={save}
			saves="public page"
		>
			<Field
				key={fields.mission.key}
				{...marked(fields.mission)}
				as="textarea"
				label="Mission"
				placeholder="Help every nonprofit take gifts on forms it owns."
			/>
			<Field
				key={fields.vision.key}
				{...marked(fields.vision)}
				as="textarea"
				label="Vision"
				optional
				placeholder="A world where giving costs the giver nothing extra."
			/>
			<BrandColourField
				key={fields.brand_colour.key}
				{...marked(fields.brand_colour)}
				defaultValue={fields.brand_colour.defaultValue ?? ''}
				label="Brand color"
				optional
				hint="A # and six hex digits, like #1f6feb."
				placeholder="#1f6feb"
			/>
			<BannerControl banner={banner} />
		</BlockCard>
	);
}

function LinksCard({ links }: { readonly links: LoaderData['links'] }) {
	const id = useId();
	return (
		<section className="ds-card" aria-labelledby={`${id}-title`}>
			<div className="ds-card-body adm-stack">
				<h2 className="adm-cardtitle" id={`${id}-title`}>
					Links
				</h2>
				<div className="adm-named">
					<h3 id={`${id}-page`}>Page link</h3>
					<CodeSlab
						oneline
						content={links.page}
						copyable
						labelledBy={`${id}-page`}
						copyLabel="Copy page link"
						copiedLabel="Page link copied"
					/>
				</div>
				<div className="adm-named">
					<h3 id={`${id}-donate`}>Donate link</h3>
					<CodeSlab
						oneline
						content={links.donate}
						copyable
						labelledBy={`${id}-donate`}
						copyLabel="Copy donate link"
						copiedLabel="Donate link copied"
					/>
				</div>
			</div>
		</section>
	);
}

/**
 * "Find your charity" in the details card: whether it is drawn, the two calls it makes, and the
 * standing of the organization the boxes were last filled from.
 *
 * **one press is one call**, a fetcher's `load` each: the service's keyless allowance is a call a
 * minute. a name search and a lookup are two fetchers, so the list a match was picked from stays
 * drawn while its lookup is out; neither address is read again when the screen's loaders are
 * (`shouldRevalidate` in each).
 *
 * a typed EIN's lookup fills every box it carries. a picked match has filled its own boxes already,
 * so its lookup fills the address alone, and an edit made to a picked value while it was out stands.
 *
 * it opens on a profile with no details yet, and otherwise only at "Pick a different organization".
 * an Organization save that lands — `seed`, the stored details, changing — puts it away and drops
 * the fill's note, since the boxes then hold what was stored. the profile's version is not the
 * signal: a logo or a banner put on or taken off moves it too, and leaves the finder be.
 */
function useOrgFinder(empty: boolean, seed: string) {
	const searched = useFetcher<NonprofitSearchAnswer>();
	const looked = useFetcher<NonprofitLookupAnswer>();
	const [open, setOpen] = useState(empty);
	const [pressedOpen, setPressedOpen] = useState(false);
	const [filled, setFilled] = useState<NonprofitStanding | null>(null);
	/** the boxes the lookup out, or last answered, fills. */
	const [fills, setFills] = useState<readonly (typeof FOUND_BOXES)[number][]>(FOUND_BOXES);

	const [drawnFrom, setDrawnFrom] = useState(seed);
	if (seed !== drawnFrom) {
		setDrawnFrom(seed);
		setFilled(null);
		if (!empty) setOpen(false);
	}

	const out: FinderOut =
		searched.state !== 'idle' ? 'search' : looked.state !== 'idle' ? 'lookup' : null;

	return {
		open,
		filled,
		fills,
		lookup: looked.data,
		filledFrom: ({ deductible, revoked, revocationDate }: NonprofitStanding) =>
			setFilled({ deductible, revoked, revocationDate }),
		reopen: () => {
			setPressedOpen(true);
			setOpen(true);
		},
		props: {
			search: searched.data,
			lookup: looked.data,
			out,
			autoFocus: pressedOpen,
			onSearch: (q: string) => {
				void searched.load(`${NONPROFITS_ADDRESS}?${new URLSearchParams({ q })}`);
			},
			onLookUp: (ein: string) => {
				setFills(FOUND_BOXES);
				void looked.load(`${NONPROFITS_ADDRESS}/${ein}`);
			},
			onFetchAddress: (ein: string) => {
				setFills(ADDRESS_BOXES);
				void looked.load(`${NONPROFITS_ADDRESS}/${ein}`);
			}
		}
	};
}

/** what the logo's address answers: the logo it put on or took off, or why not. */
type LogoAnswer =
	| { readonly logo: { readonly id: string; readonly src: string } | null }
	| { readonly error: string; readonly reason?: 'failed' };

/**
 * a photo put on as soon as its crop is saved and resized, and taken off at Remove, each a fetcher
 * to its own `address`: neither is part of a card's save, and the screen's loaders are read again
 * after either. the logo and the banner are each one of these.
 *
 * the refusal at the press is the latest answer's — a crop, a resize or an upload that failed, the
 * last said as `failed` — and a crop that comes through clears it.
 */
function usePhotoAddress<A extends LogoAnswer | BannerAnswer>(address: string, failed: string) {
	const fetcher = useFetcher<A>();
	const [refused, setRefused] = useState<string | null>(null);

	const [answered, setAnswered] = useState(fetcher.data);
	if (fetcher.data !== answered) {
		setAnswered(fetcher.data);
		if (fetcher.data !== undefined && 'error' in fetcher.data) {
			setRefused(fetcher.data.reason === 'failed' ? failed : fetcher.data.error);
		}
	}

	return {
		state:
			fetcher.state === 'idle'
				? refused === null
					? undefined
					: { refused }
				: fetcher.formMethod === 'DELETE'
					? ('removing' as const)
					: ('uploading' as const),
		onCropped: (result: Cropped) => {
			if (!result.ok) {
				setRefused(result.refused);
				return;
			}
			setRefused(null);
			const body = new FormData();
			body.set('file', result.blob);
			fetcher.submit(body, { method: 'post', action: address, encType: 'multipart/form-data' });
		},
		onRemove: () => {
			setRefused(null);
			fetcher.submit(null, { method: 'delete', action: address });
		}
	};
}

function LogoControl({ logo }: { readonly logo: LoaderData['logo'] }) {
	const hintId = `${useId()}-hint`;
	const photo = usePhotoAddress<LogoAnswer>(
		LOGO_ADDRESS,
		'That didn’t go through. Choose the logo again.'
	);
	return (
		<fieldset className="adm-fieldset" aria-describedby={hintId}>
			<legend className="adm-fieldset__legend">Logo of your organization</legend>
			<p className="adm-hint" id={hintId}>
				Shown on your donation page, site header and admin sidebar. Square, as a PNG, JPEG or WebP.
			</p>
			<LogoPicker
				src={logo?.src}
				onSquared={photo.onCropped}
				state={photo.state}
				onRemove={photo.onRemove}
			/>
		</fieldset>
	);
}

function BannerControl({ banner }: { readonly banner: LoaderData['banner'] }) {
	const hintId = `${useId()}-hint`;
	const photo = usePhotoAddress<BannerAnswer>(
		BANNER_ADDRESS,
		'That didn’t go through. Choose the banner again.'
	);
	return (
		<fieldset className="adm-fieldset" aria-describedby={hintId}>
			<legend className="adm-fieldset__legend">Banner</legend>
			<p className="adm-hint" id={hintId}>
				The wide picture across the top of your donation page. At least {BANNER_WIDTH_MIN} pixels
				wide, as a PNG, JPEG or WebP. Keep faces and words in the middle: a phone shows the middle 3
				to 1.
			</p>
			<BannerPicker
				src={banner?.src}
				onCropped={photo.onCropped}
				state={photo.state}
				onRemove={photo.onRemove}
			/>
		</fieldset>
	);
}
