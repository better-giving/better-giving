import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { Field } from '@better-giving/operator/components/forms/Field';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { Section } from '@better-giving/operator/components/shell/Layout';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { getFormProps } from '@conform-to/react';
import { useId, useRef, useState } from 'react';
import { type FetcherWithComponents, useFetcher, useLocation } from 'react-router';
import { MARK_RECEIVED_FORM_ID, MARK_RECEIVED_INPUT } from '$lib/donations/pledge-forms';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { defineForm, type FormRejection } from '$lib/forms/definition';
import { localDay } from '../local-day';
import { MoneyField } from '../page-edit/money-field';
import { boxProps, useAdminForm, whichForm } from '../use-admin-form';
import { LocalTime } from '../viewer-time.react';
import { GIFTS_FRAME_ID } from './gifts-table';

// the "Waiting to arrive" card on the Donations screen (../../../routes/_app.admin.donations._index.tsx,
// whose action is Mark received): the stock and IRA (QCD) pledges donors made and staff have not yet
// marked received. a pledge is never a row of the gifts table; Mark received is what makes it one,
// at the value and on the day staff enter in the dialog.

/** one waiting pledge, as the loader projects it. */
export type WaitingPledge = {
	readonly id: string;
	readonly method: 'stock' | 'ira_qcd';
	readonly donorName: string;
	/** null where the donor gave none. */
	readonly donorEmail: string | null;
	/** what was pledged, in words: `50 shares of AAPL`, `$5,000.00 from Fidelity Investments`. */
	readonly pledged: string;
	readonly reference: string;
	/** when the donor pledged it, as an ISO instant. */
	readonly pledgedAt: string;
	/** whether the donor pressed the button saying they asked their broker or custodian for it. */
	readonly told: boolean;
};

export type WaitingCardProps = {
	readonly waiting: {
		readonly total: number;
		/** whether Mark received sends the donor a receipt: false where this deployment sends no mail. */
		readonly receipts: boolean;
		readonly pledges: readonly WaitingPledge[];
	};
};

/** what a row says the donor did once its pledge is `told`, by how they give. */
const DONOR_ACTED: Readonly<Record<WaitingPledge['method'], string>> = {
	stock: 'Donor contacted broker',
	ira_qcd: 'Donor asked custodian'
};

/** what Mark received answers, or its refusal. */
type ReceivedAnswer = {
	readonly form?: FormRejection;
	readonly received?: {
		readonly pledgeId: string;
		/** the value received, formatted. */
		readonly amount: string;
		/** null where the gift's donor could not be read back after the write. */
		readonly donorName: string | null;
		/** the ISO day typed. */
		readonly receivedOn: string;
	};
};

/** where Mark received posts: the Donations screen's index route, whatever route this card is drawn on. */
const RECEIVED_ACTION = '/admin/donations?index';

/** the card's press and `MarkedReceived`'s line are one fetcher, so the line outlives the card. */
const MARK_RECEIVED_FETCHER = 'mark-received';

const MARK_RECEIVED_FORM = defineForm({ id: MARK_RECEIVED_FORM_ID, schema: MARK_RECEIVED_INPUT });

type Received = NonNullable<ReceivedAnswer['received']>;

/**
 * what a landed Mark received says. the screen mounts it in every state, beside the card rather than
 * in it: the last pledge marked unmounts the card on the render its answer lands.
 *
 * the line stands over the press's own revalidation, which keeps the search, and goes for good once
 * the Donations filter or page moves the search off the one it landed on: the keyed fetcher keeps its
 * answer across those navigations, which would otherwise leave it over a list it no longer describes.
 */
export function MarkedReceived() {
	const fetcher = useFetcher<ReceivedAnswer>({ key: MARK_RECEIVED_FETCHER });
	const { search } = useLocation();
	const answer = fetcher.state === 'idle' ? fetcher.data?.received : undefined;
	// the answer last seen and the search it landed on, the search null once a navigation spent it.
	const [landed, setLanded] = useState<{
		readonly answer: Received;
		readonly search: string | null;
	} | null>(null);
	if (answer !== undefined && answer !== landed?.answer) setLanded({ answer, search });
	else if (landed !== null && landed.search !== null && landed.search !== search) {
		setLanded({ ...landed, search: null });
	}
	const received =
		answer !== undefined && landed?.answer === answer && landed.search === search
			? answer
			: undefined;
	// the day as a `time`, which base.css keeps on one line, as Add donation's outcome writes it.
	return (
		<p role="status" className={received === undefined ? 'adm-vh' : undefined}>
			{received === undefined ? null : (
				<StatusWord register="momentary">
					Marked received. {received.amount}
					{received.donorName === null ? '' : ` from ${received.donorName}`} on{' '}
					<time dateTime={received.receivedOn}>{received.receivedOn}</time>.
				</StatusWord>
			)}
		</p>
	);
}

/**
 * the last pledge marked received, kept while a later press is out; '' before any. the Donations table
 * starts its list over on it: the gift it became may be dated among those already read.
 */
export function useLastReceived(): string {
	const fetcher = useFetcher<ReceivedAnswer>({ key: MARK_RECEIVED_FETCHER });
	const landed = fetcher.state === 'idle' ? fetcher.data?.received?.pledgeId : undefined;
	const [last, setLast] = useState(landed ?? '');
	if (landed !== undefined && landed !== last) setLast(landed);
	return last;
}

/** drawn only while something waits: the screen mounts it when `total` is above zero. */
export function WaitingCard({ waiting }: WaitingCardProps) {
	const headingId = useId();
	const fetcher = useFetcher<ReceivedAnswer>({ key: MARK_RECEIVED_FETCHER });
	// the pledge whose dialog is up, and the one the last press was about with the answer in hand as
	// it was made: an answer is shown only in the dialog of the pledge it answered, and the answer in
	// hand at the press is the press before it, which may have been another pledge's.
	const [opened, setOpened] = useState<string | null>(null);
	const [pressed, setPressed] = useState<{
		readonly pledgeId: string;
		readonly over: ReceivedAnswer | undefined;
	} | null>(null);

	// a landed press closes its dialog on the render the revalidated list drops the pledge.
	const landed = fetcher.state === 'idle' ? fetcher.data?.received?.pledgeId : undefined;
	if (opened !== null && landed === opened) setOpened(null);

	const pledge = waiting.pledges.find((one) => one.id === opened);
	const count = `${waiting.total} ${waiting.total === 1 ? 'pledge' : 'pledges'}`;
	return (
		<Section card>
			<div className="adm-record__head">
				<h2 id={headingId} tabIndex={-1}>
					Waiting to arrive
				</h2>
				<StatusWord tone="attention">{count}</StatusWord>
			</div>
			<p className="adm-hint">
				Stocks and IRA (QCD) that donors have pledged. They count toward your totals once you mark
				them received.
			</p>
			{/* biome-ignore lint/a11y/noRedundantRoles: base.css takes the marker off every list, which stops a browser reporting this as a list. */}
			<ul role="list" className="adm-pledges" aria-labelledby={headingId}>
				{waiting.pledges.map((one) => (
					<li key={one.id} className="adm-pledges__row">
						<div>
							<p className="adm-pledges__lead">{one.donorName}</p>
							{one.donorEmail === null ? null : <p className="adm-hint">{one.donorEmail}</p>}
						</div>
						<div>
							<p className="adm-pledges__lead">{one.pledged}</p>
							{one.method === 'ira_qcd' ? <p className="adm-hint">IRA (QCD)</p> : null}
						</div>
						<div>
							<p>
								<span className="adm-hint">Pledged</span>{' '}
								<LocalTime at={one.pledgedAt} style="us-day" />
							</p>
							<p className="adm-hint">
								{one.told ? DONOR_ACTED[one.method] : 'Instructions shown'}
							</p>
						</div>
						<p>
							<span className="adm-hint">Reference</span>{' '}
							<span className="adm-pledges__ref">{one.reference}</span>
						</p>
						<Button
							type="button"
							onClick={() => {
								// a dialog opens empty, never over the refusal its last opening was closed on.
								setPressed(null);
								setOpened(one.id);
							}}
						>
							Mark received
							<span className="adm-vh">
								, {one.donorName}, {one.pledged}
							</span>
						</Button>
					</li>
				))}
			</ul>
			{pledge === undefined ? null : (
				<MarkReceivedDialog
					key={pledge.id}
					pledge={pledge}
					receipts={waiting.receipts}
					fetcher={fetcher}
					answer={
						pressed?.pledgeId === pledge.id && fetcher.data !== pressed.over
							? fetcher.data
							: undefined
					}
					onPress={() => setPressed({ pledgeId: pledge.id, over: fetcher.data })}
					onClose={() => setOpened(null)}
					// the pressed row's button goes with the pledge it marked: back to this card while it
					// stands, else to the gifts table, the screen's one scroll plane.
					fallback={{
						get current() {
							return document.getElementById(headingId) ?? document.getElementById(GIFTS_FRAME_ID);
						}
					}}
				/>
			)}
		</Section>
	);
}

type MarkReceivedDialogProps = {
	readonly pledge: WaitingPledge;
	readonly receipts: boolean;
	readonly fetcher: FetcherWithComponents<ReceivedAnswer>;
	/** the last answer, where it answered a press on this pledge. */
	readonly answer: ReceivedAnswer | undefined;
	readonly onPress: () => void;
	readonly onClose: () => void;
	readonly fallback: { readonly current: HTMLElement | null };
};

function MarkReceivedDialog({
	pledge,
	receipts,
	fetcher,
	answer,
	onPress,
	onClose,
	fallback
}: MarkReceivedDialogProps) {
	// the dialog is drawn only in the browser, after a press, so the operator's day is there at mount.
	const [today] = useState(() => localDay(new Date()));
	const [form, fields] = useAdminForm(MARK_RECEIVED_FORM, answer, {
		defaultValue: { pledge_id: pledge.id, value: '', received_on: today }
	});
	const valueBox = useRef<HTMLInputElement>(null);
	const busy = fetcher.state !== 'idle';
	const refusal = form.errors?.[0];
	const formProps = getFormProps(form);
	return (
		<fetcher.Form
			method="post"
			action={RECEIVED_ACTION}
			{...formProps}
			onSubmit={(event) => {
				onPress();
				formProps.onSubmit(event);
			}}
		>
			<input {...whichForm(MARK_RECEIVED_FORM.id)} />
			<input type="hidden" name={fields.pledge_id.name} value={pledge.id} />
			<Modal
				title="Mark received"
				commit="Mark received"
				commitProps={{
					type: 'submit',
					'aria-busy': busy || undefined,
					'aria-disabled': busy || undefined,
					onClick: (event) => {
						if (busy) event.preventDefault();
					}
				}}
				refusal={refusal === undefined ? null : <FieldMessage>{refusal}</FieldMessage>}
				cancel="Cancel"
				// a press in flight keeps the dialog up for its answer, a refusal included.
				cancelProps={{
					type: 'button',
					'aria-disabled': busy || undefined,
					onClick: () => {
						if (!busy) onClose();
					}
				}}
				onDismiss={() => {
					if (!busy) onClose();
				}}
				initialFocus={valueBox}
				fallbackFocus={fallback}
			>
				{/* the body is the dialog's description, so the receipt is read with the question; a
				    donor who gave no email is sent none, and nobody is where this deployment sends no mail. */}
				<p>
					{pledge.pledged} from {pledge.donorName}, reference {pledge.reference}.
					{!receipts || pledge.donorEmail === null
						? null
						: ' Marking this received emails the donor a receipt.'}
				</p>
				<MoneyField
					id={fields.value.id}
					name={fields.value.name}
					defaultValue=""
					currency={FORM_CURRENCY}
					label="Value received"
					hint="Dollar value on the day they arrived."
					affix="$"
					affixAt="start"
					error={fields.value.errors?.[0]}
					inputRef={valueBox}
				/>
				<Field label="Date received" type="date" {...boxProps(fields.received_on)} />
			</Modal>
		</fetcher.Form>
	);
}
