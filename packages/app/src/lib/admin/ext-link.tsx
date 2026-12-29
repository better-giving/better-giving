/**
 * a link in a sentence to a page on another site, in a new tab, as ext-link-css draws it
 * (packages/operator/src/registry/styles/ext-link-css.usage.md): the last word and the cue share one
 * span, so a link that wraps keeps its cue beside a word.
 */
export function ExtLink({ href, children }: { readonly href: string; readonly children: string }) {
	const last = children.lastIndexOf(' ') + 1;
	return (
		<a className="ds-ext-link" href={href} target="_blank" rel="noopener noreferrer">
			{children.slice(0, last)}
			<span className="ds-ext-link-tail">
				{children.slice(last)}
				<svg
					className="ds-ext-link-cue"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
					strokeLinecap="round"
					strokeLinejoin="round"
					aria-hidden="true"
				>
					<path d="M15 3h6v6m-11 5L21 3m-3 10v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
				</svg>
				<span className="ds-sr-only">, opens in a new tab</span>
			</span>
		</a>
	);
}
