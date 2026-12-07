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

vi.mock('$lib/db/discordLinks', () => db);
vi.mock('../digest', () => digest);
vi.mock('$lib/server/characterRuns', async (original) => ({
	...(await original<typeof import('$lib/server/characterRuns')>()),
	fetchCharacterRuns: runs.fetchCharacterRuns
}));

import { handleCommand, type CommandResult, type Interaction } from '../handlers';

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
