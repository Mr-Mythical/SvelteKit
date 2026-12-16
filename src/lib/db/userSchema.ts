/**
 * Drizzle schema for **user / auth** tables on the unified Postgres database.
 *
 * All app data (raid aggregates + user/auth) lives in one database behind
 * `DATABASE_USER_URL`. Domain modules stay split for clarity:
 *
 * - This file → everything except the raid aggregates: Auth.js tables, account
 *   data (profiles, recents, characters, score goals, Discord and Patreon
 *   links, saved teams), character pages (snapshots, weekly scores, hidden
 *   pages), the player collection, guilds, the usage counters and the stored
 *   lists (sitemap, Gradient Grinder leaderboard).
 * - `schema.ts` → raid aggregates.
 *
 * Connection factories: `getUserDb()` / `getRaidDb()` both use `DATABASE_USER_URL`
 * (see `connection.ts`).
 */
import {
	pgTable,
	serial,
	integer,
	text,
	timestamp,
	jsonb,
	index,
	uniqueIndex,
	boolean,
	varchar,
	primaryKey,
	real,
	date
} from 'drizzle-orm/pg-core';

// =============================================================================
// AUTH.JS REQUIRED TABLES - PRODUCTION READY
// =============================================================================

// Users table - core Auth.js requirements
export const users = pgTable(
	'users',
	{
		id: text('id').notNull().primaryKey(),
		name: text('name'),
		email: text('email'), // Make email nullable for Battle.net OAuth
		emailVerified: timestamp('emailVerified', { mode: 'date' }),
		image: text('image')
	},
	(table) => ({
		emailIdx: index('idx_users_email').on(table.email)
	})
);

// Accounts table - OAuth provider connections
export const accounts = pgTable(
	'accounts',
	{
		id: text('id')
			.notNull()
			.primaryKey()
			.$defaultFn(() => crypto.randomUUID()),
		userId: text('userId')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		type: text('type').notNull(),
		provider: text('provider').notNull(),
		providerAccountId: text('providerAccountId').notNull(),
		refresh_token: text('refresh_token'),
		access_token: text('access_token'),
		expires_at: integer('expires_at'),
		token_type: text('token_type'),
		scope: text('scope'),
		id_token: text('id_token'),
		session_state: text('session_state')
	},
	(table) => ({
		userIdx: index('idx_accounts_user').on(table.userId),
		providerIdx: uniqueIndex('idx_accounts_provider').on(table.provider, table.providerAccountId)
	})
);

// Sessions table - user sessions
export const sessions = pgTable(
	'sessions',
	{
		sessionToken: text('sessionToken').notNull().primaryKey(),
		userId: text('userId')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		expires: timestamp('expires', { mode: 'date' }).notNull()
	},
	(table) => ({
		userIdx: index('idx_sessions_user').on(table.userId),
		// Expired sessions are deleted by it (deleteExpiredSessions).
		expiresIdx: index('idx_sessions_expires').on(table.expires)
	})
);

// Verification tokens table - for email verification
export const verificationTokens = pgTable(
	'verificationToken',
	{
		identifier: text('identifier').notNull(),
		token: text('token').notNull(),
		expires: timestamp('expires', { mode: 'date' }).notNull()
	},
	(table) => ({
		compoundKey: primaryKey({ columns: [table.identifier, table.token] })
	})
);

// Row level security is on for every table, with no policies: the site connects
// as the owner of the tables, which row level security does not hold back, and
// nothing else is meant to read them (see migration 0016). A new table needs
// `.enableRLS()` too. Auth.js's adapter takes the four tables above with their
// full type, which `.enableRLS()` in the definition would narrow, so they are
// marked here instead.
for (const table of [users, accounts, sessions, verificationTokens]) table.enableRLS();

// =============================================================================
// EXTENDED USER PROFILE DATA
// =============================================================================

// User profiles - Battle.net specific data and preferences
export const userProfiles = pgTable(
	'user_profiles',
	{
		id: text('id')
			.notNull()
			.primaryKey()
			.references(() => users.id, { onDelete: 'cascade' }),
		battletag: varchar('battletag', { length: 50 }),
		createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
		updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
		lastSeenAt: timestamp('last_seen_at', { mode: 'date' }).defaultNow().notNull(),
		isActive: boolean('is_active').default(true).notNull(),
		preferences: jsonb('preferences').default('{}').notNull(),
		// No longer written or read: Battle.net tokens are not kept. Migration
		// 0020 emptied them; they can be dropped once no running version of
		// the site names them in its inserts.
		battlenetAccessToken: text('battlenet_access_token'),
		battlenetRefreshToken: text('battlenet_refresh_token'),
		battlenetExpiresAt: timestamp('battlenet_expires_at', { mode: 'date' })
	}
	// No index besides the primary key: every read is by id (migration 0020).
).enableRLS();

// =============================================================================
// USER ACTIVITY TRACKING
// =============================================================================

// User recents - track recently viewed items per user
export const userRecents = pgTable(
	'user_recents',
	{
		id: serial('id').primaryKey(),
		userId: text('userId')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		type: text('type').notNull(), // 'character', 'report' or 'current_state'
		entityId: text('entity_id').notNull(), // Character name, report code, etc.
		entityData: jsonb('entity_data').notNull(), // Full entity details for quick access
		title: text('title').notNull(), // Display title
		subtitle: text('subtitle'), // Additional context
		metadata: jsonb('metadata').default('{}').notNull(), // Extra data
		lastAccessedAt: timestamp('last_accessed_at', { mode: 'date' }).defaultNow().notNull(),
		createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull()
	},
	(table) => ({
		// Every read and trim is by account and type (migration 0020 dropped the others).
		userTypeIdx: index('idx_user_recents_user_type').on(table.userId, table.type),
		uniqueUserEntity: uniqueIndex('idx_user_recents_unique').on(
			table.userId,
			table.type,
			table.entityId
		)
	})
).enableRLS();
// Per-user WoW character roster — populated from Battle.net profile sync.
// Migration: drizzle/user/0003_messy_iceman.sql.
export const userCharacters = pgTable(
	'user_characters',
	{
		id: serial('id').primaryKey().notNull(),
		userId: text('userId')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		region: varchar('region', { length: 4 }).notNull(),
		realmSlug: text('realm_slug').notNull(),
		realmName: text('realm_name').notNull(),
		characterName: text('character_name').notNull(),
		level: integer('level').default(0).notNull(),
		className: text('class_name'),
		raceName: text('race_name'),
		faction: varchar('faction', { length: 16 }),
		guildName: text('guild_name'),
		guildRealm: text('guild_realm'),
		guildRegion: text('guild_region'),
		fetchedAt: timestamp('fetched_at').defaultNow().notNull()
	},
	(table) => ({
		userIdx: index('idx_user_characters_user').on(table.userId),
		uniqueCharacter: uniqueIndex('idx_user_characters_unique').on(
			table.userId,
			table.region,
			table.realmSlug,
			table.characterName
		),
		// From a character to its account: a guild page looks up the players of its members.
		// Migration: drizzle/user/0014.
		characterIdx: index('idx_user_characters_character').on(
			table.region,
			table.realmSlug,
			table.characterName
		)
	})
).enableRLS();

// =============================================================================
// SCORE GOALS
// =============================================================================

// A saved Mythic+ score target for one character. Migration: drizzle/user/0006.
export const scoreGoals = pgTable(
	'score_goals',
	{
		id: serial('id').primaryKey(),
		userId: text('userId')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		region: varchar('region', { length: 4 }).notNull(),
		/** Realm slug, lowercased. */
		realm: text('realm').notNull(),
		/** Lowercased for identity; the UI capitalizes it. */
		characterName: text('character_name').notNull(),
		className: text('class_name'),
		targetScore: integer('target_score').notNull(),
		/** Score when the goal was created. */
		startScore: real('start_score').notNull(),
		currentScore: real('current_score').notNull(),
		/** No longer read or written: a score's colour is looked up when it is shown. */
		scoreColor: text('score_color'),
		lastCheckedAt: timestamp('last_checked_at', { mode: 'date' }).defaultNow().notNull(),
		achievedAt: timestamp('achieved_at', { mode: 'date' }),
		createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
		updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull()
	},
	(table) => ({
		userIdx: index('idx_score_goals_user').on(table.userId),
		uniqueCharacter: uniqueIndex('idx_score_goals_unique').on(
			table.userId,
			table.region,
			table.realm,
			table.characterName
		)
	})
).enableRLS();

// One row per goal per weekly reset. `baselineScore` is the last score we knew
// before the first check of that week (recorded at `baselineAt`), so the UI can
// say "+85 since <date>" without a background job.
export const scoreGoalWeeks = pgTable(
	'score_goal_weeks',
	{
		id: serial('id').primaryKey(),
		goalId: integer('goal_id')
			.notNull()
			.references(() => scoreGoals.id, { onDelete: 'cascade' }),
		weekStart: timestamp('week_start', { mode: 'date' }).notNull(),
		baselineScore: real('baseline_score').notNull(),
		baselineAt: timestamp('baseline_at', { mode: 'date' }).notNull(),
		endScore: real('end_score').notNull()
	},
	(table) => ({
		uniqueWeek: uniqueIndex('idx_score_goal_weeks_unique').on(table.goalId, table.weekStart)
	})
).enableRLS();

// =============================================================================
// ANONYMOUS USAGE COUNTERS
// =============================================================================

// Daily aggregate counts only: no user id, IP, cookie or user agent is stored.
export const analyticsDaily = pgTable(
	'analytics_daily',
	{
		day: date('day', { mode: 'string' }).notNull(),
		event: text('event').notNull(),
		path: text('path').notNull(),
		label: text('label').default('').notNull(),
		count: integer('count').default(0).notNull()
	},
	(table) => ({
		pk: primaryKey({ columns: [table.day, table.event, table.path, table.label] })
	})
).enableRLS();

// =============================================================================
// DISCORD
// =============================================================================

// Links a site account to a Discord user so the bot can show their goals.
export const discordLinks = pgTable(
	'discord_links',
	{
		userId: text('userId')
			.notNull()
			.primaryKey()
			.references(() => users.id, { onDelete: 'cascade' }),
		discordUserId: text('discord_user_id').notNull(),
		/** Weekly reset message by DM. */
		remindersEnabled: boolean('reminders_enabled').default(true).notNull(),
		lastReminderAt: timestamp('last_reminder_at', { mode: 'date' }),
		linkedAt: timestamp('linked_at', { mode: 'date' }).defaultNow().notNull()
	},
	(table) => ({
		discordIdx: uniqueIndex('idx_discord_links_discord_user').on(table.discordUserId)
	})
).enableRLS();

// Short-lived codes handed out by `/link`, confirmed on the site while signed in.
export const discordLinkCodes = pgTable('discord_link_codes', {
	code: text('code').notNull().primaryKey(),
	discordUserId: text('discord_user_id').notNull(),
	discordUsername: text('discord_username').notNull(),
	expiresAt: timestamp('expires_at', { mode: 'date' }).notNull()
}).enableRLS();

// =============================================================================
// SUPPORTERS (PATREON)
// =============================================================================

// A site account's connected Patreon account and whether it currently supports
// the campaign. Supporters get no ads and a badge on their characters; no
// feature depends on this.
export const patreonLinks = pgTable(
	'patreon_links',
	{
		userId: text('userId')
			.notNull()
			.primaryKey()
			.references(() => users.id, { onDelete: 'cascade' }),
		patreonUserId: text('patreon_user_id').notNull(),
		patronStatus: text('patron_status'),
		isSupporter: boolean('is_supporter').default(false).notNull(),
		accessToken: text('access_token').notNull(),
		refreshToken: text('refresh_token'),
		tokenExpiresAt: timestamp('token_expires_at', { mode: 'date' }),
		checkedAt: timestamp('checked_at', { mode: 'date' }).defaultNow().notNull(),
		linkedAt: timestamp('linked_at', { mode: 'date' }).defaultNow().notNull()
	},
	(table) => ({
		patreonIdx: uniqueIndex('idx_patreon_links_patreon_user').on(table.patreonUserId)
	})
).enableRLS();

// =============================================================================
// CHARACTER PROFILES
// =============================================================================

// Latest public data for a character page (Battle.net + Raider.IO), so pages
// load from the database and repeat visits or crawlers don't call the APIs.
// Keys are lowercase: region, realm slug, character name.
export const characterSnapshots = pgTable(
	'character_snapshots',
	{
		region: text('region').notNull(),
		realm: text('realm').notNull(),
		name: text('name').notNull(),
		data: jsonb('data').notNull(),
		score: real('score').notNull(),
		fetchedAt: timestamp('fetched_at', { mode: 'date' }).notNull()
	},
	(table) => ({
		// The only index: the latest copy is written in place on every fetch, and no
		// read needs another one.
		pk: primaryKey({ columns: [table.region, table.realm, table.name] })
	})
).enableRLS();

// One row per character per weekly reset, same shape as score_goal_weeks:
// `baselineScore` is the last score known before the first check of the week.
export const characterScoreWeeks = pgTable(
	'character_score_weeks',
	{
		region: text('region').notNull(),
		realm: text('realm').notNull(),
		name: text('name').notNull(),
		weekStart: timestamp('week_start', { mode: 'date' }).notNull(),
		baselineScore: real('baseline_score').notNull(),
		baselineAt: timestamp('baseline_at', { mode: 'date' }).notNull(),
		endScore: real('end_score').notNull()
	},
	(table) => ({
		pk: primaryKey({ columns: [table.region, table.realm, table.name, table.weekStart] })
	})
).enableRLS();

// Characters whose owner hid their public page. Only the owner (the account
// with the character on its Battle.net roster) can see a hidden page, and
// hidden characters are left out of ranks, "played with" and the sitemap.
export const characterHidden = pgTable(
	'character_hidden',
	{
		region: text('region').notNull(),
		realm: text('realm').notNull(),
		name: text('name').notNull(),
		userId: text('userId')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		hiddenAt: timestamp('hidden_at', { mode: 'date' }).defaultNow().notNull()
	},
	(table) => ({
		pk: primaryKey({ columns: [table.region, table.realm, table.name] })
	})
).enableRLS();

// =============================================================================
// PLAYER COLLECTION (Mythic+ leaderboards)
// =============================================================================

// Characters the site knows about, from Blizzard's Mythic+ leaderboards, guild
// rosters and profile visits, with their latest score: for the sitemap, site
// search, guild pages and the Gradient Grinder leaderboard.
export const knownCharacters = pgTable(
	'known_characters',
	{
		region: text('region').notNull(),
		realm: text('realm').notNull(),
		name: text('name').notNull(),
		/** Display name with Battle.net capitalisation. */
		displayName: text('display_name').notNull(),
		className: text('class_name'),
		specName: text('spec_name'),
		score: real('score'),
		/**
		 * When the score was last looked up, or when a lookup Battle.net did not
		 * answer counts as made (see deferKnownScore). The sitemap's last-modified date.
		 */
		scoreAt: timestamp('score_at', { mode: 'date' }),
		/**
		 * When a roster or a leaderboard last listed the character, to within
		 * SEEN_AGAIN_MS: it is not written again on every sighting.
		 */
		lastSeenAt: timestamp('last_seen_at', { mode: 'date' }).defaultNow().notNull(),
		level: integer('level'),
		/** Best run per dungeon this season (BestRun[]), from Blizzard's season profile. */
		runs: jsonb('runs'),
		runsAt: timestamp('runs_at', { mode: 'date' }),
		/** Last lookup attempt; claimed before the lookup so viewers don't repeat it. */
		runsCheckedAt: timestamp('runs_checked_at', { mode: 'date' })
	},
	(table) => ({
		pk: primaryKey({ columns: [table.region, table.realm, table.name] }),
		// The score lookup queue (charactersDueScore) follows this one.
		scoreAtIdx: index('idx_known_characters_score_at').on(table.region, table.scoreAt),
		// Site search: `name like 'thra%'` across realms.
		namePrefixIdx: index('idx_known_characters_name_prefix').on(table.name.op('text_pattern_ops'))
	})
).enableRLS();

// One timed or untimed key from a leaderboard. A run shows up on every member's
// connected-realm leaderboard, so it is stored once.
export const leaderboardRuns = pgTable(
	'leaderboard_runs',
	{
		id: serial('id').primaryKey(),
		region: text('region').notNull(),
		dungeonId: integer('dungeon_id').notNull(),
		period: integer('period').notNull(),
		keystoneLevel: integer('keystone_level').notNull(),
		durationMs: integer('duration_ms').notNull(),
		completedAt: timestamp('completed_at', { mode: 'date' }).notNull()
	},
	(table) => ({
		uniqueRun: uniqueIndex('idx_leaderboard_runs_unique').on(
			table.region,
			table.dungeonId,
			table.completedAt,
			table.durationMs
		),
		completedIdx: index('idx_leaderboard_runs_completed').on(table.completedAt)
	})
).enableRLS();

export const leaderboardRunMembers = pgTable(
	'leaderboard_run_members',
	{
		runId: integer('run_id')
			.notNull()
			.references(() => leaderboardRuns.id, { onDelete: 'cascade' }),
		region: text('region').notNull(),
		realm: text('realm').notNull(),
		name: text('name').notNull(),
		specId: integer('spec_id')
	},
	(table) => ({
		pk: primaryKey({ columns: [table.runId, table.region, table.realm, table.name] }),
		characterIdx: index('idx_leaderboard_run_members_character').on(
			table.region,
			table.realm,
			table.name
		)
	})
).enableRLS();

// Crawl position per region: which connected realms are left this period.
// `realm_ids` is `{ ids, board }`: the realms, and how many leaderboards of the
// realm at `cursor` are read (older rows hold the bare array of ids).
export const collectorState = pgTable('collector_state', {
	region: text('region').notNull().primaryKey(),
	period: integer('period').notNull(),
	realmIds: jsonb('realm_ids').notNull(),
	cursor: integer('cursor').default(0).notNull(),
	updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull()
}).enableRLS();

// The character sitemap's list: the highest-scored characters in order, as
// they were at `builtAt`. Built again once a day (see sitemapCharacters in
// playerCollection), so a crawler reading the sitemap reads these few rows and
// not every known character. Position 0 is a marker row that says when the
// list was built, so an empty list is not built again on every request.
export const sitemapList = pgTable(
	'sitemap_characters',
	{
		/** 1 for the highest score; 0 for the marker row, whose key is empty. */
		position: integer('position').primaryKey(),
		region: text('region').notNull(),
		realm: text('realm').notNull(),
		name: text('name').notNull(),
		scoreAt: timestamp('score_at', { mode: 'date' }),
		/** When the list was built, and for how many characters at most: the same on every row. */
		builtAt: timestamp('built_at', { mode: 'date' }).notNull(),
		cap: integer('cap').notNull()
	},
	(table) => ({
		// Whether a crawler may have a character fetched depends on whether it is listed.
		characterIdx: uniqueIndex('idx_sitemap_characters_character').on(
			table.region,
			table.realm,
			table.name
		)
	})
).enableRLS();

/** A character on the Gradient Grinder leaderboard: its page key (lowercase) and whole score. */
export interface LeaderboardCharacter {
	region: string;
	realm: string;
	name: string;
	score: number;
}

// The Gradient Grinder leaderboard: the public profiles with the highest
// gradients, in order. Working one out reads every account's characters and
// scores, so the list is built again every few hours (see gradientLeaderboard)
// and a page view reads these few rows. Position 0 is a marker row that says
// when the list was built and for which score colours, so an empty list is
// not built again on every view.
export const gradientLeaderboard = pgTable('gradient_leaderboard', {
	/** 1 for the highest gradient; 0 for the marker row. */
	position: integer('position').primaryKey(),
	/** The account; checked again when the list is read, so a profile made private leaves at once. */
	userId: text('user_id').notNull(),
	/** The main character: its page key (lowercase) and Battle.net's spelling of its name. */
	mainRegion: text('main_region').notNull(),
	mainRealm: text('main_realm').notNull(),
	mainKeyName: text('main_key_name').notNull(),
	mainName: text('main_name').notNull(),
	mainClass: text('main_class'),
	/**
	 * The characters with a score that the profile showed, highest first. Kept
	 * by character, so one whose page is hidden later is left out when the
	 * list is read.
	 */
	characters: jsonb('characters').$type<LeaderboardCharacter[]>().notNull(),
	/** The gradient score as a share of the bar (0 to 1), with the colours of `colours`. */
	gradient: real('gradient').notNull(),
	/** When the list was built, and a key of the score colours it used: the same on every row. */
	builtAt: timestamp('built_at', { mode: 'date' }).notNull(),
	colours: text('colours').notNull()
}).enableRLS();

// =============================================================================
// GUILDS
// =============================================================================

// Guilds someone opened on the site (or follows from Discord). The roster is
// refreshed from Battle.net at most once a day.
export const guilds = pgTable(
	'guilds',
	{
		region: text('region').notNull(),
		realm: text('realm').notNull(),
		/** Battle.net guild slug, e.g. "pugs-anonymous". */
		slug: text('slug').notNull(),
		name: text('name').notNull(),
		realmName: text('realm_name').notNull(),
		faction: text('faction'),
		rosterAt: timestamp('roster_at', { mode: 'date' }).notNull(),
		firstSeenAt: timestamp('first_seen_at', { mode: 'date' }).defaultNow().notNull(),
		lastViewedAt: timestamp('last_viewed_at', { mode: 'date' }).defaultNow().notNull()
	},
	(table) => ({
		pk: primaryKey({ columns: [table.region, table.realm, table.slug] }),
		viewedIdx: index('idx_guilds_last_viewed').on(table.region, table.lastViewedAt),
		// Site search: `slug like 'pugs-an%'`.
		slugPrefixIdx: index('idx_guilds_slug_prefix').on(table.slug.op('text_pattern_ops'))
	})
).enableRLS();

export const guildMembers = pgTable(
	'guild_members',
	{
		region: text('region').notNull(),
		guildRealm: text('guild_realm').notNull(),
		guildSlug: text('guild_slug').notNull(),
		/** The character's own realm slug (members can be on connected realms). */
		realm: text('realm').notNull(),
		name: text('name').notNull(),
		displayName: text('display_name').notNull(),
		className: text('class_name'),
		level: integer('level').notNull(),
		rank: integer('rank').notNull()
	},
	(table) => ({
		pk: primaryKey({
			columns: [table.region, table.guildRealm, table.guildSlug, table.realm, table.name]
		}),
		characterIdx: index('idx_guild_members_character').on(table.region, table.realm, table.name)
	})
).enableRLS();

// A Discord channel that gets a guild's weekly leaderboard after each reset.
export const discordGuildPosts = pgTable(
	'discord_guild_posts',
	{
		channelId: text('channel_id').notNull().primaryKey(),
		discordGuildId: text('discord_guild_id').notNull(),
		region: text('region').notNull(),
		guildRealm: text('guild_realm').notNull(),
		guildSlug: text('guild_slug').notNull(),
		createdBy: text('created_by').notNull(),
		createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
		/** Week start of the last post, so each week is posted once. */
		lastPostedWeek: timestamp('last_posted_week', { mode: 'date' }),
		lastError: text('last_error')
	},
	(table) => ({
		regionIdx: index('idx_discord_guild_posts_region').on(table.region, table.lastPostedWeek),
		discordGuildIdx: index('idx_discord_guild_posts_discord_guild').on(table.discordGuildId)
	})
).enableRLS();

// =============================================================================
// SAVED TEAMS
// =============================================================================

// A named group with a short link (/t/<code>) that keeps the same address all season.
export const savedTeams = pgTable(
	'saved_teams',
	{
		code: text('code').notNull().primaryKey(),
		userId: text('userId')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		/** Member keys, `region:realm:name`. */
		members: jsonb('members').notNull(),
		level: integer('level'),
		createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
		updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull()
	},
	(table) => ({
		userIdx: index('idx_saved_teams_user').on(table.userId)
	})
).enableRLS();
