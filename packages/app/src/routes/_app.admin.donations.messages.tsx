import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { href, useFetcher, useSearchParams, useSubmit } from 'react-router';
import { z } from 'zod';
import { type CrumbHandle, useCrumbs } from '$lib/admin/crumbs';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import {
	type PressOutcome,
	type PressState,
	PublicMessages
} from '$lib/admin/messages/public-messages';
import { type AdminActionData, resultFor } from '$lib/admin/use-admin-form';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import { invalid, type ParsedForm, parseForm, submittedForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import { readModeratedMessages, setNoteHidden } from '$lib/server/pages/messages';
import { MESSAGE_FILTERS, readMessageStandings } from '$lib/server/pages/message-filters';
import { screenTitle } from '$lib/admin/screen-title';
import { filterSearch, isFiltered, readFilter } from '$lib/table-filters';
import { useTableFilters } from '$lib/admin/table-filters';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donations.messages';

// Public messages: the notes donors asked to show on the donate page, each with Hide or Show again.
// staff and members may both press either: it is moderation of what the page shows rather than
// configuration, so no `STAFF_USER_ID` gate.
//
// what is listed and what a press writes are `$lib/server/pages/messages.ts`. a press answers on
// this screen without navigating, so it suits a fetcher, one per row so a second press cancels no
// other row's: a landed press returns which way it went and the gift it named, and a refusal names
// the gift beside the form's error. the list past the first batch is
// read by ./_app.admin.donations.messages.older.ts.

const SCREEN_TITLE = 'Public messages';

export const handle = {
	crumbs: ({ pathname }) => [
		{ href: href('/admin/donations'), label: 'Gifts' },
		{ href: pathname, label: SCREEN_TITLE }
	]
} satisfies CrumbHandle;

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, url }: Route.LoaderArgs) {
	try {
		const first = await readModeratedMessages(
			context.get(database),
			null,
			readMessageStandings(url.searchParams)
		);
		return {
			...first,
			// the column filters, which the screen reads its selections against in the address.
			filters: MESSAGE_FILTERS,
			// whether any of them narrowed the rows, so an empty list says which emptiness this is.
			filtered: isFiltered(url.searchParams, MESSAGE_FILTERS)
		};
	} catch (e) {
		console.error('listing public messages failed:', e);
		loadFailed('The public messages list');
	}
}

const HIDE_FORM_ID = 'message-hide';
const SHOW_FORM_ID = 'message-show';
const FORM_IDS = [HIDE_FORM_ID, SHOW_FORM_ID] as const;

/** the box a row's press names its gift in. */
const DONATION_ID = 'donation_id';
const ROW_PRESS = z.object({ [DONATION_ID]: z.string() });

const HIDE = defineForm({ id: HIDE_FORM_ID, schema: ROW_PRESS });
const SHOW = defineForm({ id: SHOW_FORM_ID, schema: ROW_PRESS });

const NOT_LISTED =
	'That message is no longer on this list. Reload to see the messages as they are now.';
const PRESS_FAILED = {
	[HIDE_FORM_ID]: 'Couldn’t hide this message. Try again.',
	[SHOW_FORM_ID]: 'Couldn’t show this message again. Try again.'
} as const;

export async function action({ context, request }: Route.ActionArgs) {
	const body = await request.formData();
	const db = context.get(database);
	switch (submittedForm(body, FORM_IDS)) {
		case HIDE_FORM_ID:
			return rowPress(HIDE_FORM_ID, parseForm(body, HIDE));
		case SHOW_FORM_ID:
			return rowPress(SHOW_FORM_ID, parseForm(body, SHOW));
	}

	async function rowPress(
		pressed: (typeof FORM_IDS)[number],
		submission: ParsedForm<z.output<typeof ROW_PRESS>>
	) {
		if (!submission.ok) return invalid(400, submission.reject());
		const donationId = submission.value[DONATION_ID];
		const hide = pressed === HIDE_FORM_ID;
		try {
			if (!(await setNoteHidden(db, donationId, hide, new Date()))) {
				return invalid(404, submission.reject({ formErrors: [NOT_LISTED] }), { donationId });
			}
		} catch (e) {
			console.error(`${pressed} on gift ${donationId} failed:`, e);
			return invalid(500, submission.reject({ formErrors: [PRESS_FAILED[pressed]] }), {
				donationId
			});
		}
		return { landed: hide ? ('hidden' as const) : ('shown' as const), donationId };
	}
}

/**
 * the action's answer as the screen takes it: which way a press landed, or the sentence it was
 * refused with on the row it named. a refusal naming no gift — a body nobody's press sends — is
 * no row's.
 */
function pressOutcome(answer: AdminActionData): PressOutcome | null {
	const donationId = answer?.donationId;
	if (typeof donationId !== 'string') return null;
	const landed = answer?.landed;
	if (landed === 'hidden' || landed === 'shown') return { donationId, landed };
	const pressed = answer?.form?.id === HIDE_FORM_ID ? HIDE : SHOW;
	const refused = resultFor(pressed, answer)?.error?.['']?.at(-1);
	return refused === undefined ? null : { donationId, refused };
}

/** the fetcher a row's presses go through, one per gift, so a press on one row cancels no other's. */
const pressKey = (donationId: string) => `message-press-${donationId}`;

export default function PublicMessagesScreen({ loaderData }: Route.ComponentProps) {
	const submit = useSubmit();
	// every row pressed so far, in the order first pressed: each holds its own fetcher below.
	const [pressed, setPressed] = useState<readonly string[]>([]);
	const [presses, setPresses] = useState<Readonly<Record<string, PressState>>>({});
	const [search] = useSearchParams();
	const under = filterSearch(search, loaderData.filters).toString();
	const {
		rows: messages,
		more,
		revise
	} = useLoadMore({
		rows: loaderData.messages,
		next: loaderData.next,
		under,
		read: batchesFrom(href('/admin/donations/messages/older'), under)
	});
	const standings = readFilter(search, loaderData.filters[0]);
	// the one standing the list is narrowed to, or undefined where it lists both.
	const only = standings.length === 1 ? standings[0] : undefined;
	const record = useCallback(
		(donationId: string, state: PressState) => {
			setPresses((all) => {
				const was = all[donationId];
				if (was?.pending === state.pending && was.outcome === state.outcome) return all;
				return { ...all, [donationId]: state };
			});
			// a landed press is in the re-read first batch already. a row past it is not read again, so
			// it is redrawn as the press left it, or dropped where the filter no longer lists it.
			const { pending, outcome } = state;
			if (pending || outcome === null || !('landed' in outcome)) return;
			const { landed } = outcome;
			revise(donationId, (row) =>
				only === undefined || only === landed ? { ...row, hidden: landed === 'hidden' } : null
			);
		},
		[revise, only]
	);
	const press = (form: typeof HIDE_FORM_ID | typeof SHOW_FORM_ID) => (donationId: string) => {
		setPressed((ids) => (ids.includes(donationId) ? ids : [...ids, donationId]));
		submit(
			{ [WHICH_FORM]: form, [DONATION_ID]: donationId },
			{ method: 'post', navigate: false, fetcherKey: pressKey(donationId) }
		);
	};
	const filtering = useTableFilters(loaderData.filters);
	return (
		<>
			{pressed.map((donationId) => (
				<RowPress key={donationId} donationId={donationId} onState={record} />
			))}
			<PublicMessages
				messages={messages}
				total={loaderData.total}
				presses={presses}
				onHide={press(HIDE_FORM_ID)}
				onShow={press(SHOW_FORM_ID)}
				more={more}
				crumbs={useCrumbs()}
				filtering={filtering}
				filtered={loaderData.filtered}
			/>
		</>
	);
}

/**
 * one pressed row's fetcher, which draws nothing and hands the screen where that row's press
 * stands: a hook cannot be called once per row of a list that grows. handed up in a layout effect,
 * so the screen redraws with it before the browser paints the state it replaces.
 */
function RowPress({
	donationId,
	onState
}: {
	readonly donationId: string;
	readonly onState: (donationId: string, state: PressState) => void;
}) {
	const fetcher = useFetcher<AdminActionData>({ key: pressKey(donationId) });
	// memoized on the answer itself: the screen tells one outcome from the next by identity, so a
	// fresh object per render would replay the last landing on every one.
	const outcome = useMemo(() => pressOutcome(fetcher.data), [fetcher.data]);
	// pending through the re-read, so a landed press is drawn over its new row.
	const pending = fetcher.state !== 'idle';
	useLayoutEffect(
		() => onState(donationId, { pending, outcome }),
		[donationId, onState, pending, outcome]
	);
	return null;
}
