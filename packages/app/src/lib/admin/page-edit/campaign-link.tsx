import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { CodeSlab } from '@better-giving/operator/components/data/CodeSlab';
import type { RefObject } from 'react';
import { QrDesign, useQrDesign } from '$lib/admin/assets/qr-code';

/** a campaign's public address, and what its QR code is saved as and drawn with. */
export type CampaignAddress = {
	readonly address: string;
	readonly fileId: string;
	/** the organization's logo, or null for the building mark. */
	readonly logo: string | null;
};

/** "Campaign link": a public campaign's address to copy and to open, and its QR code to download. */
export function CampaignLinkDialog({
	link,
	onClose,
	fallbackFocus
}: {
	readonly link: CampaignAddress;
	readonly onClose: () => void;
	/** where focus lands when the press that opened the dialog is gone. */
	readonly fallbackFocus: RefObject<HTMLElement | null>;
}) {
	const design = useQrDesign(link);

	return (
		<Modal
			title="Campaign link"
			size="sm"
			actions="primary-last"
			onDismiss={onClose}
			fallbackFocus={fallbackFocus}
			cancel="Close"
			cancelProps={{ type: 'button', onClick: onClose }}
			commit="Download QR code"
			commitProps={{ type: 'button', mark: 'arrow-down-to-line', onClick: design.download }}
		>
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
		</Modal>
	);
}
