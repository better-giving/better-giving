import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { href, useFetcher, useSearchParams, useSubmit } from 'react-router';
import { useTableFilters } from '$lib/admin/table-filters';
import { type FilterDef, filterSearch } from '$lib/table-filters';
import { type AdminActionData, resultFor } from '$lib/admin/use-admin-form';
import { readNextBatch } from '$lib/next-batch';
import {
	type RowOutcome,
	type RowPress,
	type SupporterPageBatch,
	type SupporterPageRow,
	SupporterPages,
	type SupporterSetting
} from './supporter-pages';
import { defineForm } from '$lib/forms/definition';
import {
	HIDE_SCHEMA,
	SETTING_SCHEMA,
	SHOW_SCHEMA,
	SUPPORTER_PAGES_FORMS
} from '$lib/supporters/pages-forms';

// the Supporter pages tab as the Campaigns screen mounts it
// (../../../routes/_app.admin.campaigns._index.tsx): `SupporterPages` over the fetchers its
// presses go through. each press answers on the screen without navigating, through a fetcher of
// its own, one per row so a press on one row cancels no other's; the setting's save has one more.
// a fetcher posts to the route it is mounted under, which is the Campaigns route, whose action
// reads the three forms (../../server/supporters/screen.ts).

/** what the route's loader reads for the tab. */
export type SupporterTabData = {
	readonly orgName: string;
	readonly setting: Omit<SupporterSetting, 'pending' | 'saved' | 'refused'>;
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
	const refused = (resultFor(HIDE, answer) ?? resultFor(SHOW, answer))?.error?.['']?.at(-1);
	return refused === undefined ? null : { refused };
}

const SETTING = defineForm({ id: SUPPORTER_PAGES_FORMS.saveSetting, schema: SETTING_SCHEMA });
const HIDE = defineForm({ id: SUPPORTER_PAGES_FORMS.hide, schema: HIDE_SCHEMA });
const SHOW = defineForm({ id: SUPPORTER_PAGES_FORMS.show, schema: SHOW_SCHEMA });

/** the fetcher a row's presses go through, one per page. */
const pressKey = (pageId: string) => `supporter-page-press-${pageId}`;

/** where Show more pages asks for the batch after the last one the screen holds. */
const MORE = href('/admin/campaigns/supporter-pages/more');

export function SupporterTab({ tab }: { readonly tab: SupporterTabData }) {
	const submit = useSubmit();
	const setting = useFetcher<AdminActionData>({ key: 'supporter-setting' });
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
	const settingRefused = resultFor(SETTING, setting.data)?.error?.['']?.at(-1) ?? null;
	const filtering = useTableFilters(tab.filters);
	// the filter keys the first batch was read under: Show more pages asks under them, and the
	// batches it brought start over when they change.
	const [search] = useSearchParams();
	const under = filterSearch(search, tab.filters).toString();
	return (
		<>
			{pressed.map((pageId) => (
				<RowFetcher key={pageId} pageId={pageId} onState={record} />
			))}
			<SupporterPages
				orgName={tab.orgName}
				setting={{
					...tab.setting,
					pending: setting.state !== 'idle',
					saved: setting.state === 'idle' && setting.data?.saved === 'setting',
					refused: setting.state === 'idle' ? settingRefused : null
				}}
				pages={tab.pages}
				total={tab.total}
				next={tab.next}
				filtering={filtering}
				filtered={tab.filtered}
				listedUnder={under}
				onShowMore={(after) =>
					readNextBatch<SupporterPageBatch & { readonly kind: 'pages' }>(
						MORE,
						after,
						'pages',
						new URLSearchParams(under)
					)
				}
				presses={presses}
				onSaveSetting={(body) => setting.submit(body, { method: 'post' })}
				onHide={press}
				onShow={press}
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
