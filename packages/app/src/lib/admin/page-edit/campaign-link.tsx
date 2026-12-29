import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { CodeSlab } from '@better-giving/operator/components/data/CodeSlab';
import type { ReactNode, RefObject } from 'react';
import { QrDesign, useQrDesign } from '$lib/admin/assets/qr-code';

/** a campaign's public address, and what its QR code is saved as and drawn with. */
export type CampaignAddress = {
	readonly address: string;
	readonly fileId: string;
	/** the organization's logo, or null for the building mark. */
	readonly logo: string | null;
};

/**
 * a campaign's address to copy and to open, and its QR code to download. on a narrow screen
 * (`publish` present) it also holds the Published switch at the top, and shows Preview page while
 * the campaign has no public link so toggling Published updates the same dialog in place.
 */
export function CampaignLinkDialog({
	link,
	preview,
	published = link !== null,
	busy = false,
	publish,
	onClose,
	fallbackFocus
}: {
	/** null while donors can't open the campaign. */
	readonly link: CampaignAddress | null;
	readonly preview: string;
	readonly published?: boolean | undefined;
	readonly busy?: boolean | undefined;
	readonly publish?: ReactNode | undefined;
	readonly onClose: () => void;
	/** where focus lands when the press that opened the dialog is gone. */
	readonly fallbackFocus: RefObject<HTMLElement | null>;
}) {
	const design = useQrDesign(link);
	const title = publish === undefined ? 'Campaign link' : 'Publish and link';

	return (
		<Modal
			title={title}
			size="sm"
			busy={busy}
			onDismiss={onClose}
			fallbackFocus={fallbackFocus}
			{...(design !== null
				? {
						actions: 'primary-last' as const,
						cancel: 'Close',
						cancelProps: { type: 'button' as const, disabled: busy, onClick: onClose },
						commit: 'Download QR code',
						commitProps: {
							type: 'button' as const,
							mark: 'arrow-down-to-line' as const,
							onClick: design.download
						}
					}
				: {
						exit: 'Close',
						exitProps: {
							type: 'button' as const,
							variant: 'default' as const,
							full: true,
							disabled: busy,
							onClick: onClose
						}
					})}
		>
			{publish}
			{link !== null && design !== null ? (
				<>
					<div className="adm-linkaddress">
						<CodeSlab
							oneline
							content={link.address}
							copyable
							copyLabel="Copy link"
							copiedLabel="Link copied"
						/>
						<Button
							as="a"
							href={link.address}
							target="_blank"
							rel="noopener"
							markAfter="external-link"
							aria-label="View page, opens in a new tab"
						>
							View page
						</Button>
					</div>
					<fieldset className="adm-linkcode" aria-label="QR code">
						<QrDesign design={design} />
					</fieldset>
				</>
			) : (
				<div className="adm-linkaddress">
					{published ? null : <p className="adm-hint">Publish to get a link and QR code.</p>}
					<Button
						as="a"
						href={preview}
						target="_blank"
						rel="noopener"
						markAfter="external-link"
						aria-label="Preview page, opens in a new tab"
					>
						Preview page
					</Button>
				</div>
			)}
		</Modal>
	);
}
