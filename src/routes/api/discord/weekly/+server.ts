import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError, logServerWarn } from '$lib/server/logger';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { getUsersDueReminder, markReminderSent } from '$lib/db/discordLinks';
import { recordUsageEvents } from '$lib/db/analytics';
import { buildGoalDigest, DIGEST_MAX_GOALS } from '$lib/server/discord/digest';
import { formatGoalDigest } from '$lib/server/discord/format';
import {
	isRetryableDiscordStatus,
	sendDirectMessage,
	type DiscordResult
} from '$lib/server/discord/api';
import { SITE_ORIGIN } from '$lib/seo';
import { hasCronSecret } from '$lib/server/cronAuth';

const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);
const DEFAULT_BATCH = 10;
const MAX_BATCH = 10;
/** Messages go out during this long after a region's reset. */
const SEND_WINDOW_MS = 24 * 60 * 60 * 1000;

// Subrequests: the free Workers plan allows 50 per request, and every count
// below is a worst case, so the call can't pass it. Each goal looked up reads
// its Battle.net season profile, and a summary when there is no profile; each
// read is tried up to 3 times when Battle.net asks for a retry (429 or 503).
// Each message is two Discord requests (open the DM, then post). The 10 left
// over cover the Battle.net token and the season (index and detail, each tried
// up to 3 times) read on a fresh isolate. That read is charged again after a
// user whose lookups failed, since the next user's digest may read it again.
// (With retries turned off for these lookups, LOOKUP_COST would be 2.)
const SUBREQUEST_BUDGET = 40;
const LOOKUP_COST = 6;
const MESSAGE_COST = 2;
const SETUP_COST = 7;

/**
 * POST /api/discord/weekly?region=eu[&limit=10]
 * Authorization: Bearer <DISCORD_CRON_SECRET>
 *
 * Sends the weekly reset message to linked users with an unreached goal in the
 * region. Call it from a scheduler after that region's reset (calling every
 * hour is fine), and keep calling while `remaining` is true. Each call stops
 * taking users before the next one could pass the subrequest budget above:
 * a user whose goals would not fit is left for the next call.
 * Each user is messaged at most once per week, and only in the first day after
 * the reset, so someone who sets a goal mid-week isn't greeted with a "new
 * week" message.
 *
 * A user is marked as messaged before the message is sent, so a failed write
 * afterwards or a call cut off part-way can't send it twice. When Discord
 * refuses for good (DMs closed, no shared server) the mark stays. When it is
 * rate limited or briefly fails, the mark is undone so a later call tries
 * again (the 24-hour window caps the tries). A rate limit, or two such
 * failures in a row, ends the batch with `remaining` false and `retryLater`
 * true, so the scheduler waits for its next run rather than call again at once.
 * A user whose goals can't be read (a database error, or Battle.net failing
 * for every goal) is neither marked nor messaged, so a later call sends real
 * numbers, and counts as such a failure too.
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
		if (now.getTime() - weekStart.getTime() > SEND_WINDOW_MS) {
			return apiOk({ region, processed: 0, sent: 0, remaining: false });
		}
		// Fetch one extra row to learn whether another call is needed.
		const due = await getUsersDueReminder(region, weekStart, limit + 1);
		const batch = due.slice(0, limit);
		// Before this week's reset, so the user is due again.
		const notYetSent = new Date(weekStart.getTime() - 1);
		let processed = 0;
		let sent = 0;
		let undelivered = 0;
		/** Users left due for a later call after a brief failure. */
		let postponed = 0;
		let spent = 0;
		let outOfBudget = false;
		let retryLater = false;
		let failuresInARow = 0;

		/** Record the user's week; false (and logged) when the write fails. */
		const mark = async (userId: string, at: Date): Promise<boolean> => {
			try {
				await markReminderSent(userId, at);
				return true;
			} catch (error) {
				logServerWarn('api/discord/weekly', `could not mark user ${userId}`, error);
				return false;
			}
		};

		/**
		 * A failure that should clear up by itself. The user stays due; a second
		 * one in a row means the service itself is down, so the batch ends.
		 */
		const briefFailure = (): boolean => {
			postponed += 1;
			failuresInARow += 1;
			return failuresInARow >= 2;
		};

		for (const link of batch) {
			// Look up no more goals than the budget still covers, message included.
			const affordable = Math.min(
				DIGEST_MAX_GOALS,
				Math.floor((SUBREQUEST_BUDGET - spent - MESSAGE_COST) / LOOKUP_COST)
			);
			if (affordable < 1) {
				outOfBudget = true;
				break;
			}

			let digest;
			try {
				digest = await buildGoalDigest(link.userId, {
					region,
					unreachedOnly: true,
					compare: 'last-week',
					maxLookups: affordable,
					now
				});
			} catch (error) {
				// The goals' database read failed, before any lookup (a goal's own
				// failures are caught in the digest). Not marked: the user stays due,
				// and the 24-hour window caps the tries.
				logServerWarn('api/discord/weekly', `digest failed for user ${link.userId}`, error);
				processed += 1;
				if (briefFailure()) {
					retryLater = true;
					break;
				}
				continue;
			}
			if (digest.overBudget) {
				// Nothing was looked up; the next call starts with this user.
				outOfBudget = true;
				break;
			}
			processed += 1;
			spent += digest.lookups * LOOKUP_COST;
			if (digest.goals.length === 0) {
				await mark(link.userId, now);
				continue;
			}
			// After a failed lookup the season may not be cached, so the next
			// digest may read it again.
			if (digest.goals.some((goal) => goal.lookupFailed)) spent += SETUP_COST;
			if (digest.goals.every((goal) => goal.lookupFailed)) {
				// Battle.net failed: a message now would show no fresh numbers.
				logServerWarn(
					'api/discord/weekly',
					`Battle.net lookups failed for user ${link.userId}; trying again later`
				);
				if (briefFailure()) {
					retryLater = true;
					break;
				}
				continue;
			}

			// Claim the user first; without the claim the message is not sent.
			if (!(await mark(link.userId, now))) {
				retryLater = true;
				break;
			}
			spent += MESSAGE_COST;
			let result: DiscordResult;
			try {
				result = await sendDirectMessage(botToken, link.discordUserId, {
					content: formatGoalDigest(
						'New Mythic+ week. Here is where your goals stand:',
						digest.goals,
						`Manage goals: <${SITE_ORIGIN}/rating-calculator> · \`/remind\` turns this message off.`,
						digest.total - digest.goals.length
					)
				});
			} catch (error) {
				logServerWarn('api/discord/weekly', `message failed for user ${link.userId}`, error);
				result = { ok: false, status: 0 };
			}
			if (result.ok) {
				sent += 1;
				failuresInARow = 0;
			} else if (isRetryableDiscordStatus(result.status)) {
				logServerWarn(
					'api/discord/weekly',
					`Discord answered ${result.status}; trying user ${link.userId} again later`,
					result.detail
				);
				await mark(link.userId, notYetSent);
				// One user's failure moves on to the next, so it can't hold up the
				// queue, and the user stays due for the next call. A rate limit or a
				// second failure in a row means Discord itself: stop until the next
				// scheduled call rather than come straight back.
				if (briefFailure() || result.status === 429) {
					retryLater = true;
					break;
				}
			} else {
				undelivered += 1;
				failuresInARow = 0;
			}
		}

		if (sent > 0) {
			// Counting is best-effort: the messages are out and marked either way.
			await recordUsageEvents(
				Array.from({ length: sent }, () => ({
					event: 'discord_reminder' as const,
					path: '/discord',
					label: region
				}))
			).catch((error) => logServerWarn('api/discord/weekly', 'failed to count reminders', error));
		}

		return apiOk({
			region,
			processed,
			sent,
			undelivered,
			postponed,
			retryLater,
			remaining: !retryLater && (outOfBudget || due.length > limit)
		});
	} catch (error) {
		return handleApiError('api/discord/weekly', error, 'Failed to send weekly messages');
	}
};
