import { beforeEach, describe, expect, it, vi } from 'vitest';

const usersDb = vi.hoisted(() => ({ setUserPreference: vi.fn() }));
const profilesDb = vi.hoisted(() => ({ getPreferences: vi.fn() }));
const badges = vi.hoisted(() => ({
	badgeShown: (preferences: Record<string, unknown> | null) =>
		preferences?.showSupporterBadge !== false,
	forgetSupporterBadges: vi.fn()
}));
const patreonDb = vi.hoisted(() => ({
	BADGE_PREFERENCE: 'showSupporterBadge',
	deletePatreonLink: vi.fn(),
	getPatreonLink: vi.fn()
}));
const supporter = vi.hoisted(() => ({ checkSupporterStatus: vi.fn() }));
vi.mock('$lib/db/users', () => usersDb);
vi.mock('$lib/db/publicProfiles', () => profilesDb);
vi.mock('$lib/db/patreonLinks', () => patreonDb);
vi.mock('$lib/server/supporterBadges', () => badges);
vi.mock('$lib/server/supporter', () => supporter);
vi.mock('$lib/server/patreon', () => ({ getPatreonConfig: () => null }));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { actions, load } from '../+page.server';

type BadgeEvent = Parameters<typeof actions.badge>[0];
type ActionEvent = Parameters<typeof actions.recheck>[0];
type LoadEvent = Parameters<typeof load>[0];

const LINK = { userId: 'u1', isSupporter: false };

function act(name: 'recheck' | 'disconnect', userId: string | null = 'u1') {
	const locals = { getSession: async () => (userId ? { user: { id: userId } } : null) };
	return actions[name]({ locals } as unknown as ActionEvent);
}

function loadPage(search = '', userId: string | null = null) {
	const session = userId ? { user: { id: userId } } : null;
	return load({
		parent: async () => ({ session }),
		url: new URL(`http://localhost/support${search}`)
	} as unknown as LoadEvent);
}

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

describe('support page load', () => {
	it('gives signed-out visitors the defaults and never reads the database', async () => {
		expect(await loadPage('?patreon=linked')).toEqual({
			configured: false,
			outcome: 'linked',
			connected: false,
			isSupporter: false,
			showBadge: true
		});
		expect(patreonDb.getPatreonLink).not.toHaveBeenCalled();
	});

	it('drops an unknown ?patreon value', async () => {
		expect(await loadPage('?patreon=<script>')).toMatchObject({ outcome: null });
	});

	it("reads a signed-in visitor's link and badge setting", async () => {
		patreonDb.getPatreonLink.mockResolvedValue({ ...LINK, isSupporter: true });
		profilesDb.getPreferences.mockResolvedValue({ showSupporterBadge: false });
		expect(await loadPage('', 'u1')).toEqual({
			configured: false,
			outcome: null,
			connected: true,
			isSupporter: true,
			showBadge: false
		});
	});

	it('falls back to the signed-out view when the database fails', async () => {
		patreonDb.getPatreonLink.mockRejectedValue(new Error('db down'));
		profilesDb.getPreferences.mockResolvedValue(null);
		expect(await loadPage('?patreon=failed', 'u1')).toEqual({
			configured: false,
			outcome: 'failed',
			connected: false,
			isSupporter: false,
			showBadge: true
		});
	});
});

describe('support page recheck', () => {
	it('needs a signed-in visitor with a Patreon link', async () => {
		expect(await act('recheck', null)).toMatchObject({ status: 401 });
		patreonDb.getPatreonLink.mockResolvedValue(null);
		expect(await act('recheck')).toMatchObject({ status: 400 });
		expect(supporter.checkSupporterStatus).not.toHaveBeenCalled();
	});

	it('reports a pledge it finds', async () => {
		patreonDb.getPatreonLink.mockResolvedValue(LINK);
		supporter.checkSupporterStatus.mockResolvedValue({ isSupporter: true, kind: 'ok' });
		expect(await act('recheck')).toEqual({ rechecked: true, isSupporter: true });
		expect(supporter.checkSupporterStatus).toHaveBeenCalledWith(LINK);
		expect(badges.forgetSupporterBadges).toHaveBeenCalledTimes(1);
	});

	it('says so when no pledge shows up, so the click is not silent', async () => {
		patreonDb.getPatreonLink.mockResolvedValue(LINK);
		supporter.checkSupporterStatus.mockResolvedValue({ isSupporter: false, kind: 'ok' });
		const result = (await act('recheck')) as { isSupporter: boolean; message?: string };
		expect(result.isSupporter).toBe(false);
		expect(result.message).toMatch(/no active pledge/);
	});

	it('tells the visitor to reconnect when Patreon revoked access', async () => {
		patreonDb.getPatreonLink.mockResolvedValue(LINK);
		supporter.checkSupporterStatus.mockResolvedValue({ isSupporter: false, kind: 'unauthorized' });
		const result = (await act('recheck')) as {
			rechecked: boolean;
			reconnect?: boolean;
			message?: string;
		};
		expect(result.rechecked).toBe(true);
		expect(result.reconnect).toBe(true);
		expect(result.message).toMatch(/Disconnect Patreon and connect it again/);
	});

	it('answers 503 when Patreon does not answer, and changes nothing', async () => {
		patreonDb.getPatreonLink.mockResolvedValue({ ...LINK, isSupporter: true });
		supporter.checkSupporterStatus.mockResolvedValue({ isSupporter: true, kind: 'unavailable' });
		expect(await act('recheck')).toMatchObject({
			status: 503,
			data: { message: 'Could not reach Patreon. Try again shortly.' }
		});
		expect(badges.forgetSupporterBadges).not.toHaveBeenCalled();
	});

	it('answers 500 when the check throws', async () => {
		patreonDb.getPatreonLink.mockResolvedValue(LINK);
		supporter.checkSupporterStatus.mockRejectedValue(new Error('timeout'));
		expect(await act('recheck')).toMatchObject({ status: 500 });
	});
});

describe('support page disconnect', () => {
	it('needs a signed-in visitor', async () => {
		expect(await act('disconnect', null)).toMatchObject({ status: 401 });
		expect(patreonDb.deletePatreonLink).not.toHaveBeenCalled();
	});

	it('deletes the link and forgets cached badges', async () => {
		patreonDb.deletePatreonLink.mockResolvedValue(undefined);
		expect(await act('disconnect')).toEqual({ disconnected: true });
		expect(patreonDb.deletePatreonLink).toHaveBeenCalledWith('u1');
		expect(badges.forgetSupporterBadges).toHaveBeenCalledTimes(1);
	});

	it('answers 500 when the delete fails', async () => {
		patreonDb.deletePatreonLink.mockRejectedValue(new Error('db down'));
		expect(await act('disconnect')).toMatchObject({ status: 500 });
		expect(badges.forgetSupporterBadges).not.toHaveBeenCalled();
	});
});
