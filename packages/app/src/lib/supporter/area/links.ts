import registryAvatar from '@better-giving/operator/registry/styles/avatar-css.css?url';
import registryBadge from '@better-giving/operator/registry/styles/badge-css.css?url';
import registryIconButton from '@better-giving/operator/registry/styles/bare-icon-button-css.css?url';
import registryChoiceAmount from '@better-giving/operator/registry/styles/choice-amount-css.css?url';
import registryDialog from '@better-giving/operator/registry/styles/dialog-css.css?url';
import registryDropzone from '@better-giving/operator/registry/styles/file-dropzone-css.css?url';
import registryImageCropper from '@better-giving/operator/registry/styles/image-cropper-css.css?url';
import registryNoticeCard from '@better-giving/operator/registry/styles/notice-card-css.css?url';
import registrySpamCheck from '@better-giving/operator/registry/styles/spam-check-css.css?url';
import registryStateCard from '@better-giving/operator/registry/styles/state-card-css.css?url';
import registryTextButton from '@better-giving/operator/registry/styles/text-button-css.css?url';
import registryTooltip from '@better-giving/operator/registry/styles/tooltip-css.css?url';
import { donorPageLinks, FIELD_SHEETS, SITE_CHROME_SHEETS } from '$lib/donate/plain-page';
import area from './area.css?url';
import story from './story.css?url';

// the stylesheets a supporter screen's route links: the donor page's own chain (`donorPageLinks` in
// $lib/donate/plain-page.tsx, with the registry's field passed as its controls (`FIELD_SHEETS`)),
// then the registry's sheets for the parts that chain has no sheet for, then ./area.css.
// the photo's dropzone and the spam check's slot also wear the chain's button and field classes, and
// the crop is the registry's image-cropper-css in its dialog-css.
// the registry sheets read only the roles the form's token file already declares on this root, and
// every one of them is unlayered, as the donor chain is; nothing here is layered, so their order
// is source order and ./area.css, last, places what they draw.
export function supporterAreaLinks() {
	return [
		// a screen's heading, `.sa-h1` or `.sa-h1-sm`
		...donorPageLinks(SITE_CHROME_SHEETS, FIELD_SHEETS, 700),
		...[
			registryAvatar,
			registryBadge,
			registryIconButton,
			registryTooltip,
			registryChoiceAmount,
			registryNoticeCard,
			registryStateCard,
			registryTextButton,
			registryDropzone,
			registrySpamCheck,
			registryDialog,
			registryImageCropper,
			story,
			area
		].map((href) => ({ rel: 'stylesheet' as const, href }))
	];
}
