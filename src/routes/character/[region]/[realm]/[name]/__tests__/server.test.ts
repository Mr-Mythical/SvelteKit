import { beforeEach, describe, expect, it, vi } from 'vitest';

const profileData = vi.hoisted(() => ({
	characterKeyFrom: (region: string, realm: string, name: string) => ({
		region: region.toLowerCase(),
		realm: realm.toLowerCase(),
		name: name.toLowerCase()
	}),
	loadCharacterProfile: vi.fn(),
	REFRESH_AFTER_MS: 300_000
}));
const viewers = vi.hoisted(() => ({ getCharacterViewer: vi.fn(), ownsCharacter: vi.fn() }));
const community = vi.hoisted(() => ({ loadCharacterCommunity: vi.fn() }));
const season = vi.hoisted(() => ({ getRegionTitle: vi.fn() }));
const badges = vi.hoisted(() => ({ hasSupporterBadge: vi.fn() }));
const accounts = vi.hoisted(() => ({ loadCharacterAccount: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('$lib/server/characterProfile', () => profileData);
vi.mock('$lib/server/characterViewer', () => viewers);
vi.mock('$lib/server/characterCommunity', () => community);
vi.mock('$lib/server/raiderioSeason', () => season);
vi.mock('$lib/server/supporterBadges', () => badges);
vi.mock('$lib/server/publicProfile', () => accounts);
vi.mock('$lib/server/logger', () => logger);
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

function call(session: unknown = null) {
	const path = '/character/eu/tarren-mill/ünï';
	return load({
		params: { region: 'eu', realm: 'tarren-mill', name: 'ünï' },
		url: new URL(`https://mrmythical.com${path}`),
		platform: undefined,
		parent: async () => ({ session })
	} as unknown as Event) as Promise<Record<string, unknown>>;
}

beforeEach(() => {
	vi.clearAllMocks();
	viewers.getCharacterViewer.mockResolvedValue(viewer());
	profileData.loadCharacterProfile.mockResolvedValue({
		stale: false,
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
