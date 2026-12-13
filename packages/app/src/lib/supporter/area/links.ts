import registryBadge from '@better-giving/operator/registry/styles/badge-css.css?url';
import registryDialog from '@better-giving/operator/registry/styles/dialog-css.css?url';
import registryDropzone from '@better-giving/operator/registry/styles/file-dropzone-css.css?url';
import registryNoticeCard from '@better-giving/operator/registry/styles/notice-card-css.css?url';
import registryProgress from '@better-giving/operator/registry/styles/progress-css.css?url';
import registrySpamCheck from '@better-giving/operator/registry/styles/spam-check-css.css?url';
import registryStateCard from '@better-giving/operator/registry/styles/state-card-css.css?url';
import registryTable from '@better-giving/operator/registry/styles/table-css.css?url';
import registryTextButton from '@better-giving/operator/registry/styles/text-button-css.css?url';
import { donorPageLinks, FIELD_SHEETS, SITE_CHROME_SHEETS } from '$lib/donate/plain-page';
import area from './area.css?url';

// the stylesheets a supporter screen's route links: the donor page's own chain (`donorPageLinks`
// in $lib/donate/plain-page.tsx — the form's tokens and its button, the registry's field among its
// controls (`FIELD_SHEETS`), the faces, the registry's site nav, the page's chrome), then the registry's sheets for the parts a donor page draws none of, then ./area.css.
// the photo's dropzone and the spam check's slot also wear the chain's button and field classes, and
// the end and crop cards are the registry's dialog-css, which otherwise only /admin's src/app.css brings.
// the registry sheets read only the roles the form's token file already declares on this root, and
// every one of them is unlayered, as the donor chain is; nothing here is layered, so their order
// is source order and ./area.css, last, places what they draw.
export function supporterAreaLinks() {
	return [
		...donorPageLinks(SITE_CHROME_SHEETS, FIELD_SHEETS),
		...[
			registryBadge,
			registryProgress,
			registryNoticeCard,
			registryStateCard,
			registryTable,
			registryTextButton,
			registryDropzone,
			registrySpamCheck,
			registryDialog,
			area
		].map((href) => ({ rel: 'stylesheet' as const, href }))
	];
}
