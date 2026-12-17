import type { RequestHandler } from './$types';
import { apiError } from '$lib/server/apiResponses';
import { hiddenTeamKeys, loadTeamMembers, type LoadedTeam } from '$lib/server/teamMembers';
import { MAX_TEAM_SIZE, memberKey, parseMemberKey } from '$lib/calculations/teamPlan';
import { getUserDb } from '$lib/db/userDb';
import { keptResponse } from '$lib/server/edgeCache';
import { keptKey } from '$lib/server/keptKey';
import { logServerError } from '$lib/server/logger';
import { isBotUserAgent } from '$lib/bots';

export type TeamPlanResponse = LoadedTeam;

/** How long a full answer is kept, in Cloudflare's cache and in the browser. */
const KEEP_S = 300;
/**
 * What the visitor gets. 'private' matters: the Cloudflare adapter's worker
 * stores every GET answer without private, no-cache or no-store in the edge
 * cache under the request's address and answers later requests from there
 * before this route runs, so a character hidden since would still be shown.
 */
const CLIENT_CACHE = `private, max-age=${KEEP_S}`;
/** On the copy this route keeps itself: Cloudflare's cache refuses to store private responses. */
const KEPT_CACHE = `public, max-age=${KEEP_S}`;

function teamJson(team: LoadedTeam | string, cacheControl: string): Response {
	return new Response(typeof team === 'string' ? team : JSON.stringify(team), {
		headers: { 'content-type': 'application/json', 'cache-control': cacheControl }
	});
}

/**
 * GET /api/team-plan?m=eu:tarren-mill:thrall&m=us:area-52:jaina
 *
 * Current score and best run per dungeon for up to five characters. The
 * client turns this into a ranking with `teamGainsAtLevel`.
 *
 * A full answer is kept for five minutes in Cloudflare's cache, so a repeat
 * of the same team costs no Battle.net or Raider.IO lookups. The hidden
 * check runs on every request, before the kept copy is read, and the kept
 * copy's key covers which members were hidden: hiding a page takes it out of
 * every team at once. An answer where a lookup failed is not kept anywhere:
 * Retry has to ask again rather than get the same failure back. Crawlers
 * (a /t/<code> page rendered by a search engine) get 403.
 */
export const GET: RequestHandler = async ({ url, request, platform }) => {
	// Crawlers and scripts would otherwise spend the site's Battle.net budget.
	if (isBotUserAgent(request.headers.get('user-agent'))) {
		return apiError('Not available to crawlers', 403);
	}
	const raw = url.searchParams.getAll('m');
	if (raw.length === 0) return apiError('Add at least one character', 400);
	if (raw.length > MAX_TEAM_SIZE) {
		return apiError(`A team has at most ${MAX_TEAM_SIZE} characters`, 400);
	}

	const parsed = raw.map(parseMemberKey);
	if (parsed.some((p) => p === null)) return apiError('Invalid character', 400);
	const unique = Array.from(new Map(parsed.map((p) => [memberKey(p!), p!])).values());

	const db = getUserDb();
	let hidden: Set<string>;
	try {
		hidden = await hiddenTeamKeys(unique, db);
	} catch (error) {
		// loadTeamMembers asks again and, if that fails too, reports every member as failed.
		logServerError('api/team-plan', 'hidden check failed', error);
		return teamJson(await loadTeamMembers(unique, { db }), 'no-store');
	}

	// Never the request's own address: see keptKey. The version names the team
	// and who in it is hidden now, so a change to either gets a fresh answer.
	const team = unique.map(memberKey);
	const version = `${team.join(',')}|${team.filter((key) => hidden.has(key)).join(',')}`;
	const kept = await keptKey(url, 'team', version);
	const cache = kept ? platform?.caches?.default : undefined;
	const cached = kept ? await keptResponse(cache, kept) : undefined;
	if (cached) {
		// The kept copy says 'public'; the visitor's copy must not.
		cached.headers.set('cache-control', CLIENT_CACHE);
		return cached;
	}

	const loaded = await loadTeamMembers(unique, { db, hidden });
	if (loaded.failed.length > 0) return teamJson(loaded, 'no-store');
	const text = JSON.stringify(loaded);
	if (cache && kept) {
		const put = cache.put(kept, teamJson(text, KEPT_CACHE)).catch(() => undefined);
		platform?.ctx?.waitUntil(put);
	}
	return teamJson(text, CLIENT_CACHE);
};
