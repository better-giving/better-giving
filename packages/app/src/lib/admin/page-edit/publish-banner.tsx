import { Button } from '@better-giving/operator/components/controls/Button';
import { CopyControl } from '@better-giving/operator/components/controls/CopyControl';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Form } from 'react-router';
import { LinkBox } from '../link-box';
import { recordVersion, whichForm } from '../use-admin-form';
import type { BannerState } from '$lib/page/edit-forms';
import { PUBLISH_FORM_ID, UNDO_FORM_ID, UNPUBLISH_FORM_ID } from '$lib/page/publish-form';
import { formRefusal, useScreenAnswer, useScreenWrite } from './section-card';

// the banner over a page's edit screen: where the page stands against what donors see, and the
// presses that move it. every section's Save writes the draft; donors see it only at Publish.
//
// - not public (never published, or unpublished): Publish, and Preview page, which opens the draft.
// - public, the draft as published: the address, Unpublish, and View live page.
// - Undo publish beside either public state, while a Publish replaced an earlier live page: it puts
//   that page back live, and pressed again puts this one back.
// - public with saved changes donors do not see yet: Publish changes, Unpublish, View live page.
// - ended: the campaign's page shows its ended screen; Publish puts it back up as drafted.
//
// public is the done tone and ended the note; the others are the attention tone, since something
// stands between the draft and donors. a press that moves the page takes itself off the banner, so
// focus goes to the screen's heading. the home page is always public and has no Unpublish, so with
// nothing waiting it draws the presses alone and no banner to say what is always true. its presses
// stand under the banner and not in it, so Undo publish keeps the focus when the banner comes or
// goes. the presses post to the
// screen's action ($lib/server/pages/publish.ts's `answerPublishPress`) against the version drawn.
// `liveLink` is the word on the link to `livePath`, which opens in a new tab: View live page for a
// campaign, and Open Home page on the home page's screen, the staff surface's one way to `/`.
// `copyUrl` puts Copy link beside it and `donateUrl` Copy donate link; the home page passes both,
// since it is always live.

type PublishBannerProps = {
	readonly state: BannerState;
	/** the page's version the screen was drawn at. */
	readonly version: number;
	/** what the page is called in the banner's words: "campaign", "Home page". */
	readonly noun: 'campaign' | 'Home page';
	/** where donors reach a public campaign, host included — `example.org/winter-coats`. the home
	 * page's banner names none. */
	readonly address?: string | null;
	/** the path the live page answers on. */
	readonly livePath: string | null;
	/** the preview route framing the draft. */
	readonly preview: string;
	/** Unpublish is offered. */
	readonly unpublishable: boolean;
	/** Undo publish is offered: a Publish replaced an earlier live page, which Undo puts back. */
	readonly undoable: boolean;
	/** whether the link to the live page is offered, and its word. */
	readonly liveLink: false | string;
	/** the full address Copy link copies; left out, no Copy link is drawn. */
	readonly copyUrl?: string | undefined;
	/** the full address Copy donate link copies, the donation box alone; left out, none is drawn. */
	readonly donateUrl?: string | undefined;
};

const WORDS: Record<BannerState, (noun: PublishBannerProps['noun']) => string> = {
	not_public: (noun) => `Your ${noun} is not public yet`,
	public: (noun) => `Your ${noun} is public`,
	changed: () => 'Changes not public yet',
	ended: () => 'This campaign has ended'
};

export function PublishBanner({
	state,
	version,
	noun,
	address,
	livePath,
	preview,
	unpublishable,
	undoable,
	liveLink,
	copyUrl,
	donateUrl
}: PublishBannerProps) {
	const { writing, posted } = useScreenWrite();
	const answer = useScreenAnswer();
	const [blocked, setBlocked] = useState<readonly string[]>([]);
	const refusal =
		formRefusal({ id: PUBLISH_FORM_ID }, answer) ??
		formRefusal({ id: UNPUBLISH_FORM_ID }, answer) ??
		formRefusal({ id: UNDO_FORM_ID }, answer);

	const stood = useRef(state);
	useEffect(() => {
		if (state === stood.current) return;
		stood.current = state;
		// a card's Save moves the page to `changed` and keeps its own press
		if (state === 'changed' || document.activeElement !== document.body) return;
		document.querySelector<HTMLElement>('h1')?.focus();
	}, [state]);

	const press = (id: string, label: string, variant: 'primary' | 'default') => (
		<Form method="post" key={id}>
			<input {...whichForm(id)} />
			<input {...recordVersion(version)} />
			<Button
				type="submit"
				variant={variant}
				aria-busy={posted === id || undefined}
				aria-disabled={writing || undefined}
				onClick={(event) => {
					if (writing) event.preventDefault();
				}}
			>
				{label}
			</Button>
		</Form>
	);
	const open = (to: string, label: string) => (
		<Button as="a" href={to} target="_blank" rel="noopener" markAfter="external-link" key={label}>
			{label}
		</Button>
	);

	const actions: ReactNode[] = [];
	if (state === 'not_public') {
		actions.push(press(PUBLISH_FORM_ID, 'Publish', 'primary'), open(preview, 'Preview page'));
	} else if (state === 'changed') {
		actions.push(press(PUBLISH_FORM_ID, 'Publish changes', 'primary'));
	} else if (state === 'ended') {
		actions.push(press(PUBLISH_FORM_ID, 'Publish', 'primary'), open(preview, 'Preview page'));
	}
	if (undoable && (state === 'public' || state === 'changed')) {
		actions.push(press(UNDO_FORM_ID, 'Undo publish', 'default'));
	}
	if (unpublishable) actions.push(press(UNPUBLISH_FORM_ID, 'Unpublish', 'default'));
	if (liveLink !== false && (state === 'public' || state === 'changed') && livePath !== null) {
		actions.push(open(livePath, liveLink));
	}
	const links = [
		{ url: copyUrl, wording: 'Copy link', copied: 'Link copied', label: `${noun} link` },
		{
			url: donateUrl,
			wording: 'Copy donate link',
			copied: 'Donate link copied',
			label: 'Donate link'
		}
	].flatMap(({ url, ...link }) => (url === undefined ? [] : [{ url, ...link }]));
	for (const { url, wording, copied, label } of links) {
		actions.push(
			<CopyControl
				key={label}
				text={url}
				wording={wording}
				copied={copied}
				wayOut="The link is shown below, to copy by hand."
				onBlocked={() => setBlocked((held) => [...held, label])}
			/>
		);
	}

	const row = <div className="adm-actions">{actions}</div>;
	const home = noun === 'Home page';

	return (
		<div className="adm-stack adm-stack--tight">
			{home && state === 'public' ? null : (
				<Banner
					tone={state === 'public' ? 'done' : state === 'ended' ? 'note' : 'attention'}
					word={WORDS[state](noun)}
					actions={home ? undefined : row}
				>
					{sentence(state, noun, address)}
				</Banner>
			)}
			{home ? row : null}
			{links
				.filter(({ label }) => blocked.includes(label))
				.map(({ url, label }) => (
					<LinkBox key={label} url={url} label={label} />
				))}
			<p role="status" className={refusal === null ? 'adm-vh' : undefined}>
				{refusal === null ? null : (
					<StatusWord register="momentary" blocked mark="circle-alert">
						{refusal}
					</StatusWord>
				)}
			</p>
		</div>
	);
}

function sentence(
	state: BannerState,
	noun: PublishBannerProps['noun'],
	address: PublishBannerProps['address']
): ReactNode {
	switch (state) {
		case 'not_public':
			return `Donors can’t see it. Everything you save stays in your draft until you publish.`;
		case 'public':
			return <>Donors can see it at {address}.</>;
		case 'changed':
			return `You’ve saved changes donors can’t see yet. They see the ${noun === 'campaign' ? 'campaign' : 'page'} as it was last published.`;
		case 'ended':
			return 'Its page shows that it has ended and takes no gifts.';
	}
}
