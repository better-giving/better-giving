// what a caller reaches through `@better-giving/emails`. rendering is `/render`'s, so a module
// that only builds a message never pulls react-dom's server renderer in behind it.

export { type CurrencyUnit, formatDate, formatDateTime, formatMoney } from './format';
export type { EmailTemplate } from './template';
export {
	type AddressParts,
	addressLine,
	type PostalAddress,
	postalAddressLine
} from './templates/address';
export { giftAmountRows } from './templates/gift-amount';
export * as adminAlert from './templates/admin-alert';
export * as cryptoPending from './templates/crypto-pending';
export * as destinationPaused from './templates/destination-paused';
export * as grantReceived from './templates/grant-received';
export * as grantRequested from './templates/grant-requested';
export * as invitation from './templates/invitation';
export * as matchPack from './templates/match-pack';
export * as matchReminder from './templates/match-reminder';
export * as passwordReset from './templates/password-reset';
export * as pledgeTold from './templates/pledge-told';
export * as receipt from './templates/receipt';
export * as refundNotice from './templates/refund-notice';
export * as supporterCampaignEnded from './templates/supporter-campaign-ended';
export * as supporterReview from './templates/supporter-review';
export * as supporterSignIn from './templates/supporter-sign-in';
export * as testSend from './templates/test-send';
export * as tribute from './templates/tribute';
export * as uncollected from './templates/uncollected';
