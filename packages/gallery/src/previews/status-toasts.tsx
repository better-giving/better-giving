import { Button } from '@better-giving/operator/components/controls/Button';
import { ToastProvider, useToast } from '@better-giving/operator/components/status/Toasts';

/*
 * the short message in the corner after an action, which is put up by a press and leaves by itself:
 * a success after two seconds, an error or a note after five, and none of them while the pointer or
 * focus is on one. so there is no state to draw at rest, and each press here puts one up.
 *
 * the long one is drawn because the region is 356px wide and the words wrap in it, with the mark
 * and the close kept on the first line.
 */
export default function StatusToastsPreview() {
	return (
		<ToastProvider>
			<Presses />
		</ToastProvider>
	);
}

function Presses() {
	const show = useToast();
	return (
		<div className="adm-actions">
			<Button type="button" onClick={() => show('Campaign saved')}>
				Success
			</Button>
			<Button type="button" onClick={() => show('Copying failed', 'error')}>
				Error
			</Button>
			<Button type="button" onClick={() => show('A new version is ready', 'info')}>
				Info
			</Button>
			<Button
				type="button"
				onClick={() =>
					show('Invited volunteer.coordinator@riverside-shelter.org to join as an admin')
				}
			>
				Long
			</Button>
		</div>
	);
}
