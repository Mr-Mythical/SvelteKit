/** The weekly guild leaderboard message, from stored guild data only. */
import { buildGuildView, guildPath, type GuildKey } from '$lib/calculations/guildView';
import { WEEK_MS } from '$lib/calculations/titleCutoff';
import { GUILD_MIN_LEVEL, getGuild, getGuildMemberRows } from '$lib/db/guilds';
import { MEMBER_FRESH_MS, RETRY_AFTER_MS } from '$lib/server/guildService';
import { SITE_ORIGIN } from '$lib/seo';
import type { DiscordMessage } from './api';
import { formatGuildWeekly } from './format';

const GAINERS_SHOWN = 5;
const TOP_SHOWN = 10;

/**
 * Last week's biggest gains and the current top scores of a guild, for the
 * week that starts at `weekStart`. Null when the guild is not stored.
 */
export async function buildGuildWeekly(
	key: GuildKey,
	weekStart: Date,
	now: Date = new Date()
): Promise<DiscordMessage | null> {
	const guild = await getGuild(key);
	if (!guild) return null;
	const lastWeek = new Date(weekStart.getTime() - WEEK_MS);
	const view = buildGuildView(key.region, await getGuildMemberRows(key, lastWeek), {
		now,
		minLevel: GUILD_MIN_LEVEL,
		weekStart: lastWeek,
		freshMs: MEMBER_FRESH_MS,
		retryMs: RETRY_AFTER_MS,
		maxGainers: GAINERS_SHOWN
	});
	return {
		content: formatGuildWeekly({
			guildName: guild.name,
			realmName: guild.realmName,
			region: key.region,
			weekOf: lastWeek,
			gainers: view.gainers,
			top: view.leaderboard.slice(0, TOP_SHOWN),
			url: `${SITE_ORIGIN}${guildPath(key)}`
		})
	};
}
