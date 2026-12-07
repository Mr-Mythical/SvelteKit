import { error, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import type { PageServerLoad } from './$types';
import { buildGuildView, guildKeyFrom, guildPath } from '$lib/calculations/guildView';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { GUILD_MIN_LEVEL, getGuildMemberRows, touchGuild } from '$lib/db/guilds';
import {
	errorCode,
	GuildLoadError,
	loadGuild,
	MEMBER_FRESH_MS,
	RETRY_AFTER_MS,
	type LoadedGuild
} from '$lib/server/guildService';
import { discordInstallUrl } from '$lib/server/discord/api';
import { logServerError } from '$lib/server/logger';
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

export const load: PageServerLoad = async ({ params, url, depends, platform }) => {
	depends('app:guild');
	const key = guildKeyFrom(params.region, params.realm, params.guild);
	if (!key) error(404, NOT_FOUND);

	// One URL per guild: lowercase realm and guild slugs.
	const canonical = guildPath(key);
	if (decodeURIComponent(url.pathname) !== decodeURIComponent(canonical)) {
		redirect(301, canonical);
	}

	let loaded: LoadedGuild;
	try {
		loaded = await loadGuild(key);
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
		await touchGuild(key, now);
	}

	const weekStart = weekStartFor(key.region, now);
	const members = await getGuildMemberRows(key, weekStart);
	const view = buildGuildView(key.region, members, {
		now,
		minLevel: GUILD_MIN_LEVEL,
		weekStart,
		freshMs: MEMBER_FRESH_MS,
		retryMs: RETRY_AFTER_MS
	});
	const supporters = await supporterBadges(
		view.leaderboard.map((entry) => entry.key),
		(promise) => platform?.context?.waitUntil(promise)
	);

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
		weekStart,
		discordInstallUrl: discordInstallUrl(env.DISCORD_APPLICATION_ID)
	};
};
