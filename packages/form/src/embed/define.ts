// the element for a page of the deployment's own that defines it itself rather than through
// ./loader.ts, published as `@better-giving/form/element`: the registration, and the runtime it closes
// over. `createFormRuntime`'s third argument is the config read, for a page that already holds the
// configuration — a draft's preview, which `GET /api/v1/forms/:id/config` refuses until it is
// published. every other port is the one the embed runs on.

export { DONATE_FORM_TAG, defineDonateForm, type FormRuntime } from '../element';
export { createFormRuntime } from './runtime';
