import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredCharacter } from '$lib/data/myWow/userCharacters';
import type { LookupCandidate, LookupState } from '$lib/db/accountLookups';
import type { CharacterKey } from '$lib/db/characterSnapshots';

const charactersDb = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
const lookupsDb = vi.hoisted(() => ({
	lookupStates: vi.fn(),
	claimLookups: vi.fn(),
	lookupKey: (key: { region: string; realm: string; name: string }) =>
		`${key.region}:${key.realm}:${key.name}`
}));
const saved = vi.hoisted(() => ({ saveCharacterLookups: vi.fn() }));
const profiles = vi.hoisted(() => ({
	hiddenAmong: vi.fn(async () => new Set<string>()),
	getPreferences: vi.fn()
}));

vi.mock('$lib/data/myWow/userCharacters', () => charactersDb);
vi.mock('$lib/db/accountLookups', () => lookupsDb);
vi.mock('$lib/db/characterLookups', () => saved);
vi.mock('$lib/db/publicProfiles', () => profiles);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => ({}) }));
vi.mock('$lib/db/guilds', () => ({ getGuild: vi.fn() }));
vi.mock('$lib/db/playerCollection', () => ({ knownScores: vi.fn() }));
vi.mock('$lib/db/savedTeams', () => ({ listSavedTeams: vi.fn(), getSavedTeam: vi.fn() }));
vi.mock('$lib/db/discordLinks', () => ({ getLinkByUser: vi.fn() }));
vi.mock('$lib/db/siteSearch', () => ({ searchCharacters: vi.fn(), searchGuilds: vi.fn() }));
vi.mock('$lib/auth/blizzardTokenCache', () => ({ getOrRefreshBlizzardAccessToken: vi.fn() }));
vi.mock('$lib/server/logger', () => ({ logServerError: vi.fn() }));

import {
	ACCOUNT_FRESH_MS,
	ASKED_FRESH_MS,
	accountLookupDue,
	isLookupDue,
	loadAccountScores,
	refreshAccountScores
} from '../accountScores';
import { RETRY_AFTER_MS } from '../guildService';
import { clearSeasonCache } from '../seasonProfile';

// A Monday: the EU week started on Wednesday 2 December.
const now = new Date('2026-12-07T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function stored(name: string, overrides: Partial<StoredCharacter> = {}): StoredCharacter {
	return {
		region: 'eu',
		realmSlug: 'tarren-mill',
		realmName: 'Tarren Mill',
		characterName: name,
		level: 90,
		className: 'Shaman',
		raceName: 'Orc',
		faction: 'HORDE',
		guildName: null,
		guildRealm: null,
		guildRegion: null,
		fetchedAt: new Date(0),
		...overrides
	};
}

function state(overrides: Partial<LookupState> = {}): LookupState {
	return { score: 2500, className: 'Shaman', checkedAt: now, triedAt: now, ...overrides };
}

const key = (name: string, region = 'eu', realm = 'tarren-mill') => `${region}:${realm}:${name}`;

function knows(states: Record<string, LookupState>) {
	lookupsDb.lookupStates.mockResolvedValue(new Map(Object.entries(states)));
}

/** Claims everything it is given, as the database does when nobody else took it. */
function claimAll() {
	lookupsDb.claimLookups.mockImplementation(async (candidates: LookupCandidate[]) =>
		candidates.map(({ region, realm, name, displayName }) => ({
			region,
			realm,
			name,
			displayName,
			runs: null,
			runsAt: null
		}))
	);
}

function readers() {
	const profile = vi.fn(async (path: string) => {
		if (path.includes('/jaina/')) return null;
		if (path.includes('/velen/')) throw new Error('429');
		return { mythic_rating: { rating: 2500 }, best_runs: [] };
	});
	const gameData = vi.fn(async () => ({ current_season: { id: 17 } }));
	return { profile, gameData };
}

beforeEach(() => {
	vi.clearAllMocks();
	clearSeasonCache();
	saved.saveCharacterLookups.mockResolvedValue(undefined);
});

describe('accountLookupDue', () => {
	it('looks a character up again after an hour, and waits half an hour after a failure', () => {
		const due = accountLookupDue('eu', now, false);
		expect(due.staleBefore).toEqual(ago(ACCOUNT_FRESH_MS));
		expect(due.retryBefore).toEqual(ago(RETRY_AFTER_MS));
	});

	it('looks up again five minutes after the last try when the player asks', () => {
		const due = accountLookupDue('eu', now, true);
		expect(due.staleBefore).toEqual(ago(ASKED_FRESH_MS));
		expect(due.retryBefore).toEqual(ago(ASKED_FRESH_MS));
	});

	it('looks everything up once after the weekly reset', () => {
		// Wednesday 9 December, twenty minutes after the EU reset at 04:00 UTC.
		const afterReset = new Date('2026-12-09T04:20:00Z');
		const reset = new Date('2026-12-09T04:00:00Z');
		expect(accountLookupDue('eu', afterReset, false).staleBefore).toEqual(reset);
		const beforeReset = state({ checkedAt: new Date('2026-12-09T03:50:00Z'), triedAt: null });
		expect(isLookupDue(beforeReset, accountLookupDue('eu', afterReset, false))).toBe(true);
	});
});

describe('isLookupDue', () => {
	const due = accountLookupDue('eu', now, false);

	it('is due for a character the site never saw or never checked', () => {
		expect(isLookupDue(undefined, due)).toBe(true);
		expect(isLookupDue(state({ checkedAt: null, triedAt: null }), due)).toBe(true);
	});

	it('is not due after a fresh answer', () => {
		expect(
			isLookupDue(state({ checkedAt: ago(10 * MINUTE), triedAt: ago(10 * MINUTE) }), due)
		).toBe(false);
	});

	it('is due again once the answer is an hour old', () => {
		expect(
			isLookupDue(state({ checkedAt: ago(61 * MINUTE), triedAt: ago(61 * MINUTE) }), due)
		).toBe(true);
	});

	it('waits after a failed try', () => {
		const failed = state({ checkedAt: ago(5 * HOUR), triedAt: ago(10 * MINUTE) });
		expect(isLookupDue(failed, due)).toBe(false);
		expect(isLookupDue({ ...failed, triedAt: ago(31 * MINUTE) }, due)).toBe(true);
		// The player asking does not shorten the wait below five minutes.
		expect(
			isLookupDue({ ...failed, triedAt: ago(4 * MINUTE) }, accountLookupDue('eu', now, true))
		).toBe(false);
		expect(
			isLookupDue({ ...failed, triedAt: ago(6 * MINUTE) }, accountLookupDue('eu', now, true))
		).toBe(true);
	});
});

describe('loadAccountScores', () => {
	it('lists the characters with their scores and says how fresh they are', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([
			stored('Thrall'),
			stored('Jaina', { className: 'Mage' }),
			stored('Velen', { className: 'Priest' })
		]);
		knows({
			[key('thrall')]: state({
				score: 3100,
				checkedAt: ago(10 * MINUTE),
				triedAt: ago(10 * MINUTE)
			}),
			[key('jaina')]: state({ score: 2400, checkedAt: ago(3 * HOUR), triedAt: ago(3 * HOUR) })
		});
		const account = await loadAccountScores('u1', { now });
		expect(account.characters.map((c) => [c.name, c.score, c.checked])).toEqual([
			['Thrall', 3100, true],
			['Jaina', 2400, true],
			['Velen', null, false]
		]);
		expect(account.due).toBe(2);
		expect(account.unchecked).toBe(1);
		expect(account.checkedAt).toEqual(ago(3 * HOUR));
		expect(lookupsDb.lookupStates).toHaveBeenCalledWith(
			[
				{ region: 'eu', realm: 'tarren-mill', name: 'thrall' },
				{ region: 'eu', realm: 'tarren-mill', name: 'jaina' },
				{ region: 'eu', realm: 'tarren-mill', name: 'velen' }
			],
			expect.anything()
		);
	});

	it('marks the characters whose page the player hid', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([stored('Thrall'), stored('Jaina')]);
		knows({});
		profiles.hiddenAmong.mockResolvedValueOnce(new Set(['eu:tarren-mill:jaina']));
		const account = await loadAccountScores('u1', { now });
		expect(account.characters.map((c) => [c.name, c.hidden])).toEqual([
			['Jaina', true],
			['Thrall', false]
		]);
	});

	it('has nothing to check for an account without characters', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([]);
		knows({});
		expect(await loadAccountScores('u1', { now })).toEqual({
			characters: [],
			due: 0,
			unchecked: 0,
			checkedAt: null
		});
	});
});

describe('refreshAccountScores', () => {
	it('looks up the characters that are due and stores the answers', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([
			stored('Thrall'),
			stored('Jaina'),
			stored('Velen'),
			stored('Fresh')
		]);
		knows({ [key('fresh')]: state({ checkedAt: ago(MINUTE), triedAt: ago(MINUTE) }) });
		claimAll();
		const r = readers();
		const progress = await refreshAccountScores('u1', { now, readersFor: () => r });

		// Thrall has a score, Jaina has no Mythic+ profile, Velen's lookup failed.
		expect(progress).toEqual({ updated: 2, failed: 1, remaining: 0 });
		const claimed = lookupsDb.claimLookups.mock.calls[0][0] as LookupCandidate[];
		expect(claimed.map((c) => c.name)).toEqual(['jaina', 'thrall', 'velen']);
		expect(claimed[0]).toMatchObject({
			region: 'eu',
			realm: 'tarren-mill',
			displayName: 'Jaina',
			className: 'Shaman',
			level: 90,
			due: accountLookupDue('eu', now, false)
		});
		expect(r.profile).toHaveBeenCalledTimes(3);
		expect(r.profile).toHaveBeenCalledWith(
			'/profile/wow/character/tarren-mill/thrall/mythic-keystone-profile/season/17'
		);
		const stores = saved.saveCharacterLookups.mock.calls[0][0] as {
			key: CharacterKey;
			profile: { score: number } | null;
		}[];
		expect(stores.map((s) => [s.key.name, s.profile?.score ?? null])).toEqual([
			['jaina', null],
			['thrall', 2500]
		]);
	});

	it('checks the never checked first, then the longest unchecked, a batch at a time', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([
			stored('Older'),
			stored('Newer'),
			stored('Never'),
			stored('Oldest')
		]);
		knows({
			[key('older')]: state({ checkedAt: ago(5 * HOUR), triedAt: ago(5 * HOUR) }),
			[key('newer')]: state({ checkedAt: ago(2 * HOUR), triedAt: ago(2 * HOUR) }),
			[key('oldest')]: state({ checkedAt: ago(9 * HOUR), triedAt: ago(9 * HOUR) })
		});
		claimAll();
		const r = readers();
		const progress = await refreshAccountScores('u1', { now, limit: 3, readersFor: () => r });
		const claimed = lookupsDb.claimLookups.mock.calls[0][0] as LookupCandidate[];
		expect(claimed.map((c) => c.name)).toEqual(['never', 'oldest', 'older']);
		expect(progress).toEqual({ updated: 3, failed: 0, remaining: 1 });
	});

	it('asks nothing of Battle.net when every score is fresh', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([stored('Thrall')]);
		knows({ [key('thrall')]: state({ checkedAt: ago(20 * MINUTE), triedAt: ago(20 * MINUTE) }) });
		const r = readers();
		const progress = await refreshAccountScores('u1', { now, readersFor: () => r });
		expect(progress).toEqual({ updated: 0, failed: 0, remaining: 0 });
		expect(lookupsDb.claimLookups).not.toHaveBeenCalled();
		expect(r.profile).not.toHaveBeenCalled();
		expect(r.gameData).not.toHaveBeenCalled();
	});

	it('looks a twenty minute old score up again when the player asks', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([stored('Thrall'), stored('Jaina')]);
		knows({
			[key('thrall')]: state({ checkedAt: ago(20 * MINUTE), triedAt: ago(20 * MINUTE) }),
			[key('jaina')]: state({ checkedAt: ago(2 * MINUTE), triedAt: ago(2 * MINUTE) })
		});
		claimAll();
		const r = readers();
		const progress = await refreshAccountScores('u1', { now, asked: true, readersFor: () => r });
		expect(progress).toEqual({ updated: 1, failed: 0, remaining: 0 });
		expect(r.profile).toHaveBeenCalledTimes(1);
	});

	it('leaves characters another tab claimed to that tab', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([stored('Thrall'), stored('Jaina')]);
		knows({});
		lookupsDb.claimLookups.mockResolvedValue([
			{
				region: 'eu',
				realm: 'tarren-mill',
				name: 'thrall',
				displayName: 'Thrall',
				runs: null,
				runsAt: null
			}
		]);
		const r = readers();
		const progress = await refreshAccountScores('u1', { now, readersFor: () => r });
		expect(progress).toEqual({ updated: 1, failed: 0, remaining: 0 });
		expect(r.profile).toHaveBeenCalledTimes(1);
	});

	it('reads each region from its own Battle.net and keeps going when one is down', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([
			stored('Thrall'),
			stored('Usalt', { region: 'us', realmSlug: 'stormrage', realmName: 'Stormrage' }),
			stored('Usalttwo', { region: 'us', realmSlug: 'stormrage', realmName: 'Stormrage' })
		]);
		knows({});
		claimAll();
		const eu = readers();
		const us = {
			profile: vi.fn(),
			gameData: vi.fn(async () => {
				throw new Error('Blizzard 503 ');
			})
		};
		const readersFor = vi.fn((region: string) => (region === 'us' ? us : eu));
		const progress = await refreshAccountScores('u1', { now, readersFor });
		expect(progress).toEqual({ updated: 1, failed: 2, remaining: 0 });
		expect(eu.profile).toHaveBeenCalledTimes(1);
		expect(us.profile).not.toHaveBeenCalled();
		const stores = saved.saveCharacterLookups.mock.calls.flatMap(
			(call) => call[0] as { key: CharacterKey }[]
		);
		expect(stores.map((s) => `${s.key.region}/${s.key.name}`)).toEqual(['eu/thrall']);
	});

	it('hands the stored runs on, for the weekly score rows', async () => {
		charactersDb.getStoredCharacters.mockResolvedValue([stored('Thrall')]);
		knows({ [key('thrall')]: state({ checkedAt: ago(3 * HOUR), triedAt: ago(3 * HOUR) }) });
		const runs = [{ dungeon: 'Skyreach', level: 12 }];
		lookupsDb.claimLookups.mockResolvedValue([
			{
				region: 'eu',
				realm: 'tarren-mill',
				name: 'thrall',
				displayName: 'Thrall',
				runs,
				runsAt: ago(3 * HOUR)
			}
		]);
		const r = readers();
		await refreshAccountScores('u1', { now, readersFor: () => r });
		expect(saved.saveCharacterLookups.mock.calls[0][0][0].previous).toEqual({
			runs,
			checkedAt: ago(3 * HOUR)
		});
	});
});
