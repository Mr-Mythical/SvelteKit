import { beforeEach, describe, expect, it, vi } from 'vitest';

const guildsDb = vi.hoisted(() => ({
	GUILD_MIN_LEVEL: 80,
	getGuild: vi.fn(),
	getGuildMemberRows: vi.fn()
}));
const view = vi.hoisted(() => ({ buildGuildView: vi.fn() }));

vi.mock('$lib/db/guilds', () => guildsDb);
vi.mock('$lib/server/guildService', () => ({ MEMBER_FRESH_MS: 1000, RETRY_AFTER_MS: 500 }));
vi.mock('$lib/calculations/guildView', async (original) => ({
	...(await original<typeof import('$lib/calculations/guildView')>()),
	buildGuildView: view.buildGuildView
}));

import { buildGuildWeekly } from '../guildPost';

const key = { region: 'eu', realm: 'tarren-mill', slug: 'lantern-circle' };
const weekStart = new Date('2026-12-09T04:00:00Z');
const lastWeek = new Date('2026-12-02T04:00:00Z');
const now = new Date('2026-12-09T10:00:00Z');

beforeEach(() => {
	vi.clearAllMocks();
	guildsDb.getGuild.mockResolvedValue({ name: 'Lantern Circle', realmName: 'Tarren Mill' });
	guildsDb.getGuildMemberRows.mockResolvedValue([]);
	view.buildGuildView.mockReturnValue({
		gainers: [{ displayName: 'Mossbeard', weekGain: 41.2, score: 2900 }],
		leaderboard: [{ displayName: 'Mossbeard', score: 2900 }]
	});
});

describe('buildGuildWeekly', () => {
	it('reports the week before the one that just started', async () => {
		const message = await buildGuildWeekly(key, weekStart, now);
		expect(guildsDb.getGuildMemberRows).toHaveBeenCalledWith(key, lastWeek);
		expect(view.buildGuildView).toHaveBeenCalledWith(
			'eu',
			[],
			expect.objectContaining({ now, weekStart: lastWeek, minLevel: 80, maxGainers: 5 })
		);
		expect(message?.content).toContain('Mythic+ week of 2 Dec');
		expect(message?.content).toContain('1. Mossbeard **+41** (2,900)');
		expect(message?.content).toContain('/guild/eu/tarren-mill/lantern-circle>');
	});

	it('shows at most ten top scores', async () => {
		view.buildGuildView.mockReturnValue({
			gainers: [],
			leaderboard: Array.from({ length: 15 }, (_, i) => ({
				displayName: `Member${i + 1}`,
				score: 3000 - i
			}))
		});
		const message = await buildGuildWeekly(key, weekStart, now);
		expect(message?.content).toContain('10. Member10');
		expect(message?.content).not.toContain('Member11');
	});

	it('is null for a guild that is not stored', async () => {
		guildsDb.getGuild.mockResolvedValue(null);
		expect(await buildGuildWeekly(key, weekStart, now)).toBeNull();
		expect(guildsDb.getGuildMemberRows).not.toHaveBeenCalled();
	});
});
