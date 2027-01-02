import { describe, expect, it } from 'vitest';
import { mailDelivers } from './delivers';

// presence only: mail is configured when all four `MAIL_SMTP_VARS` are non-empty, regardless of
// the values themselves.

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

	it('is true whenever all four mail variables are present, without sniffing their values', () => {
		expect(mailDelivers(MAIL)).toBe(true);
		expect(mailDelivers({ ...MAIL, SMTP_HOST: '  mail.example.org \n' })).toBe(true);
		expect(
			mailDelivers({
				SMTP_HOST: 'smtp.example.org',
				SMTP_USERNAME: 'REPLACE_ME',
				SMTP_PASSWORD: 'REPLACE_ME',
				MAIL_FROM: 'donations@example.org'
			})
		).toBe(true);
	});
});
