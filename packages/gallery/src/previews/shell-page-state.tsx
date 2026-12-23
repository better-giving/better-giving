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
			<PageState
				variant="empty"
				title="No gifts yet"
				body="Gifts show up here as soon as a donor gives, or when you add one by hand."
			/>
			<PageState
				variant="not-found"
				title="Page not found"
				body="We couldn’t find what you’re looking for."
				action={
					<Button as="a" href="/admin" variant="primary">
						Go back
					</Button>
				}
			/>
			<PageState
				variant="error"
				title="Something went wrong"
				body="Something went wrong on our end. Please try again."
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
