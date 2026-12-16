import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getSupporterStatus: vi.fn(),
	getScoreTiersWithin: vi.fn()
}));

vi.mock('$lib/server/supporter', () => ({ getSupporterStatus: mocks.getSupporterStatus }));
vi.mock('$lib/server/raiderioSeason', () => ({
	getScoreTiersWithin: mocks.getScoreTiersWithin
}));

import { load } from '../+layout.server';

type LoadEvent = Parameters<typeof load>[0];

function event(session: unknown, waitUntil = vi.fn()): LoadEvent {
	return {
		locals: { auth: async () => session },
		platform: { ctx: { waitUntil }, context: { waitUntil } }
	} as unknown as LoadEvent;
}

beforeEach(() => {
	mocks.getSupporterStatus.mockReset().mockResolvedValue(false);
	mocks.getScoreTiersWithin.mockReset().mockResolvedValue(null);
});

describe('root layout load', () => {
	it('sends the browser no session token, user id column or e-mail address', async () => {
		// As Auth.js would build it if the session callback passed it through.
		const raw = {
			sessionToken: 'secret-session-token',
			userId: 'user-1',
			expires: '2027-01-15T00:00:00.000Z',
			user: {
				id: 'user-1',
				name: 'Testplayer#1234',
				email: 'testplayer@example.com',
				emailVerified: null,
				image: null
			}
		};
		const data = (await load(event(raw))) as Record<string, unknown>;

		expect(data.session).toEqual({
			expires: '2027-01-15T00:00:00.000Z',
			user: { id: 'user-1', name: 'Testplayer#1234', image: null }
		});
		expect(JSON.stringify(data)).not.toMatch(/secret-session-token|userId|email/);
	});

	it('returns a null session for a visitor who is not signed in', async () => {
		const data = (await load(event(null))) as Record<string, unknown>;
		expect(data.session).toBeNull();
		expect(data.supporter).toBe(false);
		expect(mocks.getSupporterStatus).not.toHaveBeenCalled();
	});

	it('looks up supporter status with waitUntil from platform.ctx', async () => {
		const waitUntil = vi.fn();
		mocks.getSupporterStatus.mockImplementation(async (_id, keepAlive) => {
			keepAlive(Promise.resolve());
			return true;
		});
		const data = (await load(
			event({ expires: '2027-01-15T00:00:00.000Z', user: { id: 'user-1' } }, waitUntil)
		)) as Record<string, unknown>;
		expect(data.supporter).toBe(true);
		expect(mocks.getSupporterStatus).toHaveBeenCalledWith('user-1', expect.any(Function));
		expect(waitUntil).toHaveBeenCalledTimes(1);
	});
});
