import { BrandMark } from '@better-giving/operator/components/status/BrandMark';
import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Modal } from '../../modal';
import {
	SHARE_CHANNEL_LABELS,
	SHARE_CHANNELS,
	type ShareChannel,
	shareHref
} from '../../page/share';
import { useTips } from '../../use-tips';
import { Glyph } from './glyph';
import type { PageSharing } from './types';

// the share button at the end of the site nav (../site-nav.tsx), and the dialog it opens: the page's
// channels in their fixed order ($lib/page/share.ts), a row each. a network's row opens that
// network's share page in a new tab and says so in its name; Email opens a mail draft; Copy link
// writes the page's address to the clipboard. no row closes the dialog, and it opens afresh each
// time, since nothing of it stands while it is down.
//
// a copy turns the row into the registry's done button, reading Link copied, for `SETTLE_MS`. a
// refused copy leaves the row as it was: under it the dialog says the copy failed and what to do
// instead, over the address as text to select, and that stays until a copy lands or the dialog
// closes. both outcomes are also announced, from one polite status region that is in the dialog from
// its first paint, and each refusal is a new node in it, so a second one is announced too.
//
// a network's mark is that network's own file (packages/operator's BrandMark.jsx), drawn in that
// network's colour; Email and Copy link draw the form's own glyphs.

/** what the dialog calls the page, in its title and in the address's name. */
export type ShareSubject = 'program' | 'campaign' | 'fundraiser' | 'page';

export type ShareProps = {
	readonly sharing: PageSharing;
	readonly subject: ShareSubject;
};

/** how long Copy link says a copy landed, as packages/operator's CopyControl.jsx holds its own. */
export const SETTLE_MS = 2000;

const ROW = 'ds-btn ds-btn-secondary ds-btn-field ds-btn-full ds-btn-start';

export function ShareButton({ sharing, subject }: ShareProps) {
	useTips();
	const [open, setOpen] = useState(false);
	const button = useRef<HTMLButtonElement>(null);
	const tip = useId();
	return (
		<>
			<button
				ref={button}
				type="button"
				className="ds-icon-bare ds-icon-bare-xs-plus"
				aria-label="Share"
				aria-haspopup="dialog"
				data-ds-tip={tip}
				onClick={() => setOpen(true)}
			>
				<Glyph name="share" />
			</button>
			<Tip id={tip}>Share</Tip>
			{open ? (
				<ShareDialog
					sharing={sharing}
					subject={subject}
					opener={button}
					onClose={() => setOpen(false)}
				/>
			) : null}
		</>
	);
}

/** the registry's tip over an icon button, which its `aria-label` already names. */
function Tip({ id, children }: { readonly id: string; readonly children: string }) {
	return (
		<span id={id} className="ds-tip page-tip" popover="manual" role="tooltip" aria-hidden="true">
			{children}
		</span>
	);
}

function ShareDialog({
	sharing,
	subject,
	opener,
	onClose
}: ShareProps & {
	readonly opener: RefObject<HTMLButtonElement | null>;
	readonly onClose: () => void;
}) {
	const title = useId();
	const tip = useId();
	const copyLink = useRef<HTMLButtonElement>(null);
	return (
		<Modal
			role="dialog"
			labelledBy={title}
			className="ds-dialog-panel"
			onDismiss={onClose}
			closeOnScrim
			initialFocus={copyLink}
			fallbackFocus={[opener]}
		>
			<div className="page-share-head">
				<h2 className="ds-dialog-title" id={title}>
					Share this {subject}
				</h2>
				<button
					type="button"
					className="ds-icon-bare ds-icon-bare-sm"
					aria-label="Close"
					data-ds-tip={tip}
					onClick={onClose}
				>
					<Glyph name="close" />
				</button>
				<Tip id={tip}>Close</Tip>
			</div>
			<div className="page-share-rows">
				{SHARE_CHANNELS.map((channel) =>
					channel === 'copy-link' ? (
						<CopyLink key={channel} url={sharing.url} subject={subject} buttonRef={copyLink} />
					) : channel === 'email' ? (
						<a key={channel} className={ROW} href={shareHref(channel, sharing)}>
							<Glyph name="mail" className="page-share-mark" />
							{SHARE_CHANNEL_LABELS[channel]}
						</a>
					) : (
						<NetworkRow key={channel} network={channel} sharing={sharing} />
					)
				)}
			</div>
		</Modal>
	);
}

function NetworkRow({
	network,
	sharing
}: {
	readonly network: Exclude<ShareChannel, 'copy-link' | 'email'>;
	readonly sharing: PageSharing;
}) {
	return (
		<a
			className={ROW}
			href={shareHref(network, sharing)}
			target="_blank"
			rel="noopener noreferrer"
			aria-label={`${SHARE_CHANNEL_LABELS[network]}, opens in a new tab`}
		>
			<BrandMark platform={network} className="page-share-mark" />
			{SHARE_CHANNEL_LABELS[network]}
		</a>
	);
}

function CopyLink({
	url,
	subject,
	buttonRef
}: {
	readonly url: string;
	readonly subject: ShareSubject;
	readonly buttonRef: RefObject<HTMLButtonElement | null>;
}) {
	const [outcome, setOutcome] = useState<'idle' | 'copied' | 'refused'>('idle');
	// the refusals so far, which key the refusal's words, so each one is a new node.
	const [refusals, setRefusals] = useState(0);
	const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(settle.current), []);

	const copied = outcome === 'copied';
	const copy = async () => {
		// the done look stops a pointer, but Enter and Space still press the button.
		if (copied) return;
		try {
			await navigator.clipboard.writeText(url);
		} catch {
			setOutcome('refused');
			setRefusals((count) => count + 1);
			return;
		}
		setOutcome('copied');
		settle.current = setTimeout(() => setOutcome('idle'), SETTLE_MS);
	};

	return (
		<div>
			<button ref={buttonRef} type="button" className={ROW} data-done={copied} onClick={copy}>
				<span className="page-share-swap">
					<Glyph name="link" className="page-share-mark" />
					<Glyph name="tick" className="page-share-mark" />
				</span>
				{copied ? 'Link copied' : SHARE_CHANNEL_LABELS['copy-link']}
			</button>
			<div role="status">
				{copied ? <span className="vh">Link copied</span> : null}
				{outcome === 'refused' ? (
					<div key={refusals} className="page-share-refused">
						<p className="page-share-refused-title">Couldn’t copy the link</p>
						<p className="page-share-refused-fix">Select the address and copy it.</p>
					</div>
				) : null}
			</div>
			{outcome === 'refused' ? <Address url={url} label={`Link to this ${subject}`} /> : null}
		</div>
	);
}

/** the address as text, whole at any width: as tall as its lines, and all of it selected on focus. */
function Address({ url, label }: { readonly url: string; readonly label: string }) {
	const field = useRef<HTMLTextAreaElement>(null);
	useLayoutEffect(() => {
		const node = field.current;
		// a browser with `field-sizing` (../page.css) grows the box itself.
		if (node === null || CSS.supports('field-sizing', 'content')) return;
		node.style.blockSize = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
	}, []);
	return (
		<textarea
			ref={field}
			className="ds-field-input ds-field-input-mono page-share-address"
			aria-label={label}
			readOnly
			rows={1}
			value={url}
			onFocus={(event) => event.currentTarget.select()}
		/>
	);
}
