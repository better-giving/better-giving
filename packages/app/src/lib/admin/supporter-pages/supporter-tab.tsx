import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { href, useFetcher, useSearchParams, useSubmit } from 'react-router';
import { batchesFrom } from '$lib/admin/load-more';
import { useTableFilters } from '$lib/admin/table-filters';
import { type FilterDef, filterSearch } from '$lib/table-filters';
import { type AdminActionData, resultFor } from '$lib/admin/use-admin-form';
import {
	type RowOutcome,
	type RowPress,
	type SupporterPageRow,
	SupporterPages,
	type SupporterPagesProps
} from './supporter-pages';
import { defineForm } from '$lib/forms/definition';
import {
	END_SCHEMA,
	HIDE_SCHEMA,
	SHOW_SCHEMA,
	SUPPORTER_PAGES_FORMS
} from '$lib/supporters/pages-forms';

// the Supporter campaigns tab as the Campaigns screen mounts it
// (../../../routes/_app.admin.campaigns._index.tsx): `SupporterPages` over the fetchers its
// presses go through. each press answers on the screen without navigating, through a fetcher of
// its own, one per row so a press on one row cancels no other's. a fetcher posts to the route it is
// mounted under, which is the Campaigns route, whose action handles the row forms
// (../../server/supporters/screen.ts).

/** what the route's loader reads for the tab. */
export type SupporterTabData = {
	/** whether supporters may start a campaign. */
	readonly enabled: boolean;
	/** Whether the reader may change the setting. */
	readonly mayManage: boolean;
	readonly pages: readonly SupporterPageRow[];
	readonly total: number;
	readonly next: string | null;
	/** the list's column filters, whose selections are read off the address. */
	readonly filters: readonly FilterDef[];
	/** whether a filter narrowed the pages. */
	readonly filtered: boolean;
};

/** the action's answer to a row's press, as the row takes it; null for one naming no page. */
function rowOutcome(answer: AdminActionData): RowOutcome | null {
	if (typeof answer?.pageId !== 'string') return null;
	const landed = answer.landed;
	if (landed === 'hidden' || landed === 'shown') return { landed };
	if (
		landed === 'ended' &&
		typeof answer.endedAt === 'string' &&
		(typeof answer.endedOn === 'string' || answer.endedOn === null)
	) {
		return { landed, endedAt: answer.endedAt, endedOn: answer.endedOn };
	}
	const hide = resultFor(HIDE, answer);
	const show = resultFor(SHOW, answer);
	const result = hide ?? show ?? resultFor(END, answer);
	const refused =
		result?.error?.['']?.at(-1) ??
		Object.values(result?.error ?? {})
			.flat()
			.filter((entry): entry is string => typeof entry === 'string')
			.at(-1);
	return refused === undefined ? null : { kind: hide ? 'hide' : show ? 'show' : 'end', refused };
}

const HIDE = defineForm({ id: SUPPORTER_PAGES_FORMS.hide, schema: HIDE_SCHEMA });
const SHOW = defineForm({ id: SUPPORTER_PAGES_FORMS.show, schema: SHOW_SCHEMA });
const END = defineForm({ id: SUPPORTER_PAGES_FORMS.end, schema: END_SCHEMA });

/** the fetcher a row's presses go through, one per page. */
const pressKey = (pageId: string) => `supporter-page-press-${pageId}`;

/** where Load more asks for the batch after the last one the screen holds. */
const MORE = href('/admin/campaigns/supporter-pages/more');

export function SupporterTab({
	tab,
	setting
}: {
	readonly tab: SupporterTabData;
	readonly setting: SupporterPagesProps['setting'];
}) {
	const submit = useSubmit();
	const [pressed, setPressed] = useState<readonly string[]>([]);
	const [presses, setPresses] = useState<Readonly<Record<string, RowPress>>>({});
	const record = useCallback((pageId: string, state: RowPress) => {
		setPresses((all) => {
			const was = all[pageId];
			if (was?.pending === state.pending && was.outcome === state.outcome) return all;
			return { ...all, [pageId]: state };
		});
	}, []);
	const press = (pageId: string, body: FormData) => {
		setPressed((ids) => (ids.includes(pageId) ? ids : [...ids, pageId]));
		submit(body, { method: 'post', navigate: false, fetcherKey: pressKey(pageId) });
	};
	const filtering = useTableFilters(tab.filters);
	// the filter keys the first batch was read under: Load more asks under them, and the list starts
	// over when they change.
	const [search] = useSearchParams();
	const under = filterSearch(search, tab.filters).toString();
	return (
		<>
			{pressed.map((pageId) => (
				<RowFetcher key={pageId} pageId={pageId} onState={record} />
			))}
			<SupporterPages
				enabled={tab.enabled}
				setting={setting}
				pages={tab.pages}
				total={tab.total}
				next={tab.next}
				filtering={filtering}
				filtered={tab.filtered}
				listedUnder={under}
				onLoadMore={batchesFrom(MORE, under)}
				presses={presses}
				onHide={press}
				onShow={press}
				onEnd={press}
			/>
		</>
	);
}

/**
 * one pressed row's fetcher, which draws nothing and hands the screen where that row's press
 * stands, in a layout effect so the screen redraws with it before the browser paints. as
 * `RowPress` in ../../../routes/_app.admin.donations.messages.tsx.
 */
function RowFetcher({
	pageId,
	onState
}: {
	readonly pageId: string;
	readonly onState: (pageId: string, state: RowPress) => void;
}) {
	const fetcher = useFetcher<AdminActionData>({ key: pressKey(pageId) });
	// memoized on the answer itself: the screen tells one outcome from the next by identity.
	const outcome = useMemo(() => rowOutcome(fetcher.data), [fetcher.data]);
	const pending = fetcher.state !== 'idle';
	useLayoutEffect(() => onState(pageId, { pending, outcome }), [pageId, onState, pending, outcome]);
	return null;
}
