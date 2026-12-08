import { error, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { PageServerLoad } from './$types';
import { buildGuildView, guildKeyFrom, guildPath } from '$lib/calculations/guildView';
import type { GuildPlayer } from '$lib/calculations/guildPlayers';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { memberKey } from '$lib/calculations/teamPlan';
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import type { UserDb } from '$lib/db/characterSnapshots';
import { GUILD_MIN_LEVEL, getGuildMemberRows, touchGuild } from '$lib/db/guilds';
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
import { logServerError } from '$lib/server/logger';
import { ownProfile } from '$lib/server/publicProfile';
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

export const load: PageServerLoad = async ({ params, url, depends, platform, parent }) => {
	depends('app:guild');
	const key = guildKeyFrom(params.region, params.realm, params.guild);
	if (!key) error(404, NOT_FOUND);

	// One URL per guild: lowercase realm and guild slugs.
	const canonical = guildPath(key);
	if (decodeURIComponent(url.pathname) !== decodeURIComponent(canonical)) {
		redirect(301, canonical);
	}

	// One connection for every query of this request: connecting costs more CPU than the queries.
	let db: UserDb;
	let loaded: LoadedGuild;
	try {
		db = getUserDb();
		loaded = await loadGuild(key, { db });
	} catch (err) {
		logServerError('guild', 'load failed', err);
		const code = errorCode(err);
		if (err instanceof GuildLoadError && err.step === 'battlenet') error(502, unavailable(code));
		error(500, err instanceof GuildLoadError ? notSaved(code) : failed(code));
	}
	if (loaded.kind === 'missing') error(404, NOT_FOUND);
	if (loaded.kind === 'moved') redirect(302, guildPath(loaded.key));

	const now = new Date();
	const { guild } = loaded;
	if (now.getTime() - guild.lastViewedAt.getTime() > TOUCH_EVERY_MS) {
		await touchGuild(key, now, db);
	}

	const weekStart = weekStartFor(key.region, now);
	const members = await getGuildMemberRows(key, weekStart, db);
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
		players = await loadGuildPlayers(key, roster, { db, waitUntil, viewerId });
		// A member who is not listed because they keep their profile private is told so.
		if (viewerId && !players.some((player) => player.you)) {
			const own = await ownProfile(viewerId, db);
			if (own && !own.public) {
				const mine = await getStoredCharacters(viewerId, db);
				viewerPrivate = mine.some((c) =>
					roster.has(memberKey({ region: c.region, realm: c.realmSlug, name: c.characterName }))
				);
			}
		}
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
		/** Players with a public profile and a character in the guild, most characters here first. */
		players,
		/** The viewer has a character in the guild and is not among the players, because their profile is private. */
		viewerPrivate,
		weekStart,
		discordInstallUrl: discordInstallUrl(env.DISCORD_APPLICATION_ID)
	};
};
