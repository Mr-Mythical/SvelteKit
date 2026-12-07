import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError, logServerWarn } from '$lib/server/logger';
import { hasCronSecret } from '$lib/server/cronAuth';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { dueGuildPosts, markGuildPost } from '$lib/db/discordGuildPosts';
import { sendChannelMessage } from '$lib/server/discord/api';
import { buildGuildWeekly } from '$lib/server/discord/guildPost';

const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);
const DEFAULT_BATCH = 10;
const MAX_BATCH = 20;
/** A guild whose members aren't all checked since the reset is posted anyway after this long. */
const MAX_WAIT_MS = 12 * 60 * 60 * 1000;

/**
 * POST /api/discord/guild-weekly?region=eu[&limit=10]
 * Authorization: Bearer <DISCORD_CRON_SECRET>
 *
 * Posts last week's guild leaderboard to each channel set up with
 * `/guild-post set` in the region, once every max-level member of the guild
 * has been looked up since the reset (that closes last week's numbers), or 12
 * hours after the reset. Call it every hour or so after the reset, with
 * /api/collect/guilds, and keep calling while `remaining` is true. Each
 * channel gets one attempt per week; failures are kept in `last_error` (e.g.
 * `http_403` when the bot may not post there).
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const secret = env.DISCORD_CRON_SECRET;
	const botToken = env.DISCORD_BOT_TOKEN;
	if (!secret || !botToken) return apiError('Weekly messages are not configured', 503);
	if (!hasCronSecret(request, secret)) return apiError('Unauthorized', 401);

	const region = url.searchParams.get('region')?.toLowerCase() ?? '';
	if (!REGIONS.has(region)) return apiError('Invalid region', 400);
	const limit = Math.min(
		MAX_BATCH,
		Math.max(1, Number(url.searchParams.get('limit')) || DEFAULT_BATCH)
	);

	try {
		const now = new Date();
		const weekStart = weekStartFor(region, now);
		// One extra row tells whether another call is needed.
		const due = await dueGuildPosts(region, weekStart, limit + 1, {
			now,
			waitUntil: new Date(weekStart.getTime() + MAX_WAIT_MS)
		});
		let posted = 0;
		let failed = 0;
		for (const post of due.slice(0, limit)) {
			let error: string | null = null;
			try {
				const message = await buildGuildWeekly(post.key, weekStart, now);
				if (!message) {
					error = 'guild_missing';
				} else {
					const result = await sendChannelMessage(botToken, post.channelId, message);
					if (!result.ok) error = `http_${result.status}`;
				}
			} catch (err) {
				logServerWarn('api/discord/guild-weekly', `post failed for ${post.channelId}`, err);
				error = 'failed';
			}
			// Marked either way, so one broken channel can't stall the queue.
			await markGuildPost(post.channelId, weekStart, error);
			if (error) failed += 1;
			else posted += 1;
		}
		return apiOk({ posted, failed, remaining: due.length > limit });
	} catch (error) {
		return handleApiError('api/discord/guild-weekly', error, 'Weekly guild posts failed');
	}
};
