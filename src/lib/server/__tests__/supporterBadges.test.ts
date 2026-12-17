import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const links = vi.hoisted(() => ({
	BADGE_PREFERENCE: 'showSupporterBadge',
	listSupporterCharacters: vi.fn(),
	getPatreonLink: vi.fn()
}));
const supporter = vi.hoisted(() => ({
	recheckInBackground: vi.fn(),
	recheckHeldBack: vi.fn((_userId: string) => false)
}));
vi.mock('$lib/db/patreonLinks', () => links);
vi.mock('../supporter', () => supporter);
vi.mock('../logger', () => ({ logServerError: vi.fn(), logServerWarn: vi.fn() }));

import {
	BADGE_MAX_AGE_MS,
	badgeShown,
	forgetSupporterBadges,
	hasSupporterBadge,
	supporterBadges
} from '../supporterBadges';

const NOW = new Date('2026-12-07T12:00:00Z');
const HOUR = 60 * 60 * 1000;

function row(userId: string, name: string, checkedHoursAgo = 1) {
	return {
		userId,
		region: 'eu',
		realm: 'tarren-mill',
		name,
		checkedAt: new Date(NOW.getTime() - checkedHoursAgo * HOUR)
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
	forgetSupporterBadges();
	links.listSupporterCharacters.mockResolvedValue([row('u1', 'thrall'), row('u1', 'jaina')]);
});

afterEach(() => {
	vi.useRealTimers();
});

describe('supporterBadges', () => {
	it("returns the asked-for characters on supporters' rosters", async () => {
		const keys = ['eu:tarren-mill:thrall', 'eu:tarren-mill:velen', 'eu:tarren-mill:jaina'];
		expect(await supporterBadges(keys)).toEqual(['eu:tarren-mill:thrall', 'eu:tarren-mill:jaina']);
		expect(links.listSupporterCharacters).toHaveBeenCalledWith(
			new Date(NOW.getTime() - BADGE_MAX_AGE_MS)
		);
		expect(await hasSupporterBadge('eu:tarren-mill:velen')).toBe(false);
	});

	it('reads the list once per ten minutes, and again after a change', async () => {
		await supporterBadges(['eu:tarren-mill:thrall']);
		await hasSupporterBadge('eu:tarren-mill:thrall');
		expect(links.listSupporterCharacters).toHaveBeenCalledTimes(1);
		forgetSupporterBadges();
		await hasSupporterBadge('eu:tarren-mill:thrall');
		expect(links.listSupporterCharacters).toHaveBeenCalledTimes(2);
	});

	it('skips the lookup for no characters', async () => {
		expect(await supporterBadges([])).toEqual([]);
		expect(links.listSupporterCharacters).not.toHaveBeenCalled();
	});

	it('re-checks a few pledges Patreon has not confirmed for a day, in the background', async () => {
		links.listSupporterCharacters.mockResolvedValue([
			row('u1', 'thrall', 30),
			row('u1', 'jaina', 30),
			row('u2', 'velen', 2),
			row('u3', 'anduin', 40),
			row('u4', 'sylvanas', 50),
			row('u5', 'illidan', 60)
		]);
		links.getPatreonLink.mockImplementation(async (userId: string) => ({ userId }));
		const background: Promise<unknown>[] = [];
		await supporterBadges(['eu:tarren-mill:thrall'], (promise) => background.push(promise));
		await Promise.all(background);
		// Oldest confirmation first: u5 (60 h), u4 (50 h), u3 (40 h); u1 (30 h) waits.
		expect(links.getPatreonLink.mock.calls.map(([id]) => id)).toEqual(['u5', 'u4', 'u3']);
		expect(supporter.recheckInBackground).toHaveBeenCalledTimes(3);
	});

	it('re-checks through the back-off guard, so a backed-off pledge is not asked about again', async () => {
		links.listSupporterCharacters.mockResolvedValue([row('u1', 'thrall', 30)]);
		links.getPatreonLink.mockImplementation(async (userId: string) => ({ userId }));
		// recheckInBackground answers null while a user is backing off.
		supporter.recheckInBackground.mockReturnValue(null);
		const background: Promise<unknown>[] = [];
		await supporterBadges(['eu:tarren-mill:thrall'], (promise) => background.push(promise));
		await Promise.all(background);
		expect(supporter.recheckInBackground).toHaveBeenCalledWith({ userId: 'u1' });
	});

	it('gives the re-check slots to users who are not backing off', async () => {
		links.listSupporterCharacters.mockResolvedValue([
			row('u1', 'brindlewick', 30),
			row('u2', 'quillora', 40),
			row('u3', 'marrowfen', 50),
			row('u4', 'tavishel', 60),
			row('u5', 'orrinvale', 70)
		]);
		links.getPatreonLink.mockImplementation(async (userId: string) => ({ userId }));
		// The two oldest failed within the hour, so they would only be skipped.
		supporter.recheckHeldBack.mockImplementation((userId: string) => ['u4', 'u5'].includes(userId));
		const background: Promise<unknown>[] = [];
		await supporterBadges(['eu:tarren-mill:brindlewick'], (promise) => background.push(promise));
		await Promise.all(background);
		expect(links.getPatreonLink.mock.calls.map(([id]) => id)).toEqual(['u3', 'u2', 'u1']);
	});

	it('starts no re-check when every stale user is backing off', async () => {
		links.listSupporterCharacters.mockResolvedValue([row('u1', 'brindlewick', 30)]);
		supporter.recheckHeldBack.mockReturnValue(true);
		const background: Promise<unknown>[] = [];
		expect(
			await supporterBadges(['eu:tarren-mill:brindlewick'], (promise) => background.push(promise))
		).toEqual(['eu:tarren-mill:brindlewick']);
		expect(background).toEqual([]);
		expect(links.getPatreonLink).not.toHaveBeenCalled();
	});

	it('shows no badges when the database fails, and tries again next time', async () => {
		links.listSupporterCharacters.mockRejectedValueOnce(new Error('db down'));
		expect(await supporterBadges(['eu:tarren-mill:thrall'])).toEqual([]);
		expect(await supporterBadges(['eu:tarren-mill:thrall'])).toEqual(['eu:tarren-mill:thrall']);
	});
});

describe('badgeShown', () => {
	it('is on unless the supporter turned it off', () => {
		expect(badgeShown(null)).toBe(true);
		expect(badgeShown({})).toBe(true);
		expect(badgeShown({ showSupporterBadge: true })).toBe(true);
		expect(badgeShown({ showSupporterBadge: false })).toBe(false);
	});
});
