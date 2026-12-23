import { Button } from '@better-giving/operator/components/controls/Button';
import { CodeSlab } from '@better-giving/operator/components/data/CodeSlab';

// the body of the program editor's Public page card: the program's public address and the way to
// open it. the screen draws the card and its heading around this.
//
// an archived program's page tells donors it is not taking gifts, so the card says so in place of
// an address to copy: that would hand out a link to a closed door.

export type PublicPageCardProps = {
	/** the page's absolute public address: what is shown, copied and opened. */
	readonly url: string;
	readonly archived: boolean;
	/** the id of the card's own heading, which names the address. */
	readonly labelledBy: string;
};

export function PublicPageCard({ url, archived, labelledBy }: PublicPageCardProps) {
	return (
		<>
			{archived ? (
				<p className="adm-prose">
					This program is archived, so its page tells donors it isn’t taking gifts and offers the
					donate page.
				</p>
			) : (
				<CodeSlab
					oneline
					content={url}
					copyable
					labelledBy={labelledBy}
					copyLabel="Copy link"
					copiedLabel="Link copied"
				/>
			)}
			<div className="adm-actions">
				<Button as="a" href={url} target="_blank" rel="noopener" markAfter="external-link">
					Open page
				</Button>
			</div>
		</>
	);
}
