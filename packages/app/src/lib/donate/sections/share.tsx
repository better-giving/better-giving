import { BrandMark } from '@better-giving/operator/components/status/BrandMark';
import {
	Fragment,
	type RefObject,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState
} from 'react';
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

// the share button at the end of the site nav (../site-nav.tsx), the dialog it opens, and the
// inline share card shown after a gift or on a gift's page (../donate-form.tsx, ../gift-page.tsx):
// the page's channels in their fixed order ($lib/page/share.ts). a network's control opens that
// network's share page in a new tab and says so in its name; Email opens a mail draft; Copy link
// writes the page's address to the clipboard. no control closes the dialog, and the dialog opens
// afresh each time, since nothing of it stands while it is down.
//
// a copy turns the control into the registry's done button, reading Link copied, for `SETTLE_MS`. a
// refused copy leaves the control as it was: in the dialog it appears under Copy link and clears
// when a copy lands or the dialog closes; in the inline card it appears directly under the icon row
// and clears when a copy lands or the card unmounts. both outcomes are announced from one polite
// status region present from the first paint, and each refusal is a new node in it, so a second one
// is announced too.
//
// a network's mark is that network's own file (packages/operator's BrandMark.jsx), drawn in that
// network's colour; in the dialog X draws its mark alone while keeping its accessible name, and in
// the inline card every channel draws its mark alone with a tooltip. Email and Copy link draw the
// form's own glyphs.

/** what the dialog and card call the page, in their title and in the address's name. */
export type ShareSubject = 'program' | 'campaign' | 'page' | 'donate-page';

function shareTarget(subject: ShareSubject): string {
	return subject === 'donate-page' ? 'the donate page' : `this ${subject}`;
}

export type ShareProps = {
	readonly sharing: PageSharing;
	readonly subject: ShareSubject;
};

/** how long Copy link says a copy landed, as packages/operator's CopyControl.jsx holds its own. */
export const SETTLE_MS = 2000;

const ROW = 'ds-btn ds-btn-secondary ds-btn-field ds-btn-full ds-btn-start';
const INLINE = 'ds-btn ds-btn-secondary ds-btn-icon';
const COPY_DONE = 'Link copied';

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
					Share {shareTarget(subject)}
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
						<NetworkRow key={channel} network={channel} sharing={sharing} className={ROW} />
					)
				)}
			</div>
		</Modal>
	);
}

/**
 * inline share card rendered directly in a donor page after a gift or on a gift's page.
 *
 * draws one row of icon-only buttons with tooltips, sharing the dialog's channel list, copy timer,
 * status region, and refusal fallback.
 */
export function ShareCard({
	sharing,
	subject,
	className
}: ShareProps & { readonly className?: string | undefined }) {
	useTips();
	const headingId = useId();
	const tipPrefix = useId();
	const { outcome, copied, refusals, copy } = useCopyLink(sharing.url);
	return (
		<section
			className={className ? `page-share-card ${className}` : 'page-share-card'}
			aria-labelledby={headingId}
		>
			<h2 className="page-share-card-title" id={headingId}>
				Share {shareTarget(subject)}
			</h2>
			<div className="page-share-inline">
				{SHARE_CHANNELS.map((channel) => {
					const tipId = `${tipPrefix}-${channel}`;
					if (channel === 'copy-link') {
						const label = copied ? COPY_DONE : SHARE_CHANNEL_LABELS['copy-link'];
						return (
							<Fragment key={channel}>
								<button
									type="button"
									className={INLINE}
									aria-label={label}
									data-done={copied}
									data-ds-tip={tipId}
									onClick={copy}
								>
									<CopyLinkMark />
								</button>
								<Tip id={tipId}>{label}</Tip>
							</Fragment>
						);
					}
					if (channel === 'email') {
						const label = SHARE_CHANNEL_LABELS.email;
						return (
							<Fragment key={channel}>
								<a
									className={INLINE}
									href={shareHref(channel, sharing)}
									aria-label={label}
									data-ds-tip={tipId}
								>
									<Glyph name="mail" className="page-share-mark" />
								</a>
								<Tip id={tipId}>{label}</Tip>
							</Fragment>
						);
					}
					const label = SHARE_CHANNEL_LABELS[channel];
					return (
						<Fragment key={channel}>
							<a
								className={INLINE}
								href={shareHref(channel, sharing)}
								target="_blank"
								rel="noopener noreferrer"
								aria-label={`${label}, opens in a new tab`}
								data-ds-tip={tipId}
							>
								<BrandMark platform={channel} className="page-share-mark" />
							</a>
							<Tip id={tipId}>{label}</Tip>
						</Fragment>
					);
				})}
			</div>
			<CopyOutcome
				copied={copied}
				refused={outcome === 'refused'}
				refusals={refusals}
				url={sharing.url}
				subject={subject}
			/>
		</section>
	);
}

function NetworkRow({
	network,
	sharing,
	className
}: {
	readonly network: Exclude<ShareChannel, 'copy-link' | 'email'>;
	readonly sharing: PageSharing;
	readonly className: string;
}) {
	return (
		<a
			className={className}
			href={shareHref(network, sharing)}
			target="_blank"
			rel="noopener noreferrer"
			aria-label={`${SHARE_CHANNEL_LABELS[network]}, opens in a new tab`}
		>
			<BrandMark platform={network} className="page-share-mark" />
			{network === 'x' ? null : SHARE_CHANNEL_LABELS[network]}
		</a>
	);
}

function CopyLinkMark() {
	return (
		<span className="page-share-swap">
			<Glyph name="link" className="page-share-mark" />
			<Glyph name="tick" className="page-share-mark" />
		</span>
	);
}

function useCopyLink(url: string) {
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
			clearTimeout(settle.current);
			setOutcome('refused');
			setRefusals((count) => count + 1);
			return;
		}
		clearTimeout(settle.current);
		setOutcome('copied');
		settle.current = setTimeout(() => setOutcome('idle'), SETTLE_MS);
	};

	return { outcome, copied, refusals, copy };
}

function CopyOutcome({
	copied,
	refused,
	refusals,
	url,
	subject
}: {
	readonly copied: boolean;
	readonly refused: boolean;
	readonly refusals: number;
	readonly url: string;
	readonly subject: ShareSubject;
}) {
	return (
		<>
			<div role="status">
				{copied ? <span className="vh">{COPY_DONE}</span> : null}
				{refused ? (
					<div key={refusals} className="page-share-refused">
						<p className="page-share-refused-title">Couldn’t copy the link</p>
						<p className="page-share-refused-fix">Select the address and copy it.</p>
					</div>
				) : null}
			</div>
			{refused ? <Address url={url} label={`Link to ${shareTarget(subject)}`} /> : null}
		</>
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
	const { outcome, copied, refusals, copy } = useCopyLink(url);

	return (
		<div>
			<button ref={buttonRef} type="button" className={ROW} data-done={copied} onClick={copy}>
				<CopyLinkMark />
				{copied ? COPY_DONE : SHARE_CHANNEL_LABELS['copy-link']}
			</button>
			<CopyOutcome
				copied={copied}
				refused={outcome === 'refused'}
				refusals={refusals}
				url={url}
				subject={subject}
			/>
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
