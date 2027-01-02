import { describe, expect, it } from 'vitest';
import { mailDelivers } from './delivers';

// presence only: mail is configured when all four `MAIL_SMTP_VARS` are non-empty.

const MAIL = {
	SMTP_HOST: 'mail.example.org',
	SMTP_USERNAME: 'apikey',
	SMTP_PASSWORD: 'pw',
	MAIL_FROM: 'giving@riverbanktrust.org'
};

describe('mailDelivers', () => {
	it('is false when any mail variable is missing or blank', () => {
		expect(mailDelivers({})).toBe(false);
		expect(mailDelivers({ ...MAIL, SMTP_HOST: undefined })).toBe(false);
		expect(mailDelivers({ ...MAIL, SMTP_USERNAME: '' })).toBe(false);
		expect(mailDelivers({ ...MAIL, SMTP_PASSWORD: '   ' })).toBe(false);
		expect(mailDelivers({ ...MAIL, MAIL_FROM: '\n' })).toBe(false);
	});

	it('is true when all four mail variables are set', () => {
		expect(mailDelivers(MAIL)).toBe(true);
		expect(mailDelivers({ ...MAIL, SMTP_HOST: '  mail.example.org \n' })).toBe(true);
	});
});
