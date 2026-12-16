/**
 * The database modules' SQL, run against a real Postgres.
 *
 * Skipped unless TEST_DATABASE_URL is set. It must point at a Postgres server
 * where the test may create and drop databases, never at the site's own
 * database: the suite creates a database with a random name, applies every
 * migration in drizzle/user to it, runs the queries, and drops it again.
 *
 *   TEST_DATABASE_URL=postgres://postgres@localhost/postgres TZ=America/New_York \
 *     npx vitest run src/lib/db
 *
 * A zone other than UTC checks that times stored without a zone are read as UTC.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';

const TEST_URL = process.env.TEST_DATABASE_URL;

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../userDb', () => ({ getUserDb: () => state.db }));

import {
	createOrUpdateUserProfile,
	deleteExpiredSessions,
	getUserProfile,
	setUserPreference
} from '../users';
import {
	claimReminder,
	createLinkCode,
	getLinkByDiscordUser,
	getLinkCode,
	redeemLinkCode,
	releaseReminder
} from '../discordLinks';
import { claimGuildPost, MAX_POSTS_PER_SERVER, setGuildPost } from '../discordGuildPosts';
import { lookupStates } from '../accountLookups';
import { sitemapGuildPage } from '../guilds';
import { listScoreGoals, MAX_GOALS_PER_USER, saveScoreGoal } from '../scoreGoals';
import { createSavedTeam } from '../savedTeams';
import {
	charactersDueScore,
	countSitemapCharacters,
	getCollectorState,
	saveCollectorState,
	deferKnownScore,
	directoryCharacters,
	knownScores,
	setKnownScore,
	sitemapCharacters,
	sitemapListing
} from '../playerCollection';
import { leaderboardStamp } from '../gradientLeaderboard';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { MAX_SAVED_TEAMS } from '$lib/calculations/savedTeam';

const MIGRATIONS = join(process.cwd(), 'drizzle', 'user');
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

describe.skipIf(!TEST_URL)('database queries against Postgres', () => {
	const name = `sveltekit_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
	let admin: postgres.Sql;
	let client: postgres.Sql;

	beforeAll(async () => {
		admin = postgres(TEST_URL!, { max: 1, onnotice: () => {} });
		await admin.unsafe(`create database "${name}"`);
		const url = new URL(TEST_URL!);
		url.pathname = `/${name}`;
		client = postgres(url.toString(), { max: 4, prepare: false, onnotice: () => {} });
		for (const file of readdirSync(MIGRATIONS)
			.filter((f) => f.endsWith('.sql'))
			.sort()) {
			const text = readFileSync(join(MIGRATIONS, file), 'utf8');
			for (const statement of text.split('--> statement-breakpoint')) {
				if (statement.trim()) await client.unsafe(statement);
			}
		}
		state.db = drizzle(client);
	}, 60_000);

	afterAll(async () => {
		await client?.end({ timeout: 5 });
		await admin?.unsafe(`drop database if exists "${name}" with (force)`);
		await admin?.end({ timeout: 5 });
	});

	async function addUser(id: string) {
		await client`insert into users (id) values (${id})`;
	}

	describe('preferences', () => {
		it('creates the profile row when it is missing, so a private choice is kept', async () => {
			await addUser('pref-a');
			await setUserPreference('pref-a', 'publicProfile', false);
			expect(await getUserProfile('pref-a')).toEqual({ preferences: { publicProfile: false } });
		});

		it('changes one key and keeps the others; null removes it', async () => {
			await addUser('pref-b');
			await createOrUpdateUserProfile('pref-b', { battletag: 'Tester#1234' });
			await setUserPreference('pref-b', 'publicProfile', false);
			await setUserPreference('pref-b', 'mainCharacter', 'eu:silvermoon:tester');
			await setUserPreference('pref-b', 'publicProfile', true);
			expect(await getUserProfile('pref-b')).toEqual({
				preferences: { publicProfile: true, mainCharacter: 'eu:silvermoon:tester' }
			});
			await setUserPreference('pref-b', 'mainCharacter', null);
			expect(await getUserProfile('pref-b')).toEqual({ preferences: { publicProfile: true } });
		});

		it('reads only the preferences, never the other columns', async () => {
			const profile = await getUserProfile('pref-b');
			expect(Object.keys(profile ?? {})).toEqual(['preferences']);
		});

		it('fails for an account that does not exist', async () => {
			await expect(setUserPreference('nobody', 'publicProfile', false)).rejects.toThrow();
			expect(await getUserProfile('nobody')).toBeNull();
		});
	});

	describe('sessions', () => {
		it('deletes only the sessions that expired', async () => {
			await addUser('sess-a');
			const now = new Date('2026-12-16T12:00:00Z');
			await client`insert into sessions ("sessionToken", "userId", expires) values
				('expired', 'sess-a', '2026-12-16 11:59:59'),
				('live', 'sess-a', '2026-12-16 12:00:01')`;
			expect(await deleteExpiredSessions(now)).toBe(1);
			const left = await client`select "sessionToken" from sessions where "userId" = 'sess-a'`;
			expect(left.map((r) => r.sessionToken)).toEqual(['live']);
		});
	});

	describe('Discord link codes', () => {
		it('keeps the code and the old link when the new link cannot be stored', async () => {
			await addUser('discord-old');
			const first = await createLinkCode('d-1', 'tester');
			expect(await redeemLinkCode('discord-old', first)).toBe(true);

			const second = await createLinkCode('d-1', 'tester');
			// No such account: the insert fails on its foreign key.
			await expect(redeemLinkCode('discord-missing', second)).rejects.toThrow();
			expect(await getLinkCode(second)).not.toBeNull();
			expect((await getLinkByDiscordUser('d-1'))?.userId).toBe('discord-old');
		});

		it('replaces the old link when the new one is stored', async () => {
			await addUser('discord-new');
			const code = await createLinkCode('d-1', 'tester');
			expect(await redeemLinkCode('discord-new', code)).toBe(true);
			expect((await getLinkByDiscordUser('d-1'))?.userId).toBe('discord-new');
			expect(await getLinkCode(code)).toBeNull();
		});
	});

	describe('Discord weekly claims', () => {
		const weekStart = new Date('2026-12-16T04:00:00Z');
		const claimAt = new Date('2026-12-16T05:00:00.123Z');

		it("lets only one of two runs claim a user's reminder", async () => {
			await addUser('remind-a');
			await client`insert into discord_links ("userId", discord_user_id) values ('remind-a', 'd-remind-a')`;
			const results = await Promise.all([
				claimReminder('remind-a', weekStart, claimAt),
				claimReminder('remind-a', weekStart, new Date(claimAt.getTime() + 1))
			]);
			expect(results.sort()).toEqual([false, true]);
			expect(await claimReminder('remind-a', weekStart, claimAt)).toBe(false);
		});

		it('gives back only its own claim, so the user is due again', async () => {
			await addUser('remind-b');
			await client`insert into discord_links ("userId", discord_user_id) values ('remind-b', 'd-remind-b')`;
			expect(await claimReminder('remind-b', weekStart, claimAt)).toBe(true);
			// Another run's claim time is not this one's to give back.
			expect(await releaseReminder('remind-b', weekStart, new Date(claimAt.getTime() + 1))).toBe(
				false
			);
			expect(await releaseReminder('remind-b', weekStart, claimAt)).toBe(true);
			const [row] =
				await client`select last_reminder_at from discord_links where "userId" = 'remind-b'`;
			expect(row.last_reminder_at).toBe('2026-12-16 03:59:59.999');
			expect(await claimReminder('remind-b', weekStart, claimAt)).toBe(true);
		});

		it("lets only one of two runs claim a channel's guild post", async () => {
			await client`insert into discord_guild_posts (channel_id, discord_guild_id, region, guild_realm, guild_slug, created_by, last_posted_week)
				values ('ch-claim', 'server-claim', 'eu', 'silvermoon', 'test-guild', 'd-1', '2026-12-09 04:00:00')`;
			const results = await Promise.all([
				claimGuildPost('ch-claim', weekStart),
				claimGuildPost('ch-claim', weekStart)
			]);
			expect(results.sort()).toEqual([false, true]);
			expect(await claimGuildPost('ch-missing', weekStart)).toBe(false);
		});
	});

	describe('Discord guild posts', () => {
		const weekStart = new Date('2026-12-16T04:00:00Z');
		const post = (channelId: string, discordGuildId: string, slug = 'test-guild') => ({
			channelId,
			discordGuildId,
			key: { region: 'eu', realm: 'silvermoon', slug },
			createdBy: 'd-1'
		});

		it('lets only one of two channels added at once take the last place', async () => {
			for (let i = 0; i < MAX_POSTS_PER_SERVER - 1; i++) {
				expect(await setGuildPost(post(`full-${i}`, 'server-full'), weekStart)).toBe('saved');
			}
			const results = await Promise.all([
				setGuildPost(post('full-a', 'server-full'), weekStart),
				setGuildPost(post('full-b', 'server-full'), weekStart)
			]);
			expect(results.sort()).toEqual(['limit-reached', 'saved']);
			const [{ n }] =
				await client`select count(*)::int as n from discord_guild_posts where discord_guild_id = 'server-full'`;
			expect(n).toBe(MAX_POSTS_PER_SERVER);
		});

		it('still lets a channel that has a post change its guild at the limit', async () => {
			expect(await setGuildPost(post('full-0', 'server-full', 'other-guild'), weekStart)).toBe(
				'saved'
			);
			const [row] =
				await client`select guild_slug from discord_guild_posts where channel_id = 'full-0'`;
			expect(row.guild_slug).toBe('other-guild');
		});
	});

	describe('account lookups', () => {
		it('reads the stored state of any number of characters', async () => {
			const keys = Array.from({ length: 700 }, (_, i) => ({
				region: 'eu',
				realm: 'lookups',
				name: `c${i}`
			}));
			await client`insert into known_characters ${client(
				keys.map((k, i) => ({ ...k, display_name: k.name, score: i }))
			)}`;
			const states = await lookupStates([
				...keys,
				{ region: 'eu', realm: 'lookups', name: 'none' }
			]);
			expect(states.size).toBe(700);
			expect(states.get('eu:lookups:c699')?.score).toBe(699);
			await client`delete from known_characters where realm = 'lookups'`;
		});
	});

	describe('leaderboard crawl state', () => {
		it("keeps the crawled realm's dungeon list from one call to the next", async () => {
			const updatedAt = new Date('2026-12-16T12:00:00Z');
			await saveCollectorState('eu', {
				period: 1040,
				realmIds: [11, 12],
				cursor: 1,
				board: 2,
				dungeons: { realmId: 12, ids: [501, 502, 503] },
				updatedAt
			});
			expect(await getCollectorState('eu')).toEqual({
				period: 1040,
				realmIds: [11, 12],
				cursor: 1,
				board: 2,
				dungeons: { realmId: 12, ids: [501, 502, 503] },
				updatedAt
			});
		});

		it('reads a row written before dungeons were kept as no list', async () => {
			await client`update collector_state set realm_ids = '{"ids":[11,12],"board":2}'::jsonb where region = 'eu'`;
			expect((await getCollectorState('eu'))?.dungeons).toBeNull();
			await client`delete from collector_state where region = 'eu'`;
		});
	});

	describe('guild sitemap pages', () => {
		it('serves the guilds a page at a time, never past the cap', async () => {
			for (let i = 0; i < 5; i++) {
				await client`insert into guilds (region, realm, slug, name, realm_name, roster_at, last_viewed_at)
					values ('eu', 'paged', ${`guild-${i}`}, ${`Guild ${i}`}, 'Paged', '2026-12-01 00:00:00', ${`2026-12-1${i} 00:00:00`})`;
			}
			const slugs = async (offset: number, limit: number, cap: number) =>
				(await sitemapGuildPage(offset, limit, cap)).map((g) => g.slug);
			expect(await slugs(0, 2, 100)).toEqual(['guild-4', 'guild-3']);
			expect(await slugs(2, 2, 100)).toEqual(['guild-2', 'guild-1']);
			expect(await slugs(2, 10, 3)).toEqual(['guild-2']);
			expect(await slugs(3, 10, 3)).toEqual([]);
			await client`delete from guilds where realm = 'paged'`;
		});
	});

	describe('score goals', () => {
		const goal = {
			region: 'eu',
			realm: 'silvermoon',
			characterName: 'tester',
			className: 'Monk'
		};

		it('keeps the date a goal was first reached when it is saved again', async () => {
			await addUser('goal-a');
			await saveScoreGoal('goal-a', { ...goal, targetScore: 2000, currentScore: 2100 });
			await client`update score_goals set achieved_at = '2026-12-01 10:00:00' where "userId" = 'goal-a'`;
			await saveScoreGoal('goal-a', { ...goal, targetScore: 1900, currentScore: 2100 });
			const [reached] = await listScoreGoals('goal-a');
			expect(reached.achievedAt).toBe('2026-12-01T10:00:00.000Z');

			await saveScoreGoal('goal-a', { ...goal, targetScore: 3000, currentScore: 2100 });
			const [raised] = await listScoreGoals('goal-a');
			expect(raised.achievedAt).toBeNull();
		});

		it('dates a raised target that is already met by the new save', async () => {
			await addUser('goal-raised');
			await saveScoreGoal('goal-raised', { ...goal, targetScore: 2000, currentScore: 2010 });
			await client`update score_goals set achieved_at = '2026-12-01 10:00:00' where "userId" = 'goal-raised'`;
			const before = Date.now();
			await saveScoreGoal('goal-raised', { ...goal, targetScore: 2050, currentScore: 2100 });
			const [raised] = await listScoreGoals('goal-raised');
			expect(raised.achievedAt).not.toBe('2026-12-01T10:00:00.000Z');
			expect(Date.parse(raised.achievedAt as string)).toBeGreaterThanOrEqual(before - 1000);
		});

		it('refuses a new goal at the limit, but still changes an existing one', async () => {
			await addUser('goal-b');
			for (let i = 0; i < MAX_GOALS_PER_USER; i++) {
				expect(
					await saveScoreGoal('goal-b', {
						...goal,
						characterName: `alt${i}`,
						targetScore: 2500,
						currentScore: 2000
					})
				).toBe('saved');
			}
			expect(
				await saveScoreGoal('goal-b', { ...goal, targetScore: 2500, currentScore: 2000 })
			).toBe('limit-reached');
			expect(
				await saveScoreGoal('goal-b', {
					...goal,
					characterName: 'alt0',
					targetScore: 2600,
					currentScore: 2000
				})
			).toBe('saved');
		});

		it('lets only one of two saves at once take the last place', async () => {
			await addUser('goal-c');
			for (let i = 0; i < MAX_GOALS_PER_USER - 1; i++) {
				await saveScoreGoal('goal-c', {
					...goal,
					characterName: `alt${i}`,
					targetScore: 2500,
					currentScore: 2000
				});
			}
			const results = await Promise.all(
				['last-a', 'last-b'].map((characterName) =>
					saveScoreGoal('goal-c', { ...goal, characterName, targetScore: 2500, currentScore: 2000 })
				)
			);
			expect(results.sort()).toEqual(['limit-reached', 'saved']);
			const [{ n }] =
				await client`select count(*)::int as n from score_goals where "userId" = 'goal-c'`;
			expect(n).toBe(MAX_GOALS_PER_USER);
		});

		it('reads the newest 12 weeks of history, from the goal and the character', async () => {
			await addUser('goal-d');
			const now = new Date('2026-12-16T12:00:00Z');
			await saveScoreGoal('goal-d', { ...goal, targetScore: 3000, currentScore: 2000 });
			const [{ id }] = await client`select id from score_goals where "userId" = 'goal-d'`;
			const start = weekStartFor('eu', now).getTime();
			const at = (weeksBack: number) =>
				new Date(start - weeksBack * WEEK_MS).toISOString().replace('T', ' ').replace('Z', '');
			// The goal's own rows for 20 weeks, the character's for the last 3 (week 1 differs).
			for (let w = 0; w < 20; w++) {
				await client`insert into score_goal_weeks (goal_id, week_start, baseline_score, baseline_at, end_score)
					values (${id}, ${at(w)}, ${1000 + w}, ${at(w)}, ${1100 + w})`;
			}
			for (let w = 0; w < 3; w++) {
				await client`insert into character_score_weeks (region, realm, name, week_start, baseline_score, baseline_at, end_score)
					values ('eu', 'silvermoon', 'tester', ${at(w)}, 500, ${at(w)}, ${w === 1 ? 700 : 600})`;
			}
			const [listed] = await listScoreGoals('goal-d', now);
			expect(listed.history).toHaveLength(12);
			expect(listed.history[0].weekStart).toBe(new Date(start).toISOString());
			expect(listed.history[11].weekStart).toBe(new Date(start - 11 * WEEK_MS).toISOString());
			expect(listed.history[1].gain).toBe(200);
			expect(listed.history[5].gain).toBe(100);
			expect(listed.week?.gain).toBe(100);
		});
	});

	describe('saved teams', () => {
		it('lets only one of two saves at once take the last place', async () => {
			await addUser('team-a');
			const team = { name: 'Team', members: ['eu:silvermoon:tester'], level: null };
			for (let i = 0; i < MAX_SAVED_TEAMS - 1; i++) await createSavedTeam('team-a', team);
			const results = await Promise.all([
				createSavedTeam('team-a', team),
				createSavedTeam('team-a', team)
			]);
			expect(results.filter((r) => r === 'limit-reached')).toHaveLength(1);
			const [{ n }] =
				await client`select count(*)::int as n from saved_teams where "userId" = 'team-a'`;
			expect(n).toBe(MAX_SAVED_TEAMS);
		});
	});

	describe('score queue', () => {
		const key = { region: 'eu', realm: 'silvermoon', name: 'queued' };
		const staleBefore = new Date('2026-12-13T12:00:00Z');

		it('puts an unanswered lookup off, keeping the score', async () => {
			await client`insert into known_characters (region, realm, name, display_name, score, score_at)
				values ('eu', 'silvermoon', 'queued', 'Queued', 2500, '2026-12-01 00:00:00')`;
			expect(await charactersDueScore('eu', staleBefore, 10)).toContainEqual(key);

			await deferKnownScore(key, new Date('2026-12-13T13:00:00Z'));
			expect(await charactersDueScore('eu', staleBefore, 10)).not.toContainEqual(key);
			// Due again once the time it counts as looked up at is stale too.
			expect(await charactersDueScore('eu', new Date('2026-12-13T14:00:00Z'), 10)).toContainEqual(
				key
			);
			const [row] = await client`select score from known_characters where name = 'queued'`;
			expect(row.score).toBe(2500);
		});

		it('stores a looked-up score with the time of the lookup', async () => {
			await setKnownScore(key, 2600, new Date('2026-12-16T12:00:00Z'));
			const [row] =
				await client`select score, score_at from known_characters where name = 'queued'`;
			expect(row).toEqual({ score: 2600, score_at: '2026-12-16 12:00:00' });
		});

		it('reads any number of stored scores', async () => {
			const keys = Array.from({ length: 700 }, (_, i) => ({
				region: 'eu',
				realm: 'many',
				name: `c${i}`
			}));
			await client`insert into known_characters ${client(
				keys.map((k, i) => ({ ...k, display_name: k.name, score: i }))
			)}`;
			const scores = await knownScores(keys);
			expect(scores.size).toBe(700);
			expect(scores.get('eu:many:c699')?.score).toBe(699);
			await client`delete from known_characters where realm = 'many'`;
		});
	});

	describe('character sitemap list', () => {
		const t0 = new Date('2026-12-16T12:00:00Z');

		it('stores an empty list once, not again on every request', async () => {
			await client`update known_characters set score = null`;
			expect(await countSitemapCharacters(100, t0)).toBe(0);
			expect(await countSitemapCharacters(100, new Date(t0.getTime() + 60_000))).toBe(0);
			const rows = await client`select position, built_at from sitemap_characters`;
			expect(rows).toEqual([{ position: 0, built_at: '2026-12-16 12:00:00' }]);
			expect(await sitemapListing({ region: 'eu', realm: 'silvermoon', name: 'queued' })).toBe(
				'unlisted'
			);
		});

		it('counts and serves the listed characters, without the marker or hidden ones', async () => {
			await client`insert into known_characters (region, realm, name, display_name, score, score_at) values
				('eu', 'listed', 'one', 'One', 3000, '2026-12-10 00:00:00'),
				('eu', 'listed', 'two', 'Two', 2900, '2026-12-11 00:00:00'),
				('eu', 'listed', 'three', 'Three', 2800, null)`;
			const later = new Date(t0.getTime() + 2 * 24 * 60 * 60 * 1000);
			expect(await countSitemapCharacters(100, later)).toBe(3);
			expect((await sitemapCharacters(0, 10, 100, later)).map((c) => c.name)).toEqual([
				'one',
				'two',
				'three'
			]);

			await addUser('hider');
			await client`insert into character_hidden (region, realm, name, "userId") values ('eu', 'listed', 'two', 'hider')`;
			expect(await countSitemapCharacters(100, later)).toBe(2);
			// The list's own places: the hidden character leaves a gap, so the
			// next page's numbers do not shift.
			expect((await directoryCharacters(0, 10, 100, later)).map((c) => [c.name, c.rank])).toEqual([
				['one', 1],
				['three', 3]
			]);
			expect(await sitemapListing({ region: 'eu', realm: 'listed', name: 'one' })).toBe('listed');
		});

		it('throws a failed build instead of sorting every character', async () => {
			// Every new row now fails a check, as a database that is failing would.
			await client`delete from sitemap_characters where position = 0`;
			await client`alter table sitemap_characters add constraint fail_inserts check (position < 0) not valid`;
			await expect(countSitemapCharacters(100, t0)).rejects.toThrow();
			await client`alter table sitemap_characters drop constraint fail_inserts`;
		});

		it('reads known_characters before the list table exists', async () => {
			await client`alter table sitemap_characters rename to sitemap_characters_away`;
			try {
				expect(await countSitemapCharacters(100, t0)).toBe(2);
				// Read live, the place on the page is the rank.
				expect((await directoryCharacters(1, 10, 100, t0)).map((c) => [c.name, c.rank])).toEqual([
					['three', 2]
				]);
				expect(await sitemapListing({ region: 'eu', realm: 'listed', name: 'one' })).toBe(
					'unknown'
				);
			} finally {
				await client`alter table sitemap_characters_away rename to sitemap_characters`;
			}
		});
	});

	describe('gradient leaderboard stamp', () => {
		// The driver hands this time over as text without a zone. Run the suite
		// with TZ set to a zone other than UTC to check it is read as UTC.
		it('reads the build time as UTC, whatever zone the machine is in', async () => {
			await client`insert into gradient_leaderboard
				(position, user_id, main_region, main_realm, main_key_name, main_name, characters, gradient, built_at, colours)
				values (0, '', '', '', '', '', '[]', 0, '2026-12-16 10:00:00.123', 'colours-v1')`;
			const stamp = await leaderboardStamp();
			expect(stamp?.builtAt.toISOString()).toBe('2026-12-16T10:00:00.123Z');
			expect(stamp?.colours).toBe('colours-v1');
		});
	});
});
