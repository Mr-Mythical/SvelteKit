import type { RequestHandler } from './$types';
import { env } from '$lib/server/privateEnv';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError, logServerWarn } from '$lib/server/logger';
import { weekStartFor } from '$lib/calculations/goalPlan';
import {
	claimGuildPost,
	dueGuildPosts,
	markGuildPost,
	removeGuildPost
} from '$lib/db/discordGuildPosts';
import {
	isRetryableDiscordStatus,
	sendChannelMessage,
	type DiscordResult
} from '$lib/server/discord/api';
import { buildGuildWeekly } from '$lib/server/discord/guildPost';
import { hasCronSecret } from '$lib/server/cronAuth';
import { isRegion } from '$lib/calculations/regions';
import { WEEK_MS } from '$lib/calculations/titleCutoff';

const DEFAULT_BATCH = 10;
// One Discord request per channel; the message itself is built from stored
// data. Stays well under the free plan's 50 subrequests.
const MAX_BATCH = 20;
/** A guild whose members aren't all checked since the reset is posted anyway after this long. */
const MAX_WAIT_MS = 12 * 60 * 60 * 1000;
/**
 * Marks a post whose last try failed briefly (a rate limit, a Discord outage)
 * and is waiting for its one more try.
 */
const RETRY_PREFIX = 'retry_';
/**
 * What Discord answers for a channel the bot can no longer post in: 403 when
 * the bot was removed from the server or lost its permissions there, 404 when
 * the channel was deleted. Nobody can run `/guild-post stop` in a server the
 * bot has left, so such a post is stopped here rather than fail every week.
 */
const GONE_STATUSES = new Set([403, 404]);

/**
 * POST /api/discord/guild-weekly?region=eu[&limit=10]
 * Authorization: Bearer <DISCORD_CRON_SECRET>
 *
 * Posts last week's guild leaderboard to each channel set up with
 * `/guild-post set` in the region, once every max-level member of the guild
 * has been looked up since the reset (that closes last week's numbers), or 12
 * hours after the reset. Call it every hour or so after the reset, with
 * /api/collect/guilds, and keep calling while `remaining` is true.
 *
 * A channel is claimed for the week before the message is sent, so a failed
 * write afterwards or a call cut off part-way can't post it twice. The claim
 * only moves a channel that is still due, so two calls that overlap and read
 * the same channel post it once: the one that loses the claim skips it.
 * When Discord answers 403 or 404 (the bot was removed, lost its permissions
 * or the channel is gone), or the guild is no longer stored, the channel's
 * weekly post is stopped and counted in `removed`, not `failed`: it will not
 * come back on its own, and a server admin can set it up again with
 * `/guild-post set`. Any other refusal is kept in `last_error` and counted
 * in `failed`. When it is rate limited or briefly fails, the mark is undone
 * and the channel gets one more try on the next scheduled call: the
 * response then has `remaining` false and `retryLater` true. A rate limit,
 * or two such failures in a row, also ends the batch there.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	const secret = env.DISCORD_CRON_SECRET;
	const botToken = env.DISCORD_BOT_TOKEN;
	if (!secret || !botToken) return apiError('Weekly messages are not configured', 503);
	if (!hasCronSecret(request, secret)) return apiError('Unauthorized', 401);

	const region = url.searchParams.get('region')?.toLowerCase() ?? '';
	if (!isRegion(region)) return apiError('Invalid region', 400);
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
		let removed = 0;
		let retryLater = false;
		let failuresInARow = 0;

		/** Record the channel's week; false (and logged) when the write fails. */
		const mark = async (channelId: string, week: Date, error: string | null) => {
			try {
				await markGuildPost(channelId, week, error);
				return true;
			} catch (err) {
				logServerWarn('api/discord/guild-weekly', `could not mark ${channelId}`, err);
				return false;
			}
		};

		/**
		 * Stop a channel's weekly post for good. When the delete fails, the
		 * week is marked with the error instead and counted as failed, so the
		 * next week tries the delete again.
		 */
		const stop = async (channelId: string, reason: string) => {
			try {
				await removeGuildPost(channelId);
				logServerWarn(
					'api/discord/guild-weekly',
					`stopped the weekly post for ${channelId} (${reason})`
				);
				removed += 1;
			} catch (err) {
				logServerWarn('api/discord/guild-weekly', `could not stop ${channelId}`, err);
				await mark(channelId, weekStart, reason);
				failed += 1;
			}
		};

		for (const post of due.slice(0, limit)) {
			let message;
			try {
				message = await buildGuildWeekly(post.key, weekStart, now);
			} catch (err) {
				// Marked so one broken channel can't stall the queue.
				logServerWarn('api/discord/guild-weekly', `post failed for ${post.channelId}`, err);
				await mark(post.channelId, weekStart, 'failed');
				failed += 1;
				continue;
			}
			if (!message) {
				// Guild rows are never deleted, so a missing guild will not come back.
				await stop(post.channelId, 'guild_missing');
				continue;
			}

			// Claim the channel first; without the claim nothing is posted.
			let claimed: boolean;
			try {
				claimed = await claimGuildPost(post.channelId, weekStart);
			} catch (err) {
				logServerWarn('api/discord/guild-weekly', `could not claim ${post.channelId}`, err);
				retryLater = true;
				break;
			}
			// Another call claimed it first and posts it.
			if (!claimed) continue;
			let result: DiscordResult;
			try {
				result = await sendChannelMessage(botToken, post.channelId, message);
			} catch (err) {
				logServerWarn('api/discord/guild-weekly', `post failed for ${post.channelId}`, err);
				result = { ok: false, status: 0 };
			}
			if (result.ok) {
				posted += 1;
				failuresInARow = 0;
				continue;
			}

			const error = `http_${result.status}`;
			if (GONE_STATUSES.has(result.status)) {
				await stop(post.channelId, error);
				failuresInARow = 0;
				continue;
			}
			const retryable = isRetryableDiscordStatus(result.status);
			const triedAgain = post.lastError?.startsWith(RETRY_PREFIX) ?? false;
			if (retryable && !triedAgain) {
				logServerWarn(
					'api/discord/guild-weekly',
					`Discord answered ${result.status}; trying ${post.channelId} again later`,
					result.detail
				);
				// Back to the week it had, so it is due again.
				const previous = post.lastPostedWeek ?? new Date(weekStart.getTime() - WEEK_MS);
				await mark(post.channelId, previous, `${RETRY_PREFIX}${error}`);
				retryLater = true;
			} else {
				// Refused for good, or failed again on its second try: done for the week.
				await mark(post.channelId, weekStart, error);
				failed += 1;
			}
			if (!retryable) {
				failuresInARow = 0;
				continue;
			}
			// One channel's failure moves on to the next; a rate limit or a second
			// failure in a row means Discord itself, so stop for now.
			failuresInARow += 1;
			if (result.status === 429 || failuresInARow >= 2) {
				retryLater = true;
				break;
			}
		}
		// After a brief failure the next try waits for the next scheduled call,
		// rather than come straight back to Discord.
		return apiOk({
			posted,
			failed,
			removed,
			retryLater,
			remaining: !retryLater && due.length > limit
		});
	} catch (error) {
		return handleApiError('api/discord/guild-weekly', error, 'Weekly guild posts failed');
	}
};
