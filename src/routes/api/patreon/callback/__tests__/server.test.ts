import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isRedirect } from '@sveltejs/kit';

const patreon = vi.hoisted(() => ({
	exchangePatreonCode: vi.fn(),
	fetchPatreonIdentity: vi.fn(),
	getPatreonConfig: vi.fn()
}));
const links = vi.hoisted(() => ({ savePatreonLink: vi.fn() }));
vi.mock('$lib/server/patreon', () => patreon);
vi.mock('$lib/db/patreonLinks', () => links);
vi.mock('$lib/db/analytics', () => ({ recordUsageEvents: vi.fn(async () => undefined) }));
vi.mock('$lib/server/supporterBadges', () => ({ forgetSupporterBadges: vi.fn() }));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { GET } from '../+server';

type Event = Parameters<typeof GET>[0];

const config = { clientId: 'id', clientSecret: 'secret', campaignId: '1' };

/** Run the callback and return where it redirected to. */
async function callback(query: string, cookieState: string | undefined): Promise<string> {
	const cookies = { get: vi.fn(() => cookieState), delete: vi.fn() };
	const event = {
		url: new URL(`https://example.test/api/patreon/callback${query}`),
		locals: { getSession: async () => ({ user: { id: 'user-1' } }) },
		cookies
	} as unknown as Event;
	try {
		await GET(event);
	} catch (thrown) {
		if (isRedirect(thrown)) {
			// The one-time state cookie is always cleared, whatever the outcome.
			expect(cookies.delete).toHaveBeenCalledWith('patreon_oauth_state', { path: '/api/patreon' });
			return thrown.location;
		}
		throw thrown;
	}
	throw new Error('expected a redirect');
}

beforeEach(() => {
	vi.clearAllMocks();
	patreon.getPatreonConfig.mockReturnValue(config);
	patreon.exchangePatreonCode.mockResolvedValue({
		accessToken: 'access',
		refreshToken: 'refresh',
		expiresAt: new Date('2027-01-01T00:00:00Z')
	});
	patreon.fetchPatreonIdentity.mockResolvedValue({
		kind: 'ok',
		identity: { patreonUserId: 'p-1', isSupporter: true }
	});
	links.savePatreonLink.mockResolvedValue(undefined);
});

describe('GET /api/patreon/callback', () => {
	it('links the account when the state matches the cookie', async () => {
		expect(await callback('?code=abc&state=s1', 's1')).toBe('/support?patreon=supporter');
		expect(links.savePatreonLink).toHaveBeenCalledWith(
			'user-1',
			expect.objectContaining({ accessToken: 'access' })
		);
	});

	it('refuses a state that does not match the cookie, before asking Patreon', async () => {
		expect(await callback('?code=abc&state=forged', 's1')).toBe('/support?patreon=failed');
		expect(patreon.exchangePatreonCode).not.toHaveBeenCalled();
		expect(links.savePatreonLink).not.toHaveBeenCalled();
	});

	it('refuses a callback with no state cookie or no state', async () => {
		expect(await callback('?code=abc&state=s1', undefined)).toBe('/support?patreon=failed');
		expect(await callback('?code=abc', 's1')).toBe('/support?patreon=failed');
		expect(patreon.exchangePatreonCode).not.toHaveBeenCalled();
	});
});
