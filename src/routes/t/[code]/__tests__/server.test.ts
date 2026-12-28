import { beforeEach, describe, expect, it, vi } from 'vitest';

const saved = vi.hoisted(() => ({ getSavedTeam: vi.fn() }));
const members = vi.hoisted(() => ({ hiddenTeamKeys: vi.fn() }));
const logger = vi.hoisted(() => ({ logServerError: vi.fn() }));

vi.mock('$lib/server/privateEnv', () => ({ env: {} }));
vi.mock('$lib/db/savedTeams', () => saved);
vi.mock('$lib/server/teamMembers', () => members);
vi.mock('$lib/server/logger', () => logger);
vi.mock('$lib/server/discord/api', () => ({ discordInstallUrl: () => null }));

import { load } from '../+page.server';

// Made-up characters. The second one's owner hid its page.
const SHOWN = 'eu:tarren-mill:brannoak';
const HIDDEN = 'eu:tarren-mill:quillwhisk';

const team = {
	code: 'k7m2qp',
	userId: 'owner-1',
	name: 'Tuesday keys',
	members: [SHOWN, HIDDEN],
	level: null,
	createdAt: new Date('2026-12-01T10:00:00Z'),
	updatedAt: new Date('2026-12-01T10:00:00Z')
};

type LoadResult = { team: { members: string[] }; owner: boolean };

const loadAs = (userId?: string) =>
	load({
		params: { code: 'k7m2qp' },
		parent: async () => ({ session: userId ? { user: { id: userId } } : null }),
		depends: vi.fn()
	} as unknown as Parameters<typeof load>[0]) as Promise<LoadResult>;

beforeEach(() => {
	vi.clearAllMocks();
	saved.getSavedTeam.mockResolvedValue(team);
	members.hiddenTeamKeys.mockResolvedValue(new Set([HIDDEN]));
});

describe('GET /t/<code>', () => {
	it('leaves a hidden character out of what a visitor gets', async () => {
		const data = await loadAs();
		expect(data.owner).toBe(false);
		expect(data.team.members).toEqual([SHOWN]);
		// The name appears nowhere in the data the page builds its title,
		// description and planner from.
		expect(JSON.stringify(data)).not.toContain('quillwhisk');
		expect(members.hiddenTeamKeys).toHaveBeenCalledWith([
			{ region: 'eu', realm: 'tarren-mill', name: 'brannoak' },
			{ region: 'eu', realm: 'tarren-mill', name: 'quillwhisk' }
		]);
	});

	it('leaves it out for a signed-in visitor who does not own the team', async () => {
		const data = await loadAs('someone-else');
		expect(data.owner).toBe(false);
		expect(data.team.members).toEqual([SHOWN]);
	});

	it('shows the owner the whole team, without checking', async () => {
		const data = await loadAs('owner-1');
		expect(data.owner).toBe(true);
		expect(data.team.members).toEqual([SHOWN, HIDDEN]);
		expect(members.hiddenTeamKeys).not.toHaveBeenCalled();
	});

	it('matches a stored key in other letter case', async () => {
		saved.getSavedTeam.mockResolvedValue({
			...team,
			members: [SHOWN, 'EU:Tarren-Mill:Quillwhisk']
		});
		const data = await loadAs();
		expect(data.team.members).toEqual([SHOWN]);
	});

	it('shows nobody when the hidden check fails', async () => {
		members.hiddenTeamKeys.mockRejectedValue(new Error('database down'));
		const data = await loadAs();
		expect(data.team.members).toEqual([]);
		expect(JSON.stringify(data)).not.toContain('brannoak');
		expect(logger.logServerError).toHaveBeenCalledWith(
			't/[code]',
			'hidden check failed',
			expect.any(Error)
		);
	});
});
