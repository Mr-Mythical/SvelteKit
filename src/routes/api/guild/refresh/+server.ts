import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { guildKeyFrom } from '$lib/calculations/guildView';
import { getGuild } from '$lib/db/guilds';
import { refreshGuildMembers, type RefreshProgress } from '$lib/server/guildService';
import { logServerError } from '$lib/server/logger';
import { isBotUserAgent } from '$lib/bots';

/**
 * POST /api/guild/refresh  { region, realm, guild }
 *
 * Looks up the next small batch of a stored guild's members on Battle.net.
 * The guild page calls it until `remaining` is 0, reloading between calls,
 * so a new guild fills in while the visitor watches.
 */
export const POST: RequestHandler = async ({ request }) => {
	// Crawlers that run scripts would otherwise spend the Battle.net budget.
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}
	let body: Record<string, unknown> | null = null;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		// Handled below.
	}
	const text = (value: unknown) => (typeof value === 'string' ? value : '');
	const key = body ? guildKeyFrom(text(body.region), text(body.realm), text(body.guild)) : null;
	if (!key) return apiError('Unknown guild', 400);

	// Only guilds someone opened: the page stores the roster first. A database
	// failure here is ours, not Battle.net's, so it gets its own message.
	try {
		if (!(await getGuild(key))) return apiError('Open the guild page first', 404);
	} catch (error) {
		logServerError('guild/refresh', 'guild lookup failed', error);
		return apiError('Could not load this guild right now', 503);
	}

	try {
		return apiOk<RefreshProgress>(await refreshGuildMembers(key));
	} catch (error) {
		logServerError('guild/refresh', 'member lookups failed', error);
		return apiError('Battle.net is not responding right now', 503);
	}
};
