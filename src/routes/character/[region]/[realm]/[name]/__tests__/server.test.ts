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
const snapshots = vi.hoisted(() => ({
	getCharacterSnapshot: vi.fn(),
	isCharacterHidden: vi.fn(),
	setCharacterHidden: vi.fn()
}));
vi.mock('$lib/db/characterSnapshots', () => snapshots);
const rosters = vi.hoisted(() => ({ getStoredCharacters: vi.fn() }));
vi.mock('$lib/data/myWow/userCharacters', () => rosters);
// The shared hidden-page rule asks for a client; the queries above are mocked.
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => ({}) }));
const goals = vi.hoisted(() => ({
	deleteScoreGoal: vi.fn(),
	getScoreGoalRows: vi.fn(),
	saveScoreGoal: vi.fn(),
	MAX_GOALS_PER_USER: 20
}));
vi.mock('$lib/db/scoreGoals', () => goals);
const discord = vi.hoisted(() => ({ getLinkByUser: vi.fn(), setReminders: vi.fn() }));
vi.mock('$lib/db/discordLinks', () => discord);

import { DrizzleQueryError } from 'drizzle-orm/errors';
import { actions, load } from '../+page.server';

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

	it('answers 503 with its own message when the viewer lookup fails', async () => {
		viewers.getCharacterViewer.mockRejectedValue(new Error('database down'));
		await expect(call()).rejects.toMatchObject({
			status: 503,
			body: { message: "This page can't be loaded right now. Try again in a minute." }
		});
		expect(profileData.loadCharacterProfile).not.toHaveBeenCalled();
		expect(logger.logServerError).toHaveBeenCalledWith(
			'character',
			'viewer lookup failed',
			expect.any(Error)
		);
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

describe('the character page, when the profile cannot be loaded', () => {
	it('blames Battle.net when the fetch fails', async () => {
		profileData.loadCharacterProfile.mockRejectedValue(
			new Error('Battle.net Mythic+ lookup failed')
		);
		await expect(call()).rejects.toMatchObject({
			status: 502,
			body: { message: expect.stringContaining('Battle.net') }
		});
	});

	it('blames neither Battle.net nor the character when the database fails', async () => {
		profileData.loadCharacterProfile.mockRejectedValue(
			new DrizzleQueryError('select 1', [], new Error('connection refused'))
		);
		await expect(call()).rejects.toMatchObject({
			status: 503,
			body: { message: "This page can't be loaded right now. Try again in a minute." }
		});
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

type ActionName = keyof typeof actions;

/** Posts a form to one of the page's actions, signed in as `userId` (or signed out). */
function act(name: ActionName, userId: string | null, form: Record<string, string> = {}) {
	const body = new FormData();
	for (const [k, v] of Object.entries(form)) body.set(k, v);
	const url = new URL(`https://mrmythical.com/character/eu/tarren-mill/ünï?/${name}`);
	const action = actions[name] as (event: unknown) => Promise<unknown>;
	return action({
		params: { region: 'eu', realm: 'tarren-mill', name: 'ünï' },
		url,
		request: new Request(url, { method: 'POST', body }),
		locals: { auth: async () => (userId ? { user: { id: userId } } : null) }
	});
}

const STORED = { score: 2900, data: { armory: { characterClass: 'Druid' } } };
const OWN_ROSTER = [{ region: 'eu', realmSlug: 'tarren-mill', characterName: 'Ünï' }];

describe('the character page actions', () => {
	beforeEach(() => {
		snapshots.isCharacterHidden.mockResolvedValue(false);
		snapshots.getCharacterSnapshot.mockResolvedValue(STORED);
		goals.saveScoreGoal.mockResolvedValue('saved');
		goals.getScoreGoalRows.mockResolvedValue([]);
		rosters.getStoredCharacters.mockResolvedValue([]);
		viewers.ownsCharacter.mockImplementation(
			(stored: typeof OWN_ROSTER) => stored.length > 0 && stored === OWN_ROSTER
		);
	});

	describe('setGoal', () => {
		it('asks a signed-out visitor to sign in', async () => {
			expect(await act('setGoal', null, { target: '3000' })).toMatchObject({ status: 401 });
			expect(goals.saveScoreGoal).not.toHaveBeenCalled();
		});

		it('refuses targets out of range or not whole', async () => {
			for (const target of ['0', '5001', '2500.5', 'abc', '']) {
				expect(await act('setGoal', 'u1', { target })).toMatchObject({ status: 400 });
			}
			expect(goals.saveScoreGoal).not.toHaveBeenCalled();
		});

		it('accepts the same range as the calculator', async () => {
			expect(await act('setGoal', 'u1', { target: '50' })).toEqual({ goalSaved: 50 });
			expect(await act('setGoal', 'u1', { target: '5000' })).toEqual({ goalSaved: 5000 });
		});

		it('saves the goal with the stored class and score', async () => {
			expect(await act('setGoal', 'u1', { target: '3000' })).toEqual({ goalSaved: 3000 });
			expect(goals.saveScoreGoal).toHaveBeenCalledWith('u1', {
				region: 'eu',
				realm: 'tarren-mill',
				characterName: 'ünï',
				className: 'Druid',
				targetScore: 3000,
				currentScore: 2900
			});
		});

		it('answers 404 without a stored copy', async () => {
			snapshots.getCharacterSnapshot.mockResolvedValue(null);
			expect(await act('setGoal', 'u1', { target: '3000' })).toMatchObject({ status: 404 });
		});

		it('names the goal limit from its constant', async () => {
			goals.saveScoreGoal.mockResolvedValue('limit-reached');
			expect(await act('setGoal', 'u1', { target: '3000' })).toMatchObject({
				status: 409,
				data: { message: 'You already track 20 goals. Remove one on the calculator.' }
			});
		});

		it('refuses a goal on a hidden character to anyone but its owner', async () => {
			snapshots.isCharacterHidden.mockResolvedValue(true);
			expect(await act('setGoal', 'u1', { target: '3000' })).toMatchObject({ status: 404 });
			expect(goals.saveScoreGoal).not.toHaveBeenCalled();

			rosters.getStoredCharacters.mockResolvedValue(OWN_ROSTER);
			expect(await act('setGoal', 'u1', { target: '3000' })).toEqual({ goalSaved: 3000 });
		});

		it('answers a database failure with a message, not the error page', async () => {
			goals.saveScoreGoal.mockRejectedValue(new Error('database down'));
			expect(await act('setGoal', 'u1', { target: '3000' })).toMatchObject({
				status: 503,
				data: { message: "That didn't save. Try again in a minute." }
			});
			expect(logger.logServerError).toHaveBeenCalledWith(
				'character',
				'setGoal failed',
				expect.any(Error)
			);
		});
	});

	describe('removeGoal', () => {
		it('deletes only the goal for this character', async () => {
			goals.getScoreGoalRows.mockResolvedValue([
				{ id: 1, region: 'eu', realm: 'tarren-mill', characterName: 'someone-else' },
				{ id: 2, region: 'eu', realm: 'tarren-mill', characterName: 'ünï' },
				{ id: 3, region: 'us', realm: 'tarren-mill', characterName: 'ünï' }
			]);
			expect(await act('removeGoal', 'u1')).toEqual({ goalRemoved: true });
			expect(goals.deleteScoreGoal).toHaveBeenCalledTimes(1);
			expect(goals.deleteScoreGoal).toHaveBeenCalledWith('u1', 2);
		});

		it('asks a signed-out visitor to sign in', async () => {
			expect(await act('removeGoal', null)).toMatchObject({ status: 401 });
		});

		it('answers a database failure with a message', async () => {
			goals.getScoreGoalRows.mockRejectedValue(new Error('database down'));
			expect(await act('removeGoal', 'u1')).toMatchObject({ status: 503 });
		});
	});

	describe('setHidden', () => {
		it('asks a signed-out visitor to sign in', async () => {
			expect(await act('setHidden', null, { hidden: '1' })).toMatchObject({ status: 401 });
			expect(snapshots.setCharacterHidden).not.toHaveBeenCalled();
		});

		it('lets only the owner hide the page', async () => {
			expect(await act('setHidden', 'u1', { hidden: '1' })).toMatchObject({ status: 403 });
			expect(snapshots.setCharacterHidden).not.toHaveBeenCalled();

			rosters.getStoredCharacters.mockResolvedValue(OWN_ROSTER);
			expect(await act('setHidden', 'u1', { hidden: '1' })).toEqual({ hidden: true });
			expect(snapshots.setCharacterHidden).toHaveBeenCalledWith(KEY, 'u1', true);
		});

		it('answers a database failure with a message, so the owner knows it did not save', async () => {
			rosters.getStoredCharacters.mockRejectedValue(new Error('database down'));
			expect(await act('setHidden', 'u1', { hidden: '1' })).toMatchObject({
				status: 503,
				data: { message: "That didn't save. Try again in a minute." }
			});
		});
	});

	describe('reminders', () => {
		it('needs a Discord link', async () => {
			discord.getLinkByUser.mockResolvedValue(null);
			expect(await act('reminders', 'u1', { enabled: '1' })).toMatchObject({ status: 400 });
		});

		it('turns reminders on for the linked Discord user', async () => {
			discord.getLinkByUser.mockResolvedValue({ discordUserId: 'd1' });
			expect(await act('reminders', 'u1', { enabled: '1' })).toEqual({ reminders: true });
			expect(discord.setReminders).toHaveBeenCalledWith('d1', true);
		});

		it('answers a database failure with a message', async () => {
			discord.getLinkByUser.mockRejectedValue(new Error('database down'));
			expect(await act('reminders', 'u1', { enabled: '1' })).toMatchObject({ status: 503 });
		});
	});

	describe('refresh', () => {
		it('fetches the character', async () => {
			profileData.loadCharacterProfile.mockResolvedValue({ stale: false });
			expect(await act('refresh', null)).toEqual({ refreshed: true });
			expect(profileData.loadCharacterProfile).toHaveBeenCalledWith(KEY, { refresh: true });
		});

		it('fetches nothing for a hidden character unless its owner asks', async () => {
			snapshots.isCharacterHidden.mockResolvedValue(true);
			expect(await act('refresh', null)).toMatchObject({ status: 404 });
			expect(await act('refresh', 'u1')).toMatchObject({ status: 404 });
			expect(profileData.loadCharacterProfile).not.toHaveBeenCalled();

			rosters.getStoredCharacters.mockResolvedValue(OWN_ROSTER);
			profileData.loadCharacterProfile.mockResolvedValue({ stale: false });
			expect(await act('refresh', 'u1')).toEqual({ refreshed: true });
		});

		it('says the character is gone when Battle.net has no such character', async () => {
			profileData.loadCharacterProfile.mockResolvedValue(null);
			expect(await act('refresh', null)).toMatchObject({
				status: 404,
				data: { message: expect.stringContaining('No character by that name') }
			});
		});
	});
});
