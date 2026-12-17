import type { RequestHandler } from './$types';
import { apiOk } from '$lib/server/apiResponses';
import { getMyWowRoster } from '$lib/data/myWowRoster';
import { requireSession } from '$lib/server/requireSession';
import { executeWclQuery, WclQueryError } from '$lib/server/wclGraphQL';
import { logServerError, logServerWarn, handleApiError } from '$lib/server/logger';
import { memoryCacheGet, memoryCacheSet } from '$lib/server/memoryCache';
import { MAX_CHARACTER_LEVEL } from '$lib/data/season';

// Returns the most recent Warcraft Logs reports of the guilds the signed-in
// user's characters are in, plus a deduplicated list of those guilds so the
// UI can offer a guild filter.
//
// The guilds come only from the user's Battle.net roster (characters of
// max level that are in a guild); without a linked account with the
// `wow.profile` scope the list is empty.

type WarcraftLogsReport = {
	code: string;
	title: string | null;
	startTime: number | null;
	endTime: number | null;
	guild: { id?: number; name?: string } | null;
	owner: { name?: string } | null;
};

type CharacterReport = {
	code: string;
	title: string;
	timestamp: number;
	guild: { name: string } | null;
	owner: { name: string };
};

type CharacterReportsResponse = {
	reports: CharacterReport[];
	guilds: { name: string; count: number }[];
};

const MAX_PERSONAL_GUILD_REPORTS_SHOWN = 6;
const MAX_GUILD_FILTERS_SHOWN = 8;
const MIN_CHARACTER_LEVEL = MAX_CHARACTER_LEVEL;
const MAX_GUILDS_QUERIED = 10;

function guildKey(region: string, realm: string, name: string): string {
	return `${region.toLowerCase()}-${realm.toLowerCase()}-${name.toLowerCase()}`;
}

const GUILD_RECENT_REPORTS_QUERY = /* GraphQL */ `
	query GuildRecentReports($name: String!, $server: String!, $region: String!) {
		reportData {
			reports(guildName: $name, guildServerSlug: $server, guildServerRegion: $region, limit: 8) {
				data {
					code
					title
					startTime
					endTime
					guild {
						id
						name
					}
					owner {
						name
					}
				}
			}
		}
	}
`;

/**
 * A guild's recent reports. `ok` is false when Warcraft Logs could not be
 * reached or answered with an HTTP error (an outage or a rate limit), so the
 * empty list is not an answer worth keeping. A GraphQL error is an answer:
 * Warcraft Logs does not know the guild, which will not change in minutes.
 */
async function fetchReportsForGuild(guild: {
	name: string;
	realm: string;
	region: string;
}): Promise<{ reports: WarcraftLogsReport[]; ok: boolean }> {
	try {
		const data = await executeWclQuery<{
			reportData?: { reports?: { data?: WarcraftLogsReport[] } };
		}>(GUILD_RECENT_REPORTS_QUERY, {
			name: guild.name,
			server: guild.realm,
			region: guild.region.toUpperCase()
		});

		return { reports: data.reportData?.reports?.data ?? [], ok: true };
	} catch (error) {
		if (error instanceof WclQueryError && error.kind === 'graphql') {
			logServerWarn('api/character-reports', 'WCL GraphQL errors for guild', {
				target: guild,
				detail: error.detail
			});
			return { reports: [], ok: true };
		}
		logServerError('api/character-reports', 'WCL fetch failed for guild', {
			target: guild,
			error
		});
		return { reports: [], ok: false };
	}
}

/** How long a full answer is kept in the isolate. */
const CHARACTER_REPORTS_TTL_MS = 5 * 60 * 1000;
/**
 * How long an answer with a failed part (the roster or a guild's reports) is
 * kept: long enough that a burst of mounts during an outage does not hammer
 * Warcraft Logs, short enough that the list fills in soon after it recovers.
 */
const INCOMPLETE_TTL_MS = 30 * 1000;

interface BuiltReports {
	payload: CharacterReportsResponse;
	/** False when the roster or any guild's reports could not be read. */
	complete: boolean;
}

export const GET: RequestHandler = async ({ locals, setHeaders }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;
	const userId = auth.session.user.id;
	const cacheKey = `character-reports:${userId}`;

	// The browser must not keep its own copy: its cache is keyed by URL alone,
	// so after a sign-out and sign-in as another account in the same browser
	// it would show the previous account's guild reports. The per-user cache
	// in the isolate makes repeat requests cheap instead.
	const cached = memoryCacheGet<BuiltReports>(cacheKey);
	if (cached) {
		setHeaders({ 'cache-control': cached.complete ? 'private, no-cache' : 'no-store' });
		return apiOk(cached.payload);
	}

	try {
		const built = await buildCharacterReports(userId);
		memoryCacheSet(cacheKey, built, built.complete ? CHARACTER_REPORTS_TTL_MS : INCOMPLETE_TTL_MS);
		setHeaders({ 'cache-control': built.complete ? 'private, no-cache' : 'no-store' });
		return apiOk(built.payload);
	} catch (error) {
		return handleApiError('api/character-reports', error);
	}
};

async function buildCharacterReports(userId: string): Promise<BuiltReports> {
	// One query per guild that the user's high-level characters are in.
	const guildTargets = new Map<string, { name: string; realm: string; region: string }>();
	let complete = true;
	try {
		// Only levels and guilds are used here, so skip the score lookups: they
		// would spend Battle.net subrequests and CPU on data this route drops.
		const roster = await getMyWowRoster(userId, { scores: false });
		for (const character of roster.characters) {
			if (character.level < MIN_CHARACTER_LEVEL || !character.guildName) continue;
			const realm = character.guildRealm ?? character.realm;
			const region = character.guildRegion ?? character.region;
			// Dedupe guilds by region+realm+guild name.
			const key = guildKey(region, realm, character.guildName);
			if (!guildTargets.has(key)) {
				guildTargets.set(key, { name: character.guildName, realm, region });
			}
		}
	} catch (error) {
		// Answer with nothing for now, but do not keep "no guilds" for long.
		complete = false;
		logServerError('api/character-reports', 'battlenet roster fetch failed', error);
	}

	if (guildTargets.size === 0) {
		return { payload: { reports: [], guilds: [] }, complete };
	}

	const guildReports = await Promise.all(
		Array.from(guildTargets.values())
			.slice(0, MAX_GUILDS_QUERIED)
			.map(async (guild) => {
				const { reports, ok } = await fetchReportsForGuild(guild);
				if (!ok) complete = false;
				return reports.map<CharacterReport>((report) => ({
					code: report.code,
					title: report.title || 'Untitled report',
					timestamp: report.startTime ?? 0,
					guild: report.guild?.name ? { name: report.guild.name } : { name: guild.name },
					owner: { name: report.owner?.name || 'Unknown' }
				}));
			})
	);

	// Dedupe by report code, keep the entry with the most recent timestamp.
	const byCode = new Map<string, CharacterReport>();
	for (const report of guildReports.flat()) {
		const existing = byCode.get(report.code);
		if (!existing || report.timestamp > existing.timestamp) {
			byCode.set(report.code, report);
		}
	}

	const reports = Array.from(byCode.values())
		.sort((a, b) => b.timestamp - a.timestamp)
		.slice(0, MAX_PERSONAL_GUILD_REPORTS_SHOWN);

	const guildCounts = new Map<string, number>();
	for (const report of reports) {
		if (report.guild?.name) {
			guildCounts.set(report.guild.name, (guildCounts.get(report.guild.name) ?? 0) + 1);
		}
	}
	const guilds = Array.from(guildCounts.entries())
		.map(([name, count]) => ({ name, count }))
		.sort((a, b) => b.count - a.count)
		.slice(0, MAX_GUILD_FILTERS_SHOWN);

	return { payload: { reports, guilds }, complete };
}
