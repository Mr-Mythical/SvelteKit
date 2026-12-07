import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	getGuild: vi.fn(),
	saveGuildRoster: vi.fn(),
	claimStaleMembers: vi.fn(),
	saveMemberLookups: vi.fn(),
	countStaleMembers: vi.fn()
}));
vi.mock('$lib/db/guilds', () => db);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => ({}) }));
vi.mock('$lib/auth/blizzardTokenCache', () => ({ getOrRefreshBlizzardAccessToken: vi.fn() }));

import {
	guildKeyFrom,
	guildPath,
	loadGuild,
	refreshGuildMembers,
	ROSTER_FRESH_MS
} from '../guildService';
import { clearSeasonCache } from '../seasonProfile';

const now = new Date('2026-12-07T12:00:00Z');
const key = { region: 'eu', realm: 'tarren-mill', slug: 'pugs-anonymous' };
const stored = (ageMs: number) => ({
	...key,
	name: 'Pugs Anonymous',
	realmName: 'Tarren Mill',
	faction: 'HORDE',
	rosterAt: new Date(now.getTime() - ageMs),
	firstSeenAt: now,
	lastViewedAt: now
});

function profileReader(guildSlug = 'pugs-anonymous') {
	return vi.fn(async (path: string) => {
		if (path.startsWith(`/data/wow/guild/tarren-mill/${guildSlug}`)) {
			return path.endsWith('/roster') ? { members: [] } : { name: 'Pugs Anonymous' };
		}
		if (path.includes('/data/wow/guild/')) return null;
		if (path.includes('/jaina/')) return null;
		if (path.includes('/velen/')) throw new Error('429');
		return { mythic_rating: { rating: 2500 }, best_runs: [] };
	});
}
const gameData = vi.fn(async () => ({ current_season: { id: 17 } }));

beforeEach(() => {
	vi.clearAllMocks();
	clearSeasonCache();
});

describe('guildKeyFrom', () => {
	it('normalises URL parts and rejects nonsense', () => {
		expect(guildKeyFrom('EU', 'Tarren Mill', 'Pugs Anonymous')).toEqual(key);
		expect(guildKeyFrom('xx', 'a', 'bb')).toBeNull();
		expect(guildKeyFrom('eu', 'tarren-mill', 'x')).toBeNull();
		expect(guildKeyFrom('eu', 'tarren-mill', 'a/b')).toBeNull();
		expect(guildPath({ region: 'eu', realm: 'draenor', slug: 'écho' })).toBe(
			`/guild/eu/draenor/${encodeURIComponent('écho')}`
		);
	});
});

describe('loadGuild', () => {
	it('serves a fresh stored roster without calling Battle.net', async () => {
		db.getGuild.mockResolvedValue(stored(60_000));
		const profile = profileReader();
		const loaded = await loadGuild(key, { now, readers: { profile, gameData } });
		expect(loaded).toMatchObject({ kind: 'ok', stale: false });
		expect(profile).not.toHaveBeenCalled();
	});

	it('fetches and stores an unknown or old guild', async () => {
		db.getGuild.mockResolvedValueOnce(null).mockResolvedValueOnce(stored(0));
		const loaded = await loadGuild(key, { now, readers: { profile: profileReader(), gameData } });
		expect(db.saveGuildRoster).toHaveBeenCalledWith(
			key,
			expect.objectContaining({ slug: 'pugs-anonymous' }),
			now,
			expect.anything()
		);
		expect(loaded.kind).toBe('ok');
	});

	it('sends a typed name to the slug Battle.net knows', async () => {
		db.getGuild.mockResolvedValue(null);
		const loaded = await loadGuild(
			{ ...key, slug: "pugs'-anonymous" },
			{ now, readers: { profile: profileReader('pugs-anonymous'), gameData } }
		);
		expect(loaded).toEqual({ kind: 'moved', key });
		expect(db.saveGuildRoster).not.toHaveBeenCalled();
	});

	it('serves the stored copy when Battle.net fails, and reports a missing guild', async () => {
		db.getGuild.mockResolvedValue(stored(ROSTER_FRESH_MS + 1));
		const failing = vi.fn(async () => {
			throw new Error('503');
		});
		expect(await loadGuild(key, { now, readers: { profile: failing, gameData } })).toMatchObject({
			kind: 'ok',
			stale: true
		});

		db.getGuild.mockResolvedValue(null);
		await expect(
			loadGuild(key, { now, readers: { profile: failing, gameData } })
		).rejects.toThrow();
		expect(
			await loadGuild(key, { now, readers: { profile: profileReader('other'), gameData } })
		).toEqual({ kind: 'missing' });
	});
});

describe('refreshGuildMembers', () => {
	it('looks up claimed members and keeps failures for later', async () => {
		const member = (name: string) => ({
			region: 'eu',
			realm: 'tarren-mill',
			name,
			displayName: name,
			score: null,
			scoreAt: null
		});
		db.claimStaleMembers.mockResolvedValue(['thrall', 'jaina', 'velen'].map(member));
		db.countStaleMembers.mockResolvedValue(4);

		const progress = await refreshGuildMembers(key, 3, {
			now,
			readers: { profile: profileReader(), gameData }
		});

		expect(progress).toEqual({ updated: 2, failed: 1, remaining: 4 });
		const [lookups] = db.saveMemberLookups.mock.calls[0];
		expect(lookups).toEqual([
			{ member: member('thrall'), profile: { score: 2500, runs: [] } },
			{ member: member('jaina'), profile: null }
		]);
	});
});
