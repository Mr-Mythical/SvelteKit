import { beforeEach, describe, expect, it, vi } from 'vitest';

const deps = vi.hoisted(() => ({
	getStoredCharacters: vi.fn(),
	isCharacterHidden: vi.fn(),
	getLinkByUser: vi.fn(),
	getScoreGoalRows: vi.fn(),
	logServerError: vi.fn()
}));
vi.mock('$lib/data/myWow/userCharacters', () => ({
	getStoredCharacters: deps.getStoredCharacters
}));
vi.mock('$lib/db/characterSnapshots', () => ({ isCharacterHidden: deps.isCharacterHidden }));
vi.mock('$lib/db/discordLinks', () => ({ getLinkByUser: deps.getLinkByUser }));
vi.mock('$lib/db/scoreGoals', () => ({ getScoreGoalRows: deps.getScoreGoalRows }));
vi.mock('../logger', () => ({ logServerError: deps.logServerError }));

import { getCharacterViewer, ownsCharacter } from '../characterViewer';
import type { StoredCharacter } from '$lib/data/myWow/userCharacters';

const thrall: StoredCharacter = {
	region: 'eu',
	realmSlug: 'tarren-mill',
	realmName: 'Tarren Mill',
	characterName: 'Thrall',
	level: 90,
	className: 'Mage',
	raceName: null,
	faction: null,
	fetchedAt: new Date()
};

describe('ownsCharacter', () => {
	it('matches the roster case-insensitively', () => {
		expect(ownsCharacter([thrall], { region: 'eu', realm: 'tarren-mill', name: 'thrall' })).toBe(
			true
		);
	});

	it('needs the same region, realm and name', () => {
		expect(ownsCharacter([thrall], { region: 'us', realm: 'tarren-mill', name: 'thrall' })).toBe(
			false
		);
		expect(ownsCharacter([thrall], { region: 'eu', realm: 'draenor', name: 'thrall' })).toBe(false);
		expect(ownsCharacter([], { region: 'eu', realm: 'tarren-mill', name: 'thrall' })).toBe(false);
	});
});

describe('getCharacterViewer', () => {
	const key = { region: 'eu', realm: 'tarren-mill', name: 'thrall' };
	const alt: StoredCharacter = { ...thrall, characterName: 'Ondra', level: 90 };
	const lowAlt: StoredCharacter = { ...thrall, characterName: 'Pell', level: 20 };

	beforeEach(() => {
		vi.clearAllMocks();
		deps.getStoredCharacters.mockResolvedValue([]);
		deps.isCharacterHidden.mockResolvedValue(false);
		deps.getLinkByUser.mockResolvedValue(null);
		deps.getScoreGoalRows.mockResolvedValue([]);
	});

	it('only checks whether the page is hidden for a signed-out visitor', async () => {
		deps.isCharacterHidden.mockResolvedValue(true);
		expect(await getCharacterViewer(null, key)).toEqual({
			signedIn: false,
			owner: false,
			hidden: true,
			goal: null,
			discord: null,
			alts: []
		});
		expect(deps.getStoredCharacters).not.toHaveBeenCalled();
	});

	it('lets the owner see their hidden page and their alts', async () => {
		deps.getStoredCharacters.mockResolvedValue([thrall, alt, lowAlt]);
		deps.isCharacterHidden.mockResolvedValue(true);
		deps.getScoreGoalRows.mockResolvedValue([
			{ id: 7, region: 'eu', realm: 'tarren-mill', characterName: 'thrall', targetScore: 3000 }
		]);
		deps.getLinkByUser.mockResolvedValue({ remindersEnabled: true });
		const viewer = await getCharacterViewer('u1', key);
		expect(viewer).toMatchObject({
			signedIn: true,
			owner: true,
			hidden: true,
			goal: { id: 7, targetScore: 3000 },
			discord: { linked: true, reminders: true }
		});
		// Alts below the level cut are left out, and so is the page's own character.
		expect(viewer.alts.map((a) => a.name)).toEqual(['Ondra']);
	});

	it('tells another signed-in visitor the page is hidden, and shows no alts', async () => {
		deps.getStoredCharacters.mockResolvedValue([alt]);
		deps.isCharacterHidden.mockResolvedValue(true);
		const viewer = await getCharacterViewer('u2', key);
		expect(viewer).toMatchObject({ signedIn: true, owner: false, hidden: true, alts: [] });
		expect(viewer.discord).toEqual({ linked: false, reminders: false });
	});

	it('goes on without the goal and the Discord switch when they cannot be read', async () => {
		deps.getStoredCharacters.mockResolvedValue([thrall]);
		deps.getScoreGoalRows.mockRejectedValue(new Error('goals down'));
		deps.getLinkByUser.mockRejectedValue(new Error('links down'));
		const viewer = await getCharacterViewer('u1', key);
		expect(viewer).toMatchObject({
			signedIn: true,
			owner: true,
			goal: null,
			goalUnknown: true,
			discord: null
		});
		expect(deps.logServerError).toHaveBeenCalledTimes(2);
	});

	it('marks the goal unknown only when the goals could not be read', async () => {
		deps.getStoredCharacters.mockResolvedValue([thrall]);
		deps.getScoreGoalRows.mockResolvedValue([]);
		deps.getLinkByUser.mockResolvedValue(null);
		const viewer = await getCharacterViewer('u1', key);
		expect(viewer.goal).toBeNull();
		expect(viewer.goalUnknown).toBeUndefined();
		expect(viewer.discord).toEqual({ linked: false, reminders: false });
	});

	it('fails closed when the hidden check or the roster cannot be read', async () => {
		deps.isCharacterHidden.mockRejectedValue(new Error('database down'));
		await expect(getCharacterViewer('u1', key)).rejects.toThrow('database down');
		await expect(getCharacterViewer(null, key)).rejects.toThrow('database down');

		deps.isCharacterHidden.mockResolvedValue(false);
		deps.getStoredCharacters.mockRejectedValue(new Error('roster down'));
		await expect(getCharacterViewer('u1', key)).rejects.toThrow('roster down');
	});
});
