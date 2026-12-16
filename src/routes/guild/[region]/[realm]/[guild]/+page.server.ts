import { error, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { PageServerLoad } from './$types';
import {
	buildGuildView,
	guildKeyFrom,
	guildPath,
	type GuildKey
} from '$lib/calculations/guildView';
import type { GuildPlayer } from '$lib/calculations/guildPlayers';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { memberKey } from '$lib/calculations/teamPlan';
import { isBotUserAgent } from '$lib/bots';
import type { UserDb } from '$lib/db/characterSnapshots';
import { GUILD_MIN_LEVEL, getGuild, getGuildMemberRows, touchGuild } from '$lib/db/guilds';
import { getUserDb } from '$lib/db/userDb';
import {
	errorCode,
	GuildLoadError,
	loadGuild,
	MEMBER_FRESH_MS,
	RETRY_AFTER_MS,
	type LoadedGuild
} from '$lib/server/guildService';
import { discordInstallUrl } from '$lib/server/discord/api';
import { loadGuildPlayers } from '$lib/server/guildPlayers';
import { logServerError, logServerWarn } from '$lib/server/logger';
import { supporterBadges } from '$lib/server/supporterBadges';

const NOT_FOUND =
	'No guild by that name on that realm. Check the spelling and the region; the guild may have been renamed or disbanded.';
/** The error code tells a Battle.net outage apart from a fault on our side. */
const unavailable = (code: string) =>
	`Battle.net is not responding right now (error ${code}). Try again in a minute.`;
const notSaved = (code: string) =>
	`Battle.net found this guild, but its roster could not be saved (error ${code}). Try again in a minute.`;
const failed = (code: string) =>
	`This guild could not be loaded right now (error ${code}). Try again in a minute.`;
/** Views keep a guild in the scheduled refresh; record one at most this often. */
const TOUCH_EVERY_MS = 60 * 60 * 1000;

/**
 * The guild as stored, however old, for a crawler. Crawlers follow the guild
 * link on every character page, and loadGuild would fetch an unknown or old
 * roster from Battle.net and save up to about 900 members inside one request.
 * A guild nobody has opened is not stored, so a crawler gets a 404 for it.
 * Not `stale`: the page would say Battle.net did not respond, and it was not
 * asked.
 */
async function storedGuild(key: GuildKey, db: UserDb): Promise<LoadedGuild> {
	const guild = await getGuild(key, db);
	return guild ? { kind: 'ok', guild, stale: false } : { kind: 'missing' };
}

export const load: PageServerLoad = async ({ params, url, depends, platform, parent, request }) => {
	depends('app:guild');
	const key = guildKeyFrom(params.region, params.realm, params.guild);
	if (!key) error(404, NOT_FOUND);

	// One URL per guild: lowercase realm and guild slugs.
	const canonical = guildPath(key);
	if (decodeURIComponent(url.pathname) !== decodeURIComponent(canonical)) {
		redirect(301, canonical);
	}

	const now = new Date();
	const weekStart = weekStartFor(key.region, now);
	// A crawler reading the page is not a person: it gets what is stored, and
	// its visit is not counted (see below).
	const crawler = isBotUserAgent(request.headers.get('user-agent'));
	// The guild and its members are read together: one wait, not two.
	let db: UserDb;
	let loaded: LoadedGuild;
	let storedMembers: ReturnType<typeof getGuildMemberRows>;
	try {
		db = getUserDb();
		storedMembers = getGuildMemberRows(key, weekStart, db);
		// A failure is handled where the members are awaited, below.
		storedMembers.catch(() => {});
		loaded = crawler ? await storedGuild(key, db) : await loadGuild(key, { db, now });
	} catch (err) {
		logServerError('guild', 'load failed', err);
		const code = errorCode(err);
		if (err instanceof GuildLoadError && err.step === 'battlenet') error(502, unavailable(code));
		error(500, err instanceof GuildLoadError ? notSaved(code) : failed(code));
	}
	if (loaded.kind === 'missing') error(404, NOT_FOUND);
	if (loaded.kind === 'moved') redirect(302, guildPath(loaded.key));

	const { guild } = loaded;
	// A crawler reading the page is not a view: it would keep every guild it
	// passes in the scheduled refresh, members looked up every few hours. The
	// mark only keeps the guild in that refresh, so the page is shown when it
	// fails (dbOperation has logged the cause in full).
	const touched =
		!crawler && now.getTime() - guild.lastViewedAt.getTime() > TOUCH_EVERY_MS
			? touchGuild(key, now, db).catch((err: unknown) =>
					logServerWarn('guild', 'view mark failed', errorCode(err))
				)
			: null;

	// A roster fetched for this request was saved after the members were read.
	const fetchedNow = guild.rosterAt.getTime() >= now.getTime();
	let members: Awaited<typeof storedMembers>;
	try {
		[members] = await Promise.all([
			fetchedNow ? getGuildMemberRows(key, weekStart, db) : storedMembers,
			touched
		]);
	} catch (err) {
		logServerError('guild', 'members read failed', err);
		error(503, failed(errorCode(err)));
	}
	const view = buildGuildView(key.region, members, {
		now,
		minLevel: GUILD_MIN_LEVEL,
		weekStart,
		freshMs: MEMBER_FRESH_MS,
		retryMs: RETRY_AFTER_MS
	});
	const waitUntil = (promise: Promise<unknown>) => platform?.context?.waitUntil(promise);
	const supporters = await supporterBadges(
		view.leaderboard.map((entry) => entry.key),
		waitUntil
	);

	// The players behind the members: an extra the page does without when it fails.
	const roster = new Set(
		members.map((m) => memberKey({ region: key.region, realm: m.realm, name: m.name }))
	);
	let players: GuildPlayer[] = [];
	let viewerPrivate = false;
	try {
		// The layout has looked up the session already.
		const { session } = await parent();
		const viewerId = session?.user?.id ?? null;
		({ players, viewerPrivate } = await loadGuildPlayers(key, roster, { db, waitUntil, viewerId }));
	} catch (err) {
		logServerError('guild', 'players lookup failed', err);
	}

	return {
		key,
		guild: {
			name: guild.name,
			realmName: guild.realmName,
			faction: guild.faction,
			firstSeenAt: guild.firstSeenAt
		},
		stale: loaded.stale,
		view,
		/** Leaderboard members whose player supports the site. */
		supporters,
		/** Players with a public profile and a character in the guild, each under their main. */
		players,
		/** The viewer has a character in the guild and is not among the players, because their profile is private. */
		viewerPrivate,
		weekStart,
		discordInstallUrl: discordInstallUrl(env.DISCORD_APPLICATION_ID)
	};
};
