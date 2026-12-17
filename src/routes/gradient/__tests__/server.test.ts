import { beforeEach, describe, expect, it, vi } from 'vitest';

const accountScores = vi.hoisted(() => ({ loadAccountScores: vi.fn() }));
const accounts = vi.hoisted(() => ({ loadOwnProfile: vi.fn() }));
const leaderboards = vi.hoisted(() => ({ loadGradientLeaderboard: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));
const seasons = vi.hoisted(() => ({ getScoreTiersWithin: vi.fn() }));

vi.mock('$lib/server/accountScores', () => accountScores);
vi.mock('$lib/server/account', () => accounts);
vi.mock('$lib/server/gradientLeaderboard', () => leaderboards);
vi.mock('$lib/server/logger', () => logger);
vi.mock('$lib/server/raiderioSeason', () => seasons);

import { load as pageLoad } from '../+page.server';
import { load as layoutLoad } from '../+layout.server';

type PageEvent = Parameters<typeof pageLoad>[0];
type LayoutEvent = Parameters<typeof layoutLoad>[0];

const SESSION = { user: { id: 'u1' } };
const ACCOUNT = { characters: [], due: 0, unchecked: 0, checkedAt: null };
const BOARD = { entries: [], builtAt: new Date('2026-12-01T00:00:00Z') };

function pageEvent(isDataRequest: boolean, session: unknown = SESSION) {
	const parent = vi.fn(async () => ({ session, scoreTiers: null }));
	const auth = vi.fn(async () => session);
	const event = {
		url: new URL('https://mrmythical.com/gradient?scores=3250,2900'),
		depends: vi.fn(),
		isDataRequest,
		parent,
		locals: { auth }
	} as unknown as PageEvent;
	return { event, parent, auth };
}

beforeEach(() => {
	vi.clearAllMocks();
	accountScores.loadAccountScores.mockResolvedValue(ACCOUNT);
	accounts.loadOwnProfile.mockResolvedValue({ public: true, main: null });
	leaderboards.loadGradientLeaderboard.mockResolvedValue(BOARD);
	seasons.getScoreTiersWithin.mockResolvedValue(null);
});

describe('the Gradient Grinder page load', () => {
	it('loads the account and the link, and never the leaderboard', async () => {
		const { event } = pageEvent(false);
		expect(await pageLoad(event)).toEqual({
			account: ACCOUNT,
			loadFailed: false,
			linked: '3250, 2900',
			profile: { public: true, main: null }
		});
		expect(leaderboards.loadGradientLeaderboard).not.toHaveBeenCalled();
	});

	it('takes the session from the layouts on a full page load', async () => {
		const { event, parent, auth } = pageEvent(false);
		await pageLoad(event);
		expect(parent).toHaveBeenCalled();
		expect(auth).not.toHaveBeenCalled();
	});

	it('reads the session itself when the page reloads its data, so the layouts do not run again', async () => {
		const { event, parent, auth } = pageEvent(true);
		await pageLoad(event);
		expect(parent).not.toHaveBeenCalled();
		expect(auth).toHaveBeenCalledTimes(1);
		expect(accountScores.loadAccountScores).toHaveBeenCalledWith('u1');
	});

	it('loads no account when signed out', async () => {
		const { event } = pageEvent(true, null);
		expect(await pageLoad(event)).toMatchObject({ account: null, profile: null });
		expect(accountScores.loadAccountScores).not.toHaveBeenCalled();
	});
});

describe('the Gradient Grinder layout load', () => {
	it('loads the leaderboard with the viewer marked', async () => {
		const event = {
			parent: async () => ({ session: SESSION, scoreTiers: null }),
			isDataRequest: false,
			locals: {},
			platform: undefined
		} as unknown as LayoutEvent;
		expect(await layoutLoad(event)).toEqual({ leaderboard: BOARD });
		expect(leaderboards.loadGradientLeaderboard).toHaveBeenCalledWith(
			expect.objectContaining({ bar: null, viewerId: 'u1' })
		);
		expect(seasons.getScoreTiersWithin).not.toHaveBeenCalled();
	});

	it('does not run the root layout on a data request', async () => {
		const parent = vi.fn(async () => ({ session: SESSION, scoreTiers: null }));
		const auth = vi.fn(async () => SESSION);
		const event = {
			parent,
			isDataRequest: true,
			locals: { auth },
			platform: undefined
		} as unknown as LayoutEvent;
		expect(await layoutLoad(event)).toEqual({ leaderboard: BOARD });
		expect(parent).not.toHaveBeenCalled();
		expect(auth).toHaveBeenCalledTimes(1);
		expect(seasons.getScoreTiersWithin).toHaveBeenCalledTimes(1);
		expect(leaderboards.loadGradientLeaderboard).toHaveBeenCalledWith(
			expect.objectContaining({ viewerId: 'u1' })
		);
	});
});

describe('moving to the Gradient Grinder from another page', () => {
	it('looks the session up once for the layout and the page together', async () => {
		const parent = vi.fn(async () => ({ session: SESSION, scoreTiers: null }));
		const lookup = vi.fn(async () => SESSION);
		// One request: SvelteKit hands every load the same locals, whose auth()
		// hooks.server.ts (shareSessionLookup) has made one shared lookup.
		let pending: Promise<typeof SESSION> | undefined;
		const locals = { auth: () => (pending ??= lookup()) };
		const common = { parent, isDataRequest: true, locals, platform: undefined };
		await Promise.all([
			layoutLoad(common as unknown as LayoutEvent),
			pageLoad({
				...common,
				url: new URL('https://mrmythical.com/gradient'),
				depends: vi.fn()
			} as unknown as PageEvent)
		]);
		expect(parent).not.toHaveBeenCalled();
		expect(lookup).toHaveBeenCalledTimes(1);
		expect(accountScores.loadAccountScores).toHaveBeenCalledWith('u1');
	});
});
