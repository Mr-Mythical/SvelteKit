import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	rows: [] as unknown[],
	updates: [] as Record<string, unknown>[],
	selects: 0
}));

vi.mock('$lib/server/privateEnv', () => ({
	env: { AUTH_BATTLENET_ID: 'id', AUTH_BATTLENET_SECRET: 'secret' }
}));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));
vi.mock('$lib/db/userDb', () => ({
	getUserDb: () => ({
		select: () => ({
			from: () => ({
				where: () => ({
					limit: async () => {
						db.selects += 1;
						return db.rows;
					}
				})
			})
		}),
		update: () => ({
			set: (values: Record<string, unknown>) => ({
				where: async () => {
					db.updates.push(values);
				}
			})
		})
	})
}));

import { getValidBattleNetUserToken } from '../bnetAccount';

const now = () => Math.floor(Date.now() / 1000);
const fetchMock = vi.fn();

function account(overrides: Record<string, unknown> = {}) {
	return {
		userId: 'user-1',
		accessToken: 'old-token',
		refreshToken: 'refresh-1',
		expiresAt: now() - 10,
		scope: 'openid wow.profile',
		...overrides
	};
}

beforeEach(() => {
	db.rows = [];
	db.updates = [];
	db.selects = 0;
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('getValidBattleNetUserToken', () => {
	it('reports no account when none is linked', async () => {
		expect(await getValidBattleNetUserToken('user-1')).toEqual({ status: 'none' });
	});

	it('returns a token that is still valid', async () => {
		db.rows = [account({ expiresAt: now() + 3600 })];
		expect(await getValidBattleNetUserToken('user-1')).toEqual({
			status: 'valid',
			token: 'old-token',
			scope: 'openid wow.profile'
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('reports an expired sign-in when there is nothing to refresh with', async () => {
		db.rows = [account({ refreshToken: null })];
		expect(await getValidBattleNetUserToken('user-1')).toEqual({
			status: 'expired',
			scope: 'openid wow.profile'
		});
	});

	it('keeps the stored scope when the refresh response leaves it out', async () => {
		db.rows = [account()];
		fetchMock.mockResolvedValue(
			new Response(JSON.stringify({ access_token: 'new-token', expires_in: 86400 }))
		);

		expect(await getValidBattleNetUserToken('user-1')).toEqual({
			status: 'valid',
			token: 'new-token',
			scope: 'openid wow.profile'
		});
		expect(db.updates).toHaveLength(1);
		expect(db.updates[0]).not.toHaveProperty('scope');
		// No second read of the accounts row just for the scope.
		expect(db.selects).toBe(1);
	});

	it('stores a scope the refresh response does carry', async () => {
		db.rows = [account()];
		fetchMock.mockResolvedValue(
			new Response(
				JSON.stringify({ access_token: 'new-token', expires_in: 86400, scope: 'wow.profile' })
			)
		);

		expect(await getValidBattleNetUserToken('user-1')).toMatchObject({ scope: 'wow.profile' });
		expect(db.updates[0]).toMatchObject({ scope: 'wow.profile' });
	});

	it('treats a refresh answer that is not JSON as a failed refresh instead of throwing', async () => {
		db.rows = [account()];
		fetchMock.mockResolvedValue(new Response('<html>bad gateway</html>', { status: 200 }));

		expect(await getValidBattleNetUserToken('user-1')).toEqual({
			status: 'expired',
			scope: 'openid wow.profile'
		});
		expect(db.updates).toHaveLength(0);
	});

	it('treats a rejected refresh as an expired sign-in', async () => {
		db.rows = [account()];
		fetchMock.mockResolvedValue(new Response('{}', { status: 400 }));
		expect(await getValidBattleNetUserToken('user-1')).toMatchObject({ status: 'expired' });
	});
});
