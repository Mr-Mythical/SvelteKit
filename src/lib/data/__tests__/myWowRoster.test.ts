import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredCharacter } from '$lib/data/myWow/userCharacters';

const mocks = vi.hoisted(() => ({
	getToken: vi.fn(),
	getStored: vi.fn(),
	replaceStored: vi.fn(),
	knownScores: vi.fn(),
	fetchWithRateLimit: vi.fn(),
	lookup: vi.fn()
}));

vi.mock('$lib/data/myWow/bnetAccount', () => ({ getValidBattleNetUserToken: mocks.getToken }));
vi.mock('$lib/data/myWow/userCharacters', () => ({
	getStoredCharacters: mocks.getStored,
	replaceStoredCharacters: mocks.replaceStored
}));
vi.mock('$lib/db/playerCollection', () => ({ knownScores: mocks.knownScores }));
vi.mock('$lib/server/scoreSources', () => ({
	fetchWithRateLimit: mocks.fetchWithRateLimit,
	blizzardScoreSource: { name: 'blizzard', lookup: mocks.lookup }
}));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import { clearRosterCaches, getMyWowRoster, refreshRosterFromBattleNet } from '../myWowRoster';

type Region = 'us' | 'eu' | 'kr' | 'tw';

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status });
}

function profile(characters: Array<{ name: string; realm: string; level?: number }>) {
	return {
		wow_accounts: [
			{
				characters: characters.map((c) => ({
					name: c.name,
					level: c.level ?? 90,
					realm: { slug: c.realm, name: c.realm },
					playable_class: { name: 'Mage' },
					playable_race: { name: 'Human' },
					faction: { type: 'ALLIANCE' }
				}))
			}
		]
	};
}

function stored(name: string, region: Region, overrides: Partial<StoredCharacter> = {}) {
	return {
		region,
		realmSlug: 'test-realm',
		realmName: 'Test Realm',
		characterName: name,
		level: 90,
		className: 'Mage',
		raceName: 'Human',
		faction: 'ALLIANCE',
		guildName: null,
		guildRealm: null,
		guildRegion: null,
		fetchedAt: new Date('2026-12-01T00:00:00Z'),
		...overrides
	} satisfies StoredCharacter;
}

/** Answers Battle.net calls: one handler per region for the roster, one for guilds. */
function battleNet(
	regions: Partial<Record<Region, () => Response | Promise<Response>>>,
	guild: (region: string, name: string) => Response | Promise<Response> = () => json({})
) {
	mocks.fetchWithRateLimit.mockImplementation(async (url: string) => {
		const roster = url.match(/^https:\/\/(\w+)\.api\.blizzard\.com\/profile\/user\/wow/);
		if (roster) {
			const handler = regions[roster[1] as Region];
			return handler ? handler() : json({}, 404);
		}
		const character = url.match(
			/^https:\/\/(\w+)\.api\.blizzard\.com\/profile\/wow\/character\/[^/]+\/([^?]+)/
		);
		if (character) return guild(character[1], decodeURIComponent(character[2]));
		throw new Error(`unexpected url ${url}`);
	});
}

const guildCalls = () =>
	mocks.fetchWithRateLimit.mock.calls.filter(([url]) => String(url).includes('/character/')).length;

beforeEach(() => {
	vi.clearAllMocks();
	clearRosterCaches();
	mocks.getToken.mockResolvedValue({ status: 'valid', token: 'tok', scope: 'openid wow.profile' });
	mocks.getStored.mockResolvedValue([]);
	mocks.replaceStored.mockResolvedValue(undefined);
	mocks.knownScores.mockResolvedValue(new Map());
	mocks.lookup.mockResolvedValue({
		result: { score: 2500, source: 'blizzard' },
		attempts: [{ realm: 'r', name: 'n', status: 200 }]
	});
});

describe('refresh with a failing region', () => {
	it('keeps the stored characters of the region that failed and replaces only the others', async () => {
		mocks.getStored.mockResolvedValue([stored('Eualt', 'eu'), stored('Oldus', 'us')]);
		battleNet({
			us: () => json(profile([{ name: 'Newus', realm: 'test-realm' }])),
			eu: () => json({}, 503)
		});

		const result = await getMyWowRoster('user-1', { refresh: true });

		expect(result.characters.map((c) => c.characterName).sort()).toEqual(['Eualt', 'Newus']);
		expect(result.stale).toBe(true);
		const [userId, written, regions] = mocks.replaceStored.mock.calls[0];
		expect(userId).toBe('user-1');
		expect(written.map((c: { characterName: string }) => c.characterName)).toEqual(['Newus']);
		expect(regions).toEqual(['us', 'kr', 'tw']);
	});

	it('writes nothing when every region fails, and shows the stored roster as stale', async () => {
		mocks.getStored.mockResolvedValue([stored('Eualt', 'eu')]);
		battleNet({ us: () => json({}, 500), eu: () => json({}, 500), kr: () => json({}, 500) });
		mocks.fetchWithRateLimit.mockRejectedValue(new Error('timeout'));

		const result = await getMyWowRoster('user-1', { refresh: true });

		expect(mocks.replaceStored).not.toHaveBeenCalled();
		expect(result.characters.map((c) => c.characterName)).toEqual(['Eualt']);
		expect(result.stale).toBe(true);
		expect(await refreshRosterFromBattleNet('user-1')).toBeNull();
	});

	it('is not stale when every region answered', async () => {
		battleNet({ eu: () => json(profile([{ name: 'Mage', realm: 'test-realm' }])) });
		const result = await getMyWowRoster('user-1', { refresh: true });
		expect(result.stale).toBe(false);
		expect(mocks.replaceStored.mock.calls[0][2]).toEqual(['us', 'eu', 'kr', 'tw']);
	});
});

describe('guilds on refresh', () => {
	it('keeps the stored guild when the guild lookup fails, and stores a real "no guild"', async () => {
		mocks.getStored.mockResolvedValue([
			stored('Failed', 'eu', {
				guildName: 'Old Guild',
				guildRealm: 'test-realm',
				guildRegion: 'eu'
			}),
			stored('Left', 'eu', { guildName: 'Old Guild', guildRealm: 'test-realm', guildRegion: 'eu' })
		]);
		battleNet(
			{
				eu: () =>
					json(
						profile([
							{ name: 'Failed', realm: 'test-realm' },
							{ name: 'Left', realm: 'test-realm' }
						])
					)
			},
			(_region, name) => (name === 'failed' ? json({}, 503) : json({}))
		);

		const result = await getMyWowRoster('user-1', { refresh: true });
		const byName = new Map(result.characters.map((c) => [c.characterName, c]));
		expect(byName.get('Failed')?.guildName).toBe('Old Guild');
		expect(byName.get('Left')?.guildName).toBeNull();
	});
});

describe('subrequest budget', () => {
	it('caps Battle.net calls on a refresh of a large account', async () => {
		const many = Array.from({ length: 40 }, (_, i) => ({ name: `Alt${i}`, realm: 'test-realm' }));
		battleNet({ us: () => json(profile(many)) });

		await getMyWowRoster('user-1', { refresh: true });

		const total = mocks.fetchWithRateLimit.mock.calls.length + mocks.lookup.mock.calls.length;
		expect(total).toBeLessThanOrEqual(34);
		// Each region call is charged with its one retry: 34 - 4 * 2 = 26.
		expect(guildCalls()).toBe(26);
		expect(mocks.lookup).not.toHaveBeenCalled();
	});

	it('does not retry guild lookups and retries region calls once', async () => {
		battleNet({ eu: () => json(profile([{ name: 'Mage', realm: 'test-realm' }])) });
		await getMyWowRoster('user-1', { refresh: true });
		for (const [url, , options] of mocks.fetchWithRateLimit.mock.calls) {
			const expected = String(url).includes('/character/') ? 0 : 1;
			expect(options).toMatchObject({ maxRetries: expected });
		}
	});

	it('makes no more live lookups than a read when a refresh falls back to the stored roster', async () => {
		mocks.getStored.mockResolvedValue(
			Array.from({ length: 20 }, (_, i) => stored(`Alt${i}`, 'eu'))
		);
		battleNet({ us: () => json({}, 500), eu: () => json({}, 500), kr: () => json({}, 500) });
		mocks.fetchWithRateLimit.mockRejectedValue(new Error('timeout'));

		const result = await getMyWowRoster('user-1', { refresh: true });

		expect(result.stale).toBe(true);
		expect(mocks.lookup.mock.calls.length).toBeLessThanOrEqual(8);
	});

	it('stops live lookups after a rate-limited batch', async () => {
		mocks.getStored.mockResolvedValue(Array.from({ length: 8 }, (_, i) => stored(`Alt${i}`, 'eu')));
		mocks.lookup.mockResolvedValue({
			result: null,
			attempts: [{ realm: 'r', name: 'n', status: 429 }]
		});

		const result = await getMyWowRoster('user-1');

		// One batch of five went out; the other three were not asked.
		expect(mocks.lookup).toHaveBeenCalledTimes(5);
		expect(result.characters.every((c) => c.score === null)).toBe(true);
	});

	it('takes scores from the stored ones on a read and looks up only a few live', async () => {
		const rows = Array.from({ length: 20 }, (_, i) => stored(`Alt${i}`, 'eu'));
		mocks.getStored.mockResolvedValue(rows);
		mocks.knownScores.mockResolvedValue(
			new Map(
				rows
					.slice(0, 5)
					.map((r) => [
						`eu:test-realm:${r.characterName.toLowerCase()}`,
						{ score: 3000, className: null }
					])
			)
		);

		const result = await getMyWowRoster('user-1');

		expect(mocks.fetchWithRateLimit).not.toHaveBeenCalled();
		expect(mocks.lookup).toHaveBeenCalledTimes(8);
		expect(result.characters.filter((c) => c.score === 3000)).toHaveLength(5);
		expect(result.characters.filter((c) => c.score === 2500)).toHaveLength(8);
		expect(result.characters.filter((c) => c.score === null)).toHaveLength(7);

		// The next read fills in the rest without asking again for the others.
		mocks.lookup.mockClear();
		const again = await getMyWowRoster('user-1');
		expect(mocks.lookup).toHaveBeenCalledTimes(7);
		expect(again.characters.every((c) => c.score !== null)).toBe(true);

		mocks.lookup.mockClear();
		await getMyWowRoster('user-1');
		expect(mocks.lookup).not.toHaveBeenCalled();
	});

	it('looks up no score at all when scores are not wanted', async () => {
		mocks.getStored.mockResolvedValue([stored('Mage', 'eu')]);
		const result = await getMyWowRoster('user-1', { scores: false });
		expect(result.characters).toHaveLength(1);
		expect(mocks.lookup).not.toHaveBeenCalled();
		expect(mocks.knownScores).not.toHaveBeenCalled();

		// A scoreless cached roster is not served to a caller that wants scores.
		const scored = await getMyWowRoster('user-1');
		expect(mocks.lookup).toHaveBeenCalledTimes(1);
		expect(scored.characters[0].score).toBe(2500);
	});
});

describe('score lookups that fail', () => {
	it('does not cache a rate-limited lookup as "no score"', async () => {
		mocks.getStored.mockResolvedValue([stored('Mage', 'eu')]);
		mocks.lookup.mockResolvedValueOnce({
			result: null,
			attempts: [{ realm: 'r', name: 'n', status: 429 }]
		});

		expect((await getMyWowRoster('user-1')).characters[0].score).toBeNull();
		expect((await getMyWowRoster('user-1')).characters[0].score).toBe(2500);
		expect(mocks.lookup).toHaveBeenCalledTimes(2);
	});

	it('looks scores up live on a refresh, before the stored ones', async () => {
		battleNet({ eu: () => json(profile([{ name: 'Mage', realm: 'test-realm' }])) });
		mocks.knownScores.mockResolvedValue(
			new Map([['eu:test-realm:mage', { score: 3000, className: null }]])
		);
		mocks.lookup.mockResolvedValue({
			result: { score: 3100, source: 'blizzard' },
			attempts: [{ realm: 'r', name: 'n', status: 200 }]
		});

		const result = await getMyWowRoster('user-1', { refresh: true });

		expect(result.characters[0].score).toBe(3100);
		expect(mocks.knownScores).not.toHaveBeenCalled();
	});

	it('falls back to the stored score on a refresh when the live lookup fails', async () => {
		battleNet({ eu: () => json(profile([{ name: 'Mage', realm: 'test-realm' }])) });
		mocks.knownScores.mockResolvedValue(
			new Map([['eu:test-realm:mage', { score: 3000, className: null }]])
		);
		mocks.lookup.mockResolvedValue({
			result: null,
			attempts: [{ realm: 'r', name: 'n', status: 503 }]
		});

		const result = await getMyWowRoster('user-1', { refresh: true });

		expect(result.characters[0].score).toBe(3000);
	});

	it("keeps the cached roster's age when a read fills in missing scores", async () => {
		vi.useFakeTimers();
		try {
			mocks.getStored.mockResolvedValue([stored('Mage', 'eu')]);
			mocks.lookup.mockResolvedValue({
				result: null,
				attempts: [{ realm: 'r', name: 'n', status: 429 }]
			});
			await getMyWowRoster('user-1');
			expect(mocks.getStored).toHaveBeenCalledTimes(1);

			// Reads that still miss the score do not keep the entry alive.
			vi.advanceTimersByTime(6 * 60 * 1000);
			await getMyWowRoster('user-1');
			expect(mocks.getStored).toHaveBeenCalledTimes(1);
			vi.advanceTimersByTime(5 * 60 * 1000);
			await getMyWowRoster('user-1');
			expect(mocks.getStored).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it('caches a definite "no rating"', async () => {
		mocks.getStored.mockResolvedValue([stored('Mage', 'eu')]);
		mocks.lookup.mockResolvedValue({
			result: null,
			attempts: [{ realm: 'r', name: 'n', status: 404 }]
		});

		await getMyWowRoster('user-1');
		// A refresh where Battle.net lists nothing new reads the stored roster
		// again, past the roster cache, and finds the score cached.
		battleNet({});
		const again = await getMyWowRoster('user-1', { refresh: true });
		expect(again.characters[0].score).toBeNull();
		expect(mocks.lookup).toHaveBeenCalledTimes(1);
	});
});

describe('account state', () => {
	it('says an expired sign-in needs signing in again, not that no account is linked', async () => {
		mocks.getToken.mockResolvedValue({ status: 'expired', scope: 'wow.profile' });
		const result = await getMyWowRoster('user-1');
		expect(result).toMatchObject({ hasAccount: true, hasScope: true, needsReauth: true });
	});

	it('reports no account when none is linked', async () => {
		mocks.getToken.mockResolvedValue({ status: 'none' });
		expect(await getMyWowRoster('user-1')).toMatchObject({
			hasAccount: false,
			needsReauth: false,
			stale: false
		});
	});

	it('flags an expired sign-in on a refresh with a stored roster', async () => {
		mocks.getToken.mockResolvedValue({ status: 'expired', scope: 'wow.profile' });
		mocks.getStored.mockResolvedValue([stored('Mage', 'eu')]);
		const result = await getMyWowRoster('user-1', { refresh: true });
		expect(result).toMatchObject({ needsReauth: true, stale: true });
		expect(result.characters).toHaveLength(1);
		expect(mocks.fetchWithRateLimit).not.toHaveBeenCalled();
	});

	it('falls back to the stored roster when the token cannot be read during a refresh', async () => {
		mocks.getToken.mockRejectedValueOnce(new Error('db down'));
		mocks.getStored.mockResolvedValue([stored('Mage', 'eu')]);
		const result = await getMyWowRoster('user-1', { refresh: true });
		expect(result.stale).toBe(true);
		expect(result.characters).toHaveLength(1);
	});

	it('asks for a new sign-in when a refresh finds the token lacks the WoW profile scope', async () => {
		mocks.getToken.mockResolvedValue({ status: 'valid', token: 'tok', scope: 'openid' });
		expect(await getMyWowRoster('user-1', { refresh: true })).toMatchObject({
			characters: [],
			hasAccount: true,
			hasScope: false,
			needsReauth: true
		});

		// With saved characters they stay listed, and a new sign-in is still asked for.
		mocks.getStored.mockResolvedValue([stored('Mage', 'eu')]);
		const withRows = await getMyWowRoster('user-1', { refresh: true });
		expect(withRows).toMatchObject({ needsReauth: true, stale: true });
		expect(withRows.characters).toHaveLength(1);
		expect(mocks.fetchWithRateLimit).not.toHaveBeenCalled();
	});

	it('asks for a new sign-in on a read when the token lacks the scope and nothing is stored', async () => {
		mocks.getToken.mockResolvedValue({ status: 'valid', token: 'tok', scope: 'openid' });
		expect(await getMyWowRoster('user-1')).toMatchObject({
			hasScope: false,
			needsReauth: true,
			stale: false
		});
	});

	it('never throws from refreshRosterFromBattleNet', async () => {
		mocks.getToken.mockRejectedValue(new Error('db down'));
		await expect(refreshRosterFromBattleNet('user-1')).resolves.toBeNull();
	});

	it('throws when the stored roster cannot be read on a plain read', async () => {
		mocks.getStored.mockRejectedValue(new Error('db down'));
		await expect(getMyWowRoster('user-1')).rejects.toThrow('db down');
	});

	it('is not stale when Battle.net answered with no max-level characters and nothing is stored', async () => {
		battleNet({ us: () => json(profile([{ name: 'Lowbie', realm: 'test-realm', level: 20 }])) });
		const result = await getMyWowRoster('user-1', { refresh: true });
		expect(result).toMatchObject({
			characters: [],
			hasAccount: true,
			hasScope: true,
			stale: false
		});
		expect(mocks.replaceStored).not.toHaveBeenCalled();
	});

	it('is not stale when Battle.net answered with no max-level characters and rows are stored', async () => {
		mocks.getStored.mockResolvedValue([stored('Mage', 'eu')]);
		battleNet({ us: () => json(profile([{ name: 'Lowbie', realm: 'test-realm', level: 20 }])) });
		const result = await getMyWowRoster('user-1', { refresh: true });
		expect(result).toMatchObject({ stale: false, needsReauth: false });
		expect(result.characters.map((c) => c.characterName)).toEqual(['Mage']);
		expect(mocks.replaceStored).not.toHaveBeenCalled();
	});
});
