import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scoreFormula } from '$lib/calculations/keystoneCalculations';
import { dungeons } from '$lib/types/dungeons';

const db = vi.hoisted(() => ({
	createLinkCode: vi.fn(),
	getLinkByDiscordUser: vi.fn(),
	setReminders: vi.fn(),
	unlinkDiscordUser: vi.fn()
}));
const runs = vi.hoisted(() => ({ fetchCharacterRuns: vi.fn() }));
const digest = vi.hoisted(() => ({ buildGoalDigest: vi.fn() }));

const guildPosts = vi.hoisted(() => ({
	MAX_POSTS_PER_SERVER: 5,
	setGuildPost: vi.fn(),
	removeGuildPost: vi.fn()
}));
const guildService = vi.hoisted(() => ({ loadGuild: vi.fn() }));
const guildsDb = vi.hoisted(() => ({ getGuild: vi.fn() }));
const teamsDb = vi.hoisted(() => ({ getSavedTeam: vi.fn() }));

vi.mock('$lib/db/discordLinks', () => db);
vi.mock('$lib/db/discordGuildPosts', () => guildPosts);
vi.mock('$lib/server/guildService', () => guildService);
vi.mock('$lib/db/guilds', () => guildsDb);
vi.mock('$lib/db/savedTeams', () => teamsDb);
vi.mock('../digest', () => digest);
vi.mock('$lib/server/characterRuns', async (original) => ({
	...(await original<typeof import('$lib/server/characterRuns')>()),
	fetchCharacterRuns: runs.fetchCharacterRuns
}));

import { canManageServer, handleCommand, type CommandResult, type Interaction } from '../handlers';

const user = { id: '42', username: 'tester' };

function command(name: string, options: Record<string, string | number | boolean> = {}) {
	return {
		type: 2,
		token: 'tok',
		member: { user },
		data: { name, options: Object.entries(options).map(([n, value]) => ({ name: n, value })) }
	} satisfies Interaction;
}

async function reply(result: CommandResult | null) {
	if (!result) throw new Error('no result');
	return result.kind === 'message' ? result.message : result.run();
}

beforeEach(() => vi.clearAllMocks());

describe('/score', () => {
	it('answers at once and publicly', () => {
		const result = handleCommand(command('score', { target: 3000 }));
		expect(result?.kind).toBe('message');
		if (result?.kind !== 'message') return;
		expect(result.message.flags).toBeUndefined();
		expect(result.message.content).toContain('**3000** score');
	});

	it('rejects out-of-range targets privately', () => {
		const result = handleCommand(command('score', { target: 9999 }));
		expect(result?.kind === 'message' && result.message.flags).toBe(64);
	});
});

describe('/plan', () => {
	const args = { character: 'Thrall', realm: 'Tarren Mill', region: 'eu', target: 3000 };

	it('plans the remaining gap from the character runs', async () => {
		const best = dungeons.map((d) => ({
			dungeon: d.value,
			mythic_level: 12,
			num_keystone_upgrades: 1,
			score: scoreFormula(12, 1)
		}));
		runs.fetchCharacterRuns.mockResolvedValue({
			name: 'Thrall',
			className: 'Shaman',
			score: 2960,
			runs: best
		});
		const result = handleCommand(command('plan', args));
		expect(result?.kind).toBe('deferred');
		const message = await reply(result);
		expect(runs.fetchCharacterRuns).toHaveBeenCalledWith('eu', 'Tarren Mill', 'Thrall');
		expect(message.content).toContain('2960 → 3000 (40 to go)');
		expect(message.content).toContain('Keys to time: **+13**');
		expect(message.content).toContain('realm=tarren-mill');
	});

	it('explains when the character is not found', async () => {
		runs.fetchCharacterRuns.mockResolvedValue(null);
		const message = await reply(handleCommand(command('plan', args)));
		expect(message.content).toContain('Could not find Thrall');
	});

	it('never echoes mentions from user input', async () => {
		runs.fetchCharacterRuns.mockResolvedValue(null);
		const message = await reply(
			handleCommand(command('plan', { ...args, character: '@everyone', realm: '<@&1>' }))
		);
		expect(message.content).not.toContain('@');
	});
});

describe('linked commands', () => {
	it('/goals asks unlinked users to link', async () => {
		db.getLinkByDiscordUser.mockResolvedValue(null);
		const result = handleCommand(command('goals'));
		expect(result?.kind === 'deferred' && result.ephemeral).toBe(true);
		expect((await reply(result)).content).toContain('/link');
		expect(digest.buildGoalDigest).not.toHaveBeenCalled();
	});

	it('/goals shows the digest for the linked site account', async () => {
		db.getLinkByDiscordUser.mockResolvedValue({ userId: 'u1', discordUserId: '42' });
		digest.buildGoalDigest.mockResolvedValue([
			{
				characterName: 'thrall',
				realm: 'tarren-mill',
				region: 'eu',
				score: 2812,
				targetScore: 3000,
				gain: null,
				gainLabel: 'this week',
				plan: null
			}
		]);
		const message = await reply(handleCommand(command('goals')));
		expect(digest.buildGoalDigest).toHaveBeenCalledWith('u1', { compare: 'this-week' });
		expect(message.content).toContain('**Thrall**');
	});

	it('/link returns a one-time URL for the invoking user', async () => {
		db.createLinkCode.mockResolvedValue('abc123');
		const message = await reply(handleCommand(command('link')));
		expect(db.createLinkCode).toHaveBeenCalledWith('42', 'tester');
		expect(message.content).toContain('/discord/link?link=abc123');
	});

	it('/remind and /unlink act on the invoking Discord user', async () => {
		db.setReminders.mockResolvedValue(true);
		db.unlinkDiscordUser.mockResolvedValue(true);
		expect((await reply(handleCommand(command('remind', { enabled: false })))).content).toContain(
			'off'
		);
		expect(db.setReminders).toHaveBeenCalledWith('42', false);
		await reply(handleCommand(command('unlink')));
		expect(db.unlinkDiscordUser).toHaveBeenCalledWith('42');
	});
});

it('returns null for unknown commands', () => {
	expect(handleCommand(command('nope'))).toBeNull();
});

describe('canManageServer', () => {
	it('reads Manage Server or Administrator from the bit set', () => {
		expect(canManageServer('32')).toBe(true);
		expect(canManageServer('8')).toBe(true);
		// Every permission, past 32 bits.
		expect(canManageServer('2251799813685247')).toBe(true);
		expect(canManageServer('2048')).toBe(false);
		expect(canManageServer('0')).toBe(false);
		expect(canManageServer(undefined)).toBe(false);
		expect(canManageServer('32; drop')).toBe(false);
	});
});

describe('/guild-post', () => {
	const args = { guild: 'Pugs Anonymous', realm: 'Tarren Mill', region: 'eu' };
	const key = { region: 'eu', realm: 'tarren-mill', slug: 'pugs-anonymous' };
	const stored = { ...key, name: 'Pugs Anonymous', realmName: 'Tarren Mill' };

	function guildPost(
		sub: 'set' | 'stop',
		options: Record<string, string> = {},
		permissions = '32'
	): Interaction {
		return {
			type: 2,
			token: 'tok',
			guild_id: 'server-1',
			channel_id: 'channel-1',
			member: { user, permissions },
			data: {
				name: 'guild-post',
				options: [
					{
						name: sub,
						type: 1,
						options: Object.entries(options).map(([n, value]) => ({ name: n, type: 3, value }))
					}
				]
			}
		};
	}

	it('needs a server channel and the Manage Server permission', () => {
		const dm = handleCommand({ ...guildPost('set', args), guild_id: undefined });
		expect(dm?.kind === 'message' && dm.message.content).toContain('server channel');
		const member = handleCommand(guildPost('set', args, '2048'));
		expect(member?.kind === 'message' && member.message.flags).toBe(64);
		expect(guildService.loadGuild).not.toHaveBeenCalled();
	});

	it('looks the guild up and saves the channel', async () => {
		guildService.loadGuild.mockResolvedValue({ kind: 'ok', guild: stored, stale: false });
		guildPosts.setGuildPost.mockResolvedValue('saved');
		const result = handleCommand(guildPost('set', args));
		expect(result?.kind === 'deferred' && result.ephemeral).toBe(false);
		const message = await reply(result);
		expect(guildService.loadGuild).toHaveBeenCalledWith(key);
		expect(guildPosts.setGuildPost).toHaveBeenCalledWith(
			{ channelId: 'channel-1', discordGuildId: 'server-1', key, createdBy: '42' },
			expect.any(Date)
		);
		expect(message.content).toContain('**Pugs Anonymous** (Tarren Mill EU)');
		expect(message.content).toContain('/guild/eu/tarren-mill/pugs-anonymous>');
	});

	it('follows a guild Battle.net knows by another slug', async () => {
		guildService.loadGuild
			.mockResolvedValueOnce({ kind: 'moved', key })
			.mockResolvedValueOnce({ kind: 'ok', guild: stored, stale: false });
		guildPosts.setGuildPost.mockResolvedValue('saved');
		await reply(handleCommand(guildPost('set', { ...args, guild: "Pugs' Anonymous" })));
		expect(guildService.loadGuild).toHaveBeenLastCalledWith(key);
		expect(guildPosts.setGuildPost).toHaveBeenCalled();
	});

	it('explains a missing guild, an outage and a full server', async () => {
		guildService.loadGuild.mockResolvedValueOnce({ kind: 'missing' });
		expect((await reply(handleCommand(guildPost('set', args)))).content).toContain(
			'Could not find Pugs Anonymous'
		);
		guildService.loadGuild.mockRejectedValueOnce(new Error('503'));
		expect((await reply(handleCommand(guildPost('set', args)))).content).toContain(
			'not responding'
		);
		guildService.loadGuild.mockResolvedValueOnce({ kind: 'ok', guild: stored, stale: false });
		guildPosts.setGuildPost.mockResolvedValueOnce('limit-reached');
		expect((await reply(handleCommand(guildPost('set', args)))).content).toContain('already has 5');
	});

	it('stops a channel', async () => {
		guildPosts.removeGuildPost.mockResolvedValueOnce({ channelId: 'channel-1', key });
		guildsDb.getGuild.mockResolvedValueOnce(stored);
		const result = handleCommand(guildPost('stop'));
		expect(result?.kind === 'deferred' && result.ephemeral).toBe(true);
		expect((await reply(result)).content).toContain('weekly leaderboard of Pugs Anonymous');
		guildPosts.removeGuildPost.mockResolvedValueOnce(null);
		expect((await reply(handleCommand(guildPost('stop')))).content).toContain('has no weekly');
	});
});

describe('/team', () => {
	const saved = {
		code: 'k7m2qp',
		userId: 'u1',
		name: 'Tuesday crew',
		members: ['eu:tarren-mill:thrall', 'eu:tarren-mill:jaina'],
		level: null as number | null,
		createdAt: new Date(),
		updatedAt: new Date()
	};
	const runsAt = (level: number) =>
		dungeons.map((d) => ({
			dungeon: d.value,
			mythic_level: level,
			num_keystone_upgrades: 1,
			score: scoreFormula(level, 1)
		}));
	const found = (name: string, level = 12) => ({
		name,
		className: 'Mage',
		score: 3000,
		runs: runsAt(level)
	});

	it('asks privately for a code when the input is not one', () => {
		const result = handleCommand(command('team', { code: 'not a code' }));
		expect(result?.kind === 'message' && result.message.flags).toBe(64);
		expect(teamsDb.getSavedTeam).not.toHaveBeenCalled();
	});

	it("posts the key that gives the group the most score, at the group's suggested level", async () => {
		teamsDb.getSavedTeam.mockResolvedValue(saved);
		runs.fetchCharacterRuns.mockImplementation(async (_r: string, _realm: string, name: string) =>
			found(name.charAt(0).toUpperCase() + name.slice(1))
		);
		const result = handleCommand(command('team', { code: 'https://mrmythical.com/t/K7M2QP' }));
		expect(result?.kind === 'deferred' && result.ephemeral).toBe(false);
		const message = await reply(result);
		expect(teamsDb.getSavedTeam).toHaveBeenCalledWith('k7m2qp');
		expect(message.content).toContain(
			"**Tuesday crew** · best keys at **+13** (suggested from the group's runs)"
		);
		expect(message.content).toMatch(/Run \*\*.+\*\* first: \*\*\+\d+\*\* score across 2 players\./);
		expect(message.content).toContain('Team: Thrall 3,000 · Jaina 3,000');
		expect(message.content).toContain('Full plan: <https://mrmythical.com/t/k7m2qp>');
	});

	it("uses the level the team's owner picked, and names characters it could not find", async () => {
		teamsDb.getSavedTeam.mockResolvedValue({ ...saved, level: 15 });
		runs.fetchCharacterRuns.mockImplementation(async (_r: string, _realm: string, name: string) =>
			name === 'jaina' ? null : found('Thrall')
		);
		const message = await reply(handleCommand(command('team', { code: 'k7m2qp' })));
		expect(message.content).toContain('best keys at **+15**\n');
		expect(message.content).toContain('Not found right now: Jaina');
	});

	it('explains an unknown code and a lookup outage', async () => {
		teamsDb.getSavedTeam.mockResolvedValueOnce(null);
		expect((await reply(handleCommand(command('team', { code: 'k7m2qp' })))).content).toContain(
			'No saved team has the code `k7m2qp`'
		);
		teamsDb.getSavedTeam.mockResolvedValueOnce(saved);
		runs.fetchCharacterRuns.mockResolvedValue(null);
		expect((await reply(handleCommand(command('team', { code: 'k7m2qp' })))).content).toContain(
			'Could not look up anyone on **Tuesday crew**'
		);
	});
});
