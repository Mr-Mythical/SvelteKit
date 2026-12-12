import { beforeEach, describe, expect, it, vi } from 'vitest';

const profileData = vi.hoisted(() => ({
	characterKeyFrom: (region: string, realm: string, name: string) => ({
		region: region.toLowerCase(),
		realm: realm.toLowerCase(),
		name: name.toLowerCase()
	}),
	loadCharacterProfile: vi.fn(),
	REFRESH_AFTER_MS: 300_000,
	CRAWLER_FRESH_FOR_MS: 86_400_000
}));
const viewers = vi.hoisted(() => ({ getCharacterViewer: vi.fn(), ownsCharacter: vi.fn() }));
const community = vi.hoisted(() => ({ loadCharacterCommunity: vi.fn() }));
const season = vi.hoisted(() => ({ getRegionTitle: vi.fn() }));
const badges = vi.hoisted(() => ({ hasSupporterBadge: vi.fn() }));
const accounts = vi.hoisted(() => ({ loadCharacterAccount: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));
const collection = vi.hoisted(() => ({ sitemapListing: vi.fn(), getKnownCharacter: vi.fn() }));

vi.mock('$lib/server/characterProfile', () => profileData);
vi.mock('$lib/server/characterViewer', () => viewers);
vi.mock('$lib/server/characterCommunity', () => community);
vi.mock('$lib/server/raiderioSeason', () => season);
vi.mock('$lib/server/supporterBadges', () => badges);
vi.mock('$lib/server/publicProfile', () => accounts);
vi.mock('$lib/server/logger', () => logger);
vi.mock('$lib/db/playerCollection', () => collection);
const sitemap = vi.hoisted(() => ({ sitemapCharacterLimit: vi.fn(() => 5000) }));
vi.mock('$lib/server/characterSitemap', () => sitemap);
vi.mock('$lib/db/characterSnapshots', () => ({
	getCharacterSnapshot: vi.fn(),
	setCharacterHidden: vi.fn()
}));
vi.mock('$lib/data/myWow/userCharacters', () => ({ getStoredCharacters: vi.fn() }));
vi.mock('$lib/db/scoreGoals', () => ({
	deleteScoreGoal: vi.fn(),
	getScoreGoalRows: vi.fn(),
	saveScoreGoal: vi.fn()
}));
vi.mock('$lib/db/discordLinks', () => ({ getLinkByUser: vi.fn(), setReminders: vi.fn() }));

import { load } from '../+page.server';

type Event = Parameters<typeof load>[0];

const KEY = { region: 'eu', realm: 'tarren-mill', name: 'ünï' };
const ACCOUNT = {
	scores: [3250, 2900],
	characters: 3,
	main: { name: 'Thrall', className: 'Shaman', href: '/character/eu/tarren-mill/thrall' },
	isMain: false,
	owner: false,
	public: true,
	due: 0
};

function viewer(changes: Record<string, unknown> = {}) {
	return {
		signedIn: false,
		owner: false,
		hidden: false,
		goal: null,
		discord: null,
		alts: [],
		...changes
	};
}

const BROWSER =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const CRAWLER = 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)';

function call(session: unknown = null, userAgent: string | null = BROWSER, query = '') {
	const url = new URL(`https://mrmythical.com/character/eu/tarren-mill/ünï${query}`);
	return load({
		params: { region: 'eu', realm: 'tarren-mill', name: 'ünï' },
		url,
		request: new Request(url, { headers: userAgent ? { 'user-agent': userAgent } : {} }),
		platform: undefined,
		parent: async () => ({ session })
	} as unknown as Event) as Promise<Record<string, unknown>>;
}

beforeEach(() => {
	vi.clearAllMocks();
	viewers.getCharacterViewer.mockResolvedValue(viewer());
	profileData.loadCharacterProfile.mockResolvedValue({
		stale: false,
		refreshDue: false,
		data: {
			// Battle.net's own spelling of the name.
			armory: { name: 'Ünï', characterClass: 'Druid' },
			raids: null,
			score: 2900,
			hasMythicPlus: true
		}
	});
	community.loadCharacterCommunity.mockResolvedValue(null);
	season.getRegionTitle.mockResolvedValue(null);
	badges.hasSupporterBadge.mockResolvedValue(false);
	accounts.loadCharacterAccount.mockResolvedValue(ACCOUNT);
	collection.sitemapListing.mockResolvedValue('listed');
	collection.getKnownCharacter.mockResolvedValue(null);
});

describe('the character page address', () => {
	it('redirects another spelling to its usual address, keeping the query', async () => {
		const url = new URL('https://mrmythical.com/character/EU/Tarren-Mill/%C3%BCn%C3%AF?gradient');
		const redirect = await Promise.resolve(
			load({
				params: { region: 'EU', realm: 'Tarren-Mill', name: 'ünï' },
				url,
				request: new Request(url, { headers: { 'user-agent': BROWSER } }),
				platform: undefined,
				parent: async () => ({ session: null })
			} as unknown as Event)
		).catch((thrown: unknown) => thrown);
		expect(redirect).toMatchObject({
			status: 301,
			location: '/character/eu/tarren-mill/%C3%BCn%C3%AF?gradient'
		});
	});
});

describe('the character page, loading the account it is on', () => {
	it('gives the page the account’s gradient', async () => {
		const data = await call();
		expect(data.account).toEqual(ACCOUNT);
	});

	it('looks the account up by Battle.net’s spelling of the name, for a visitor', async () => {
		await call();
		expect(accounts.loadCharacterAccount).toHaveBeenCalledTimes(1);
		expect(accounts.loadCharacterAccount).toHaveBeenCalledWith(KEY, 'Ünï', { viewerId: null });
	});

	it('says who is looking, so an owner sees their private profile', async () => {
		viewers.getCharacterViewer.mockResolvedValue(viewer({ signedIn: true, owner: true }));
		await call({ user: { id: 'u1' } });
		expect(accounts.loadCharacterAccount).toHaveBeenCalledWith(KEY, 'Ünï', { viewerId: 'u1' });
	});

	it('has no account for a character whose player never signed in or keeps it private', async () => {
		accounts.loadCharacterAccount.mockResolvedValue(null);
		const data = await call();
		expect(data.account).toBeNull();
		expect(data.profile).toBeDefined();
	});

	it('looks nothing up on a hidden page: it is part of no profile, for its owner too', async () => {
		viewers.getCharacterViewer.mockResolvedValue(
			viewer({ signedIn: true, owner: true, hidden: true })
		);
		const data = await call({ user: { id: 'u1' } });
		expect(data.account).toBeNull();
		expect(accounts.loadCharacterAccount).not.toHaveBeenCalled();
	});

	it('answers 404 for a visitor of a hidden page before it looks anything up', async () => {
		viewers.getCharacterViewer.mockResolvedValue(viewer({ hidden: true }));
		await expect(call()).rejects.toMatchObject({ status: 404 });
		expect(accounts.loadCharacterAccount).not.toHaveBeenCalled();
		expect(profileData.loadCharacterProfile).not.toHaveBeenCalled();
	});

	it('shows the page without the gradient when the lookup fails', async () => {
		accounts.loadCharacterAccount.mockRejectedValue(new Error('database down'));
		const data = await call();
		expect(data.account).toBeNull();
		expect(data.profile).toBeDefined();
		expect(logger.logServerError).toHaveBeenCalledWith(
			'character',
			'account lookup failed',
			expect.any(Error)
		);
	});
});

describe('the character page, deciding how old a stored copy may be', () => {
	it('gives a person the stored copy at once and leaves a due fetch to their page', async () => {
		await call();
		expect(profileData.loadCharacterProfile).toHaveBeenCalledWith(KEY, { deferFetch: true });
	});

	it('lets a crawler have a copy up to a day old', async () => {
		const data = await call(null, CRAWLER);
		expect(profileData.loadCharacterProfile).toHaveBeenCalledWith(KEY, { freshForMs: 86_400_000 });
		expect(data.profile).toBeDefined();
	});

	it('treats a request that does not say what sent it as a crawler', async () => {
		await call(null, null);
		expect(profileData.loadCharacterProfile).toHaveBeenCalledWith(KEY, { freshForMs: 86_400_000 });
	});
});

describe('the character page, for a crawler and a character off the sitemap list', () => {
	const KNOWN = {
		displayName: 'Ünï',
		className: 'Druid',
		specName: 'Balance',
		level: 90,
		score: 2412.5
	};

	beforeEach(() => {
		collection.sitemapListing.mockResolvedValue('unlisted');
	});

	it('serves the stored copy however old, and never fetches', async () => {
		const data = await call(null, CRAWLER);
		expect(profileData.loadCharacterProfile).toHaveBeenCalledWith(KEY, { storedOnly: true });
		expect(data.profile).toBeDefined();
		expect(data.pending).toBeNull();
	});

	it('serves a short page from what the database knows when no copy is stored', async () => {
		profileData.loadCharacterProfile.mockResolvedValue(null);
		collection.getKnownCharacter.mockResolvedValue(KNOWN);
		const data = await call(null, CRAWLER);
		expect(data).toEqual({
			pending: { key: KEY, ...KNOWN, realmName: 'Tarren Mill', gradientScores: null }
		});
		expect(collection.getKnownCharacter).toHaveBeenCalledWith(KEY);
		expect(community.loadCharacterCommunity).not.toHaveBeenCalled();
		expect(accounts.loadCharacterAccount).not.toHaveBeenCalled();
	});

	it('keeps a gradient link’s preview on the short page, read as a visitor', async () => {
		profileData.loadCharacterProfile.mockResolvedValue(null);
		collection.getKnownCharacter.mockResolvedValue(KNOWN);
		accounts.loadCharacterAccount.mockResolvedValue({ public: true, scores: [2412, 2100] });
		const data = (await call(null, CRAWLER, '?gradient')) as {
			pending: { gradientScores: number[] | null };
		};
		expect(data.pending.gradientScores).toEqual([2412, 2100]);
		expect(accounts.loadCharacterAccount).toHaveBeenCalledWith(KEY, 'Ünï', { viewerId: null });

		accounts.loadCharacterAccount.mockResolvedValue(null);
		const none = (await call(null, CRAWLER, '?gradient')) as typeof data;
		expect(none.pending.gradientScores).toBeNull();
	});

	it('answers 503, not 404, when the database cannot be read', async () => {
		profileData.loadCharacterProfile.mockResolvedValue(null);
		collection.getKnownCharacter.mockRejectedValue(new Error('down'));
		await expect(call(null, CRAWLER)).rejects.toMatchObject({ status: 503 });
	});

	it('answers 404 for a character the database has never seen', async () => {
		profileData.loadCharacterProfile.mockResolvedValue(null);
		await expect(call(null, CRAWLER)).rejects.toMatchObject({ status: 404 });
	});

	it('still lets a person’s page have it fetched', async () => {
		await call();
		expect(profileData.loadCharacterProfile).toHaveBeenCalledWith(KEY, { deferFetch: true });
		expect(collection.sitemapListing).not.toHaveBeenCalled();
	});

	it('fetches nothing for a crawler with the character sitemap turned off', async () => {
		collection.sitemapListing.mockResolvedValue('unknown');
		sitemap.sitemapCharacterLimit.mockReturnValueOnce(0);
		await call(null, CRAWLER);
		expect(profileData.loadCharacterProfile).toHaveBeenCalledWith(KEY, { storedOnly: true });
	});

	it('keeps the once-a-day rule when there is no list to go by', async () => {
		collection.sitemapListing.mockResolvedValue('unknown');
		await call(null, CRAWLER);
		expect(profileData.loadCharacterProfile).toHaveBeenCalledWith(KEY, { freshForMs: 86_400_000 });
	});

	it('answers 404 as before when a listed character does not exist', async () => {
		collection.sitemapListing.mockResolvedValue('listed');
		profileData.loadCharacterProfile.mockResolvedValue(null);
		await expect(call(null, CRAWLER)).rejects.toMatchObject({ status: 404 });
		expect(collection.getKnownCharacter).not.toHaveBeenCalled();
	});
});
