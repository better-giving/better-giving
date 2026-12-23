import { describe, expect, it } from 'vitest';
import { FILL_IN_ORG_DETAILS, TEST_THE_SMTP_SETTINGS } from './alert';

// an alert goes to joined members, and Settings and Organization answer a member's session with
// not-found (../../../routes/_app.admin.settings.tsx). so an action that starts on either says who
// to ask, as the go-live block words it for a member ($lib/admin/forms/readiness.tsx).

describe.each([
	['missing organization details', FILL_IN_ORG_DETAILS, 'On the Organization page', 'open it'],
	['a mail test', TEST_THE_SMTP_SETTINGS, 'In Settings, go to Mail', 'open Settings']
])('the alert action for %s', (_, action, place, open) => {
	it('names the page, and sends a reader who can’t open it to whoever set up this site', () => {
		expect(action).toContain(place);
		expect(action).toContain(`If you can’t ${open}, ask whoever set up this site`);
	});
});
