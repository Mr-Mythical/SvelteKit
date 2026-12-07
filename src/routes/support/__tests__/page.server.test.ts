import { beforeEach, describe, expect, it, vi } from 'vitest';

const usersDb = vi.hoisted(() => ({ getUserProfile: vi.fn(), setUserPreference: vi.fn() }));
const badges = vi.hoisted(() => ({
	badgeShown: (preferences: Record<string, unknown> | null) =>
		preferences?.showSupporterBadge !== false,
	forgetSupporterBadges: vi.fn()
}));
vi.mock('$lib/db/users', () => usersDb);
vi.mock('$lib/db/patreonLinks', () => ({
	BADGE_PREFERENCE: 'showSupporterBadge',
	deletePatreonLink: vi.fn(),
	getPatreonLink: vi.fn()
}));
vi.mock('$lib/server/supporterBadges', () => badges);
vi.mock('$lib/server/supporter', () => ({ refreshSupporterStatus: vi.fn() }));
vi.mock('$lib/server/patreon', () => ({ getPatreonConfig: () => null }));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { actions } from '../+page.server';

type BadgeEvent = Parameters<typeof actions.badge>[0];

function badge(show: string, userId: string | null = 'u1') {
	const body = new FormData();
	body.set('show', show);
	const request = new Request('http://localhost/support?/badge', { method: 'POST', body });
	const locals = { getSession: async () => (userId ? { user: { id: userId } } : null) };
	return actions.badge({ request, locals } as unknown as BadgeEvent);
}

beforeEach(() => {
	vi.clearAllMocks();
	usersDb.setUserPreference.mockResolvedValue(undefined);
});

describe('support page badge setting', () => {
	it('hides the badge with an explicit false and shows it by removing the setting', async () => {
		expect(await badge('false')).toEqual({ showBadge: false });
		expect(usersDb.setUserPreference).toHaveBeenLastCalledWith('u1', 'showSupporterBadge', false);
		expect(await badge('true')).toEqual({ showBadge: true });
		expect(usersDb.setUserPreference).toHaveBeenLastCalledWith('u1', 'showSupporterBadge', null);
		expect(badges.forgetSupporterBadges).toHaveBeenCalledTimes(2);
	});

	it('needs a signed-in visitor', async () => {
		const result = await badge('false', null);
		expect(result).toMatchObject({ status: 401 });
		expect(usersDb.setUserPreference).not.toHaveBeenCalled();
	});
});
