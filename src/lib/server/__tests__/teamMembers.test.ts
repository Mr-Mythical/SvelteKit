import { beforeEach, describe, expect, it, vi } from 'vitest';

const runs = vi.hoisted(() => ({ lookupCharacterRuns: vi.fn() }));
const profiles = vi.hoisted(() => ({ hiddenAmong: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('../characterRuns', () => runs);
vi.mock('$lib/db/publicProfiles', () => profiles);
vi.mock('$lib/db/userDb', () => ({ getUserDb: () => ({}) }));
vi.mock('../logger', () => logger);

import { hiddenTeamKeys, loadTeamMembers } from '../teamMembers';

const ondra = { region: 'eu', realm: 'tarren-mill', name: 'ondra' };
const vesh = { region: 'eu', realm: 'tarren-mill', name: 'vesh' };
const pell = { region: 'us', realm: 'area-52', name: 'pell' };

const found = (name: string, score: number) => ({
	status: 'ok',
	character: { name, className: 'Mage', score, runs: [] }
});

beforeEach(() => {
	vi.clearAllMocks();
	profiles.hiddenAmong.mockResolvedValue(new Set());
	runs.lookupCharacterRuns.mockImplementation(async (_region, _realm, name: string) =>
		found(name[0].toUpperCase() + name.slice(1), 2500)
	);
});

describe('loadTeamMembers', () => {
	it('loads every member in the order given', async () => {
		const team = await loadTeamMembers([ondra, vesh]);
		expect(team.members.map((m) => [m.name, m.score])).toEqual([
			['Ondra', 2500],
			['Vesh', 2500]
		]);
		expect(team).toMatchObject({ missing: [], failed: [] });
	});

	it('reports a character whose page is hidden as missing, without its data', async () => {
		profiles.hiddenAmong.mockResolvedValue(new Set(['eu:tarren-mill:vesh']));
		const team = await loadTeamMembers([ondra, vesh]);
		expect(team.members.map((m) => m.name)).toEqual(['Ondra']);
		expect(team.missing).toEqual(['eu:tarren-mill:vesh']);
		// One query for the whole team.
		expect(profiles.hiddenAmong).toHaveBeenCalledTimes(1);
		expect(profiles.hiddenAmong.mock.calls[0][0]).toEqual([ondra, vesh]);
		// The hidden character is not looked up on Battle.net at all.
		expect(runs.lookupCharacterRuns.mock.calls.map((call) => call[2])).toEqual(['ondra']);
	});

	it('uses a hidden set the caller already has, without asking again', async () => {
		const team = await loadTeamMembers([ondra, vesh], { hidden: new Set(['eu:tarren-mill:vesh']) });
		expect(team.members.map((m) => m.name)).toEqual(['Ondra']);
		expect(team.missing).toEqual(['eu:tarren-mill:vesh']);
		expect(profiles.hiddenAmong).not.toHaveBeenCalled();
	});

	it('tells a failed lookup from a character Battle.net does not have', async () => {
		runs.lookupCharacterRuns.mockImplementation(async (_region, _realm, name: string) =>
			name === 'vesh'
				? { status: 'error' }
				: name === 'pell'
					? { status: 'none' }
					: found('Ondra', 1)
		);
		const team = await loadTeamMembers([ondra, vesh, pell]);
		expect(team.members.map((m) => m.name)).toEqual(['Ondra']);
		expect(team.failed).toEqual(['eu:tarren-mill:vesh']);
		// A failed key is in `missing` too, for readers that only know `missing`.
		expect(team.missing).toEqual(['eu:tarren-mill:vesh', 'us:area-52:pell']);
	});

	it('shows nobody when the hidden check fails: everyone counts as failed', async () => {
		profiles.hiddenAmong.mockRejectedValue(new Error('database down'));
		const team = await loadTeamMembers([ondra, vesh]);
		expect(team.members).toEqual([]);
		expect(team.failed).toEqual(['eu:tarren-mill:ondra', 'eu:tarren-mill:vesh']);
		expect(team.missing).toEqual(team.failed);
		expect(runs.lookupCharacterRuns).not.toHaveBeenCalled();
		expect(logger.logServerError).toHaveBeenCalledWith(
			'teamMembers',
			'hidden check failed',
			expect.any(Error)
		);
	});
});

describe('hiddenTeamKeys', () => {
	it('checks the realm the page is stored under, and answers member keys', async () => {
		profiles.hiddenAmong.mockResolvedValue(new Set(['eu:tarren-mill:vesh']));
		// A realm as the game squashes it is matched under its slug.
		const squashed = { region: 'eu', realm: 'tarrenmill', name: 'vesh' };
		const hidden = await hiddenTeamKeys([squashed]);
		expect(profiles.hiddenAmong.mock.calls[0][0]).toEqual([vesh]);
		expect([...hidden]).toEqual(['eu:tarrenmill:vesh']);
	});

	it('builds the key the hide switch stores, from realm names as players type them', async () => {
		profiles.hiddenAmong.mockResolvedValue(new Set(['eu:tarren-mill:vesh', 'us:malganis:pell']));
		const hidden = await hiddenTeamKeys([
			{ region: 'EU', realm: ' Tarren Mill ', name: 'Vesh ' },
			{ region: 'us', realm: "Mal'Ganis", name: 'Pell' }
		]);
		expect(profiles.hiddenAmong.mock.calls[0][0]).toEqual([
			{ region: 'eu', realm: 'tarren-mill', name: 'vesh' },
			{ region: 'us', realm: 'malganis', name: 'pell' }
		]);
		expect(hidden.size).toBe(2);
	});

	it('skips input that cannot name a page, and asks nothing when none can', async () => {
		const hidden = await hiddenTeamKeys([{ region: 'xx', realm: 'nowhere', name: 'vesh' }]);
		expect(hidden.size).toBe(0);
		expect(profiles.hiddenAmong).not.toHaveBeenCalled();
	});

	it('asks nothing for an empty team', async () => {
		expect((await hiddenTeamKeys([])).size).toBe(0);
		expect(profiles.hiddenAmong).not.toHaveBeenCalled();
	});
});
