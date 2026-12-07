import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { handleApiError, logServerWarn } from '$lib/server/logger';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { getUsersDueReminder, markReminderSent } from '$lib/db/discordLinks';
import { recordUsageEvents } from '$lib/db/analytics';
import { buildGoalDigest } from '$lib/server/discord/digest';
import { formatGoalDigest } from '$lib/server/discord/format';
import { sendDirectMessage } from '$lib/server/discord/api';
import { SITE_ORIGIN } from '$lib/seo';
import { hasCronSecret } from '$lib/server/cronAuth';

const REGIONS = new Set(['us', 'eu', 'kr', 'tw']);
const DEFAULT_BATCH = 10;
const MAX_BATCH = 20;
/** Messages go out during this long after a region's reset. */
const SEND_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * POST /api/discord/weekly?region=eu[&limit=10]
 * Authorization: Bearer <DISCORD_CRON_SECRET>
 *
 * Sends the weekly reset message to linked users with an unreached goal in the
 * region. Call it from a scheduler after that region's reset (calling every
 * hour is fine), and keep calling while `remaining` is true: each call handles
 * one small batch so it stays within request limits. Each user is messaged at
 * most once per week, and only in the first day after the reset, so someone
 * who sets a goal mid-week isn't greeted with a "new week" message.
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
		let sent = 0;

		for (const link of batch) {
			try {
				const goals = await buildGoalDigest(link.userId, {
					region,
					unreachedOnly: true,
					compare: 'last-week',
					now
				});
				if (goals.length > 0) {
					const delivered = await sendDirectMessage(botToken, link.discordUserId, {
						content: formatGoalDigest(
							'New Mythic+ week. Here is where your goals stand:',
							goals,
							`Manage goals: <${SITE_ORIGIN}/rating-calculator> · \`/remind\` turns this message off.`
						)
					});
					if (delivered) sent += 1;
				}
			} catch (error) {
				logServerWarn('api/discord/weekly', `message failed for user ${link.userId}`, error);
			}
			// Mark even on failure so one unreachable user can't stall the queue.
			await markReminderSent(link.userId, now);
		}

		if (sent > 0) {
			await recordUsageEvents(
				Array.from({ length: Math.min(sent, 30) }, () => ({
					event: 'discord_reminder' as const,
					path: '/discord',
					label: region
				}))
			);
		}

		return apiOk({ region, processed: batch.length, sent, remaining: due.length > limit });
	} catch (error) {
		return handleApiError('api/discord/weekly', error, 'Failed to send weekly messages');
	}
};
