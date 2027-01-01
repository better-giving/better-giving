import { describe, expect, it, vi } from 'vitest';
import type { Altcha } from './altcha';
import { verifyChallenge } from './challenge';

function altchaStub(): Altcha & { verify: ReturnType<typeof vi.fn> } {
	return {
		challenge: vi.fn(),
		verify: vi.fn(async () => ({ ok: true }) as const)
	};
}

describe('verifyChallenge', () => {
	it('verifies the ALTCHA payload through the deployment’s issuer', async () => {
		const altcha = altchaStub();

		expect(await verifyChallenge({ altchaPayload: 'altcha-payload' }, altcha)).toEqual({
			ok: true
		});
		expect(altcha.verify).toHaveBeenCalledWith('altcha-payload');
	});
});
