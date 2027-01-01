import { Button } from '@better-giving/operator/components/controls/Button';
import { PageState } from '@better-giving/operator/components/shell/PageState';

/*
 * the four page states on page-state-css, each standing alone here where the shell would centre it
 * in its `<main>`: Donations with none yet (no action, since the header above it already has Add
 * donation), the 404 with its one way back, the 500 with its retry, and loading.
 */
export default function ShellPageStatePreview() {
	return (
		<div className="adm-stack">
			<PageState variant="empty" title="No gifts yet" />
			<PageState
				variant="not-found"
				title="Page not found"
				body="Check the address for a typo."
				action={
					<Button as="a" href="/admin" variant="primary">
						Go to dashboard
					</Button>
				}
			/>
			<PageState
				variant="error"
				title="This page couldn’t load"
				body="Check the app’s log for details."
				action={
					<Button type="button" variant="primary">
						Try again
					</Button>
				}
			/>
			<PageState variant="loading" label="Loading gifts…" />
		</div>
	);
}
