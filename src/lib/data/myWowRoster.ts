import { getValidBattleNetUserToken, type BattleNetTokenState } from '$lib/data/myWow/bnetAccount';
import {
	getStoredCharacters,
	replaceStoredCharacters,
	type CharacterUpsertInput,
	type StoredCharacter
} from '$lib/data/myWow/userCharacters';
import { statementChunks } from '$lib/db/_helpers';
import { knownScores, type KnownScore } from '$lib/db/playerCollection';
import { logServerError } from '$lib/server/logger';
import { blizzardScoreSource, fetchWithRateLimit } from '$lib/server/scoreSources';
import type { Region } from '$lib/types/realms';

// Server-only helper that returns the signed-in user's WoW character roster.
//
// Storage layering:
//   1. Process-local Map cache (fast path, short TTL).
//   2. Postgres `user_characters` table (persisted across cold starts).
//   3. Battle.net profile API (only on explicit refresh, never on a read).
//
// auth.ts starts a refresh on sign-in and keeps it alive with waitUntil, so
// the usual logged-in path just reads the stored DB rows.
//
// Subrequests: the free Workers plan allows 50 per request. A refresh makes
// 4 region calls, one guild call per max-level character and some score
// lookups, so both are capped by a shared call budget (SYNC_CALL_BUDGET);
// characters past it keep their stored guild and stored score. A read makes
// no Battle.net call except a few score lookups (READ_SCORE_LOOKUPS) for
// characters the site has no score for yet. A refresh looks scores up live
// first, so a key timed a minute ago shows; a read uses the stored ones.

export interface RosterCharacter {
	characterName: string;
	realm: string; // slug
	realmName: string;
	region: Region;
	level: number;
	className: string | null;
	raceName: string | null;
	faction: 'ALLIANCE' | 'HORDE' | null;
	guildName?: string | null;
	guildRealm?: string | null;
	guildRegion?: string | null;
	score?: number | null;
}

export interface RosterResult {
	characters: RosterCharacter[];
	/**
	 * False when the sign-in lacks the WoW profile scope and there are no
	 * characters to show. With saved characters it stays true, so they are
	 * still listed; `needsReauth` then says a new sign-in is needed.
	 */
	hasScope: boolean;
	hasAccount: boolean;
	/**
	 * The player has to sign in to Battle.net again before a refresh can
	 * work: the sign-in has expired, or it lacks the WoW profile scope.
	 */
	needsReauth: boolean;
	/**
	 * A refresh was asked for but Battle.net did not fully answer: the
	 * characters (or some of them) are the saved roster, not a fresh one.
	 */
	stale: boolean;
}

const REGIONS: readonly Region[] = ['us', 'eu', 'kr', 'tw'];
const MEMORY_TTL_MS = 10 * 60 * 1000;

/**
 * Only characters at the current max level are kept. Other places that
 * filter a roster by level use the same number.
 */
const MAX_CHARACTER_LEVEL = 90;
const GUILD_FETCH_CONCURRENCY = 5;
const SCORE_FETCH_CONCURRENCY = 5;
const SCORE_CACHE_TTL_MS = 30 * 60 * 1000;
const SCORE_NULL_CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * Battle.net subrequests one refresh may make: the region calls (each
 * charged with its retry), then guild calls (no retry), then score lookups.
 * A score lookup retries a 429/503 twice inside the score source, so one
 * rate-limited batch can add SCORE_FETCH_CONCURRENCY * 2 = 10 more before
 * the lookups stop (see liveScores). 34 + 10 leaves room under the limit of
 * 50 for the token refresh, the app token and the database.
 */
const SYNC_CALL_BUDGET = 34;
/** One retry per region call: a region that still fails keeps its stored characters. */
const REGION_MAX_RETRIES = 1;
/** Live score lookups one roster read may make. */
const READ_SCORE_LOOKUPS = 8;

/** Most entries kept in each in-memory cache, so a busy isolate stays small. */
const ROSTER_CACHE_MAX = 500;
const SCORE_CACHE_MAX = 5000;

/** Battle.net calls left in this request. */
type CallBudget = { left: number };

function takeCall(budget: CallBudget, cost = 1): boolean {
	if (budget.left < cost) return false;
	budget.left -= cost;
	return true;
}

/** `scored`: every character's score is filled in (none left for a later request). */
type CacheEntry = { value: RosterCharacter[]; scored: boolean; fetchedAt: number };
const rosterCache = new Map<string, CacheEntry>();

type ScoreCacheEntry = {
	score: number | null;
	fetchedAt: number;
};

const scoreCache = new Map<string, ScoreCacheEntry>();

/** Sets a cache entry as the newest, and drops the oldest past `max`. */
function boundedSet<V>(map: Map<string, V>, key: string, value: V, max: number): void {
	map.delete(key);
	map.set(key, value);
	while (map.size > max) {
		const oldest = map.keys().next().value;
		if (oldest === undefined) break;
		map.delete(oldest);
	}
}

/** A fresh cached roster, or undefined. An expired entry is dropped. */
function cachedRoster(userId: string): CacheEntry | undefined {
	const cached = rosterCache.get(userId);
	if (!cached) return undefined;
	if (Date.now() - cached.fetchedAt < MEMORY_TTL_MS) return cached;
	rosterCache.delete(userId);
	return undefined;
}

/**
 * `fetchedAt` is when the roster itself was read. Filling in scores later
 * passes the entry's own time, so the entry still expires on time and the
 * next read picks up a refresh made in another isolate.
 */
function cacheRoster(
	userId: string,
	value: RosterCharacter[],
	scored: boolean,
	fetchedAt = Date.now()
): void {
	boundedSet(rosterCache, userId, { value, scored, fetchedAt }, ROSTER_CACHE_MAX);
}

/** A fresh cached score, or undefined. An expired entry is dropped. */
function cachedScore(key: string): ScoreCacheEntry | undefined {
	const cached = scoreCache.get(key);
	if (!cached) return undefined;
	const ttl = cached.score === null ? SCORE_NULL_CACHE_TTL_MS : SCORE_CACHE_TTL_MS;
	if (Date.now() - cached.fetchedAt <= ttl) return cached;
	scoreCache.delete(key);
	return undefined;
}

function characterKey(character: RosterCharacter): string {
	return `${character.region}-${character.realm}-${character.characterName.toLowerCase()}`;
}

/** Scores the site already has for these characters (known_characters), in one query per chunk. */
async function storedScores(characters: RosterCharacter[]): Promise<Map<string, KnownScore>> {
	const keys = characters.map((c) => ({
		region: c.region,
		realm: c.realm,
		name: c.characterName.toLowerCase()
	}));
	try {
		const maps = await Promise.all(statementChunks(keys).map((chunk) => knownScores(chunk)));
		return new Map(maps.flatMap((m) => [...m]));
	} catch (error) {
		logServerError('myWowRoster', 'stored score lookup failed', error);
		return new Map();
	}
}

/**
 * A lookup without a score is only an answer when Battle.net said so: a 200
 * without a rating, or a 404 for a character with no Mythic+ profile. A 429,
 * a 5xx or a timeout says nothing about the character.
 */
function isDefinitiveMiss(lookup: { attempts: { status: number | null }[] }): boolean {
	const status = lookup.attempts.at(-1)?.status ?? null;
	return status === 200 || status === 404;
}

/**
 * Live Battle.net lookups while the budget lasts. Returns the characters
 * that got no definite answer: past the budget, or a 429, a 5xx or a
 * timeout. Each lookup retries a 429/503 inside the score source, so after a
 * batch with such a failure no more lookups go out in this request: a
 * rate-limited Battle.net would make every one of them three subrequests.
 */
async function liveScores(
	characters: RosterCharacter[],
	budget: CallBudget
): Promise<RosterCharacter[]> {
	const unanswered: RosterCharacter[] = [];
	const allowed: RosterCharacter[] = [];
	for (const character of characters) {
		if (takeCall(budget)) allowed.push(character);
		else unanswered.push(character);
	}

	for (let i = 0; i < allowed.length; i += SCORE_FETCH_CONCURRENCY) {
		const batch = allowed.slice(i, i + SCORE_FETCH_CONCURRENCY);
		let failed = false;
		await Promise.all(
			batch.map(async (character) => {
				// Battle.net's score, the one shown in game. lookup never throws.
				const lookup = await blizzardScoreSource.lookup(
					character.region,
					character.realm,
					character.characterName
				);
				const score = lookup.result?.score ?? null;
				if (score !== null || isDefinitiveMiss(lookup)) {
					character.score = score;
					boundedSet(
						scoreCache,
						characterKey(character),
						{ score, fetchedAt: Date.now() },
						SCORE_CACHE_MAX
					);
				} else {
					// Not cached: the next request asks again instead of showing
					// no score for ten minutes.
					unanswered.push(character);
					failed = true;
				}
			})
		);
		if (failed) {
			unanswered.push(...allowed.slice(i + SCORE_FETCH_CONCURRENCY));
			budget.left = 0;
			break;
		}
	}
	return unanswered;
}

/** Fills in scores from this isolate's cache; returns the characters it had none for. */
function cachedScores(characters: RosterCharacter[]): RosterCharacter[] {
	const rest: RosterCharacter[] = [];
	for (const character of characters) {
		const cached = cachedScore(characterKey(character));
		if (cached) character.score = cached.score;
		else rest.push(character);
	}
	return rest;
}

/** Fills in the scores the site has stored; returns the characters it had none for. */
async function knownCharacterScores(characters: RosterCharacter[]): Promise<RosterCharacter[]> {
	if (characters.length === 0) return characters;
	const known = await storedScores(characters);
	const rest: RosterCharacter[] = [];
	for (const character of characters) {
		const stored = known.get(
			`${character.region}:${character.realm}:${character.characterName.toLowerCase()}`
		);
		if (stored?.score && stored.score > 0) character.score = stored.score;
		else rest.push(character);
	}
	return rest;
}

/**
 * Fill in `score` on each character. A read takes it from this isolate's
 * cache, else from the scores the site has stored, else with a live
 * Battle.net lookup while the budget lasts. With `preferLive` (a refresh) the
 * live lookup comes first, since a stored score can be days old; the cache
 * and the stored score are used only for characters past the budget or whose
 * lookup got no definite answer. Returns whether every character got an
 * answer; when not, the rest have `score: null` for this response only.
 */
async function enrichScores(
	characters: RosterCharacter[],
	budget: CallBudget,
	preferLive = false
): Promise<boolean> {
	let pending = characters;
	if (preferLive && pending.length > 0) pending = await liveScores(pending, budget);
	pending = await knownCharacterScores(cachedScores(pending));
	if (!preferLive && pending.length > 0) pending = await liveScores(pending, budget);
	for (const character of pending) character.score = null;
	return pending.length === 0;
}

type GuildInfo = { guildName: string | null; guildRealm: string | null };

/**
 * Guild of each max-level character, from the character profile endpoint
 * (the roster endpoint has none). Only characters whose lookup answered are
 * in the map: a failed or skipped lookup must not read as "not in a guild".
 */
async function fetchGuildInfo(
	token: string,
	region: Region,
	characters: RosterCharacter[],
	budget: CallBudget
): Promise<Map<string, GuildInfo>> {
	const result = new Map<string, GuildInfo>();
	const eligible = characters.filter((c) => c.level >= MAX_CHARACTER_LEVEL && takeCall(budget));

	// Process in batches to avoid rate limiting.
	for (let i = 0; i < eligible.length; i += GUILD_FETCH_CONCURRENCY) {
		const batch = eligible.slice(i, i + GUILD_FETCH_CONCURRENCY);
		await Promise.all(
			batch.map(async (char) => {
				try {
					const res = await fetchWithRateLimit(
						`https://${region}.api.blizzard.com/profile/wow/character/${encodeURIComponent(char.realm)}/${encodeURIComponent(char.characterName.toLowerCase())}?namespace=profile-${region}&locale=en_US`,
						{
							headers: { Authorization: `Bearer ${token}` }
						},
						// No retry: a failed lookup keeps the stored guild, so a retry
						// would only spend subrequests.
						{ timeoutMs: 4500, maxRetries: 0 }
					);
					if (!res.ok) return;
					const data = (await res.json()) as BlizzCharacterResponse;
					result.set(characterKey(char), {
						guildName: data.guild?.name ?? null,
						guildRealm: data.guild?.realm?.slug ?? null
					});
				} catch {
					// Left out of the map: the stored guild is kept.
				}
			})
		);
	}
	return result;
}

type BlizzProfileResponse = {
	wow_accounts?: Array<{
		characters?: Array<{
			name?: string;
			level?: number;
			realm?: { slug?: string; name?: string };
			playable_class?: { name?: string };
			playable_race?: { name?: string };
			faction?: { type?: 'ALLIANCE' | 'HORDE' };
		}>;
	}>;
};

// Guild info comes from the individual character profile endpoint, not the roster endpoint.
type BlizzCharacterResponse = {
	guild?: { name?: string; realm?: { slug?: string; name?: string } };
};

/**
 * One region's answer. `none`: Battle.net said the player has no WoW
 * account there (404). `failed`: no answer (an error status after retries,
 * a timeout or a bad body), so what is stored for the region is kept.
 */
type RegionResult =
	| { status: 'ok'; characters: RosterCharacter[] }
	| { status: 'none' }
	| { status: 'failed' };

async function fetchRegion(
	token: string,
	region: Region,
	stored: Map<string, RosterCharacter>,
	budget: CallBudget
): Promise<RegionResult> {
	takeCall(budget, 1 + REGION_MAX_RETRIES);
	let payload: BlizzProfileResponse;
	try {
		const response = await fetchWithRateLimit(
			`https://${region}.api.blizzard.com/profile/user/wow?namespace=profile-${region}&locale=en_US`,
			{
				headers: {
					Authorization: `Bearer ${token}`,
					'Battlenet-Namespace': `profile-${region}`
				}
			},
			{ timeoutMs: 4500, maxRetries: REGION_MAX_RETRIES }
		);
		if (response.status === 404) return { status: 'none' };
		if (!response.ok) {
			logServerError(
				'myWowRoster',
				`region ${region} failed status=${response.status}`,
				new Error(`status ${response.status}`)
			);
			return { status: 'failed' };
		}
		payload = (await response.json()) as BlizzProfileResponse;
	} catch (error) {
		logServerError('myWowRoster', `region ${region} failed`, error);
		return { status: 'failed' };
	}

	const characters: RosterCharacter[] = [];
	for (const account of payload.wow_accounts ?? []) {
		for (const character of account.characters ?? []) {
			const name = character.name;
			const realmSlug = character.realm?.slug;
			const level = character.level ?? 0;
			if (!name || !realmSlug || level < MAX_CHARACTER_LEVEL) continue;
			characters.push({
				characterName: name,
				realm: realmSlug,
				realmName: character.realm?.name ?? realmSlug,
				region,
				level,
				className: character.playable_class?.name ?? null,
				raceName: character.playable_race?.name ?? null,
				faction: character.faction?.type ?? null,
				guildName: null,
				guildRealm: null,
				guildRegion: null
			});
		}
	}

	const guildMap = await fetchGuildInfo(token, region, characters, budget);
	for (const char of characters) {
		const guild = guildMap.get(characterKey(char));
		if (guild) {
			char.guildName = guild.guildName;
			char.guildRealm = guild.guildRealm;
			char.guildRegion = guild.guildName ? region : null;
		} else {
			// No answer this time: keep the guild we already know.
			const known = stored.get(characterKey(char));
			char.guildName = known?.guildName ?? null;
			char.guildRealm = known?.guildRealm ?? null;
			char.guildRegion = known?.guildRegion ?? null;
		}
	}
	return { status: 'ok', characters };
}

function sortRoster(list: RosterCharacter[]): RosterCharacter[] {
	return [...list].sort((a, b) => {
		if (b.level !== a.level) return b.level - a.level;
		return a.characterName.localeCompare(b.characterName);
	});
}

function dedupe(list: RosterCharacter[]): RosterCharacter[] {
	const seen = new Set<string>();
	const out: RosterCharacter[] = [];
	for (const character of list) {
		const key = characterKey(character);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(character);
	}
	return out;
}

function fromStored(row: StoredCharacter): RosterCharacter {
	return {
		characterName: row.characterName,
		realm: row.realmSlug,
		realmName: row.realmName,
		region: row.region,
		level: row.level,
		className: row.className,
		raceName: row.raceName,
		faction: row.faction,
		guildName: row.guildName ?? null,
		guildRealm: row.guildRealm ?? null,
		guildRegion: row.guildRegion ?? null,
		score: null
	};
}

function hasProfileScope(scope: string | null): boolean {
	return (scope ?? '').split(/\s+/).includes('wow.profile');
}

/**
 * How a sync ended. `ok`: Battle.net answered and the roster was saved;
 * `partial` when some regions failed and their stored characters were kept.
 * `empty`: every region answered but no max-level character came back.
 * Nothing is written then, and stored rows stay: an empty answer is more
 * likely a Battle.net hiccup than every character gone, and the old code
 * kept them too. A refresh that lists at least one character replaces the
 * rows of every region that answered. `failed`: no region answered, or the token could not
 * be read.
 */
type SyncResult =
	| { status: 'ok'; characters: RosterCharacter[]; partial: boolean; scored: boolean }
	| { status: 'empty' }
	| { status: 'noAccount' }
	| { status: 'expired'; hasScope: boolean }
	| { status: 'noScope' }
	| { status: 'failed' };

async function syncRoster(
	userId: string,
	budget: CallBudget,
	wantScores: boolean
): Promise<SyncResult> {
	let tokenInfo: BattleNetTokenState;
	try {
		tokenInfo = await getValidBattleNetUserToken(userId);
	} catch (error) {
		logServerError('myWowRoster', 'token read failed', error);
		return { status: 'failed' };
	}
	if (tokenInfo.status === 'none') return { status: 'noAccount' };
	if (tokenInfo.status === 'expired') {
		return { status: 'expired', hasScope: hasProfileScope(tokenInfo.scope) };
	}
	if (!hasProfileScope(tokenInfo.scope)) return { status: 'noScope' };
	const token = tokenInfo.token;

	// The stored roster keeps the guilds of characters whose guild lookup
	// fails, and the characters of a region that fails.
	let stored: RosterCharacter[] = [];
	let storedRead = true;
	try {
		stored = (await getStoredCharacters(userId)).map(fromStored);
	} catch (error) {
		storedRead = false;
		logServerError('myWowRoster', 'stored roster read failed', error);
	}
	const storedByKey = new Map(stored.map((c) => [characterKey(c), c]));

	const perRegion = await Promise.all(
		REGIONS.map((region) => fetchRegion(token, region, storedByKey, budget))
	);
	const answered = REGIONS.filter((_, i) => perRegion[i].status !== 'failed');
	const failed = REGIONS.filter((_, i) => perRegion[i].status === 'failed');
	const fresh = perRegion.flatMap((r) => (r.status === 'ok' ? r.characters : []));

	if (answered.length === 0) return { status: 'failed' };
	if (fresh.length === 0) return failed.length > 0 ? { status: 'failed' } : { status: 'empty' };

	const maxLevelCharacters = sortRoster(
		dedupe([
			...fresh,
			...stored.filter((c) => failed.includes(c.region) && c.level >= MAX_CHARACTER_LEVEL)
		])
	);
	const scored = wantScores ? await enrichScores(maxLevelCharacters, budget, true) : false;

	try {
		// Only the regions that answered are replaced.
		const written = maxLevelCharacters.filter((c) => answered.includes(c.region));
		await replaceStoredCharacters(
			userId,
			written.map<CharacterUpsertInput>((character) => ({
				region: character.region,
				realmSlug: character.realm,
				realmName: character.realmName,
				characterName: character.characterName,
				level: character.level,
				className: character.className,
				raceName: character.raceName,
				faction: character.faction,
				guildName: character.guildName ?? null,
				guildRealm: character.guildRealm ?? null,
				guildRegion: character.guildRegion ?? null
			})),
			answered
		);
	} catch (error) {
		logServerError('myWowRoster', 'failed to persist roster', error);
	}

	// Without the stored rows, a failed region's characters are missing from
	// this list (they are still in the DB), so it must not be served again.
	if (failed.length === 0 || storedRead) cacheRoster(userId, maxLevelCharacters, scored);
	return {
		status: 'ok',
		characters: maxLevelCharacters,
		partial: failed.length > 0,
		scored
	};
}

/**
 * Fetch a fresh roster from Battle.net across all regions and write it back to
 * the DB. Returns the new list, or `null` when Battle.net gave nothing usable
 * (we keep whatever's in the DB in that case). A region that fails keeps its
 * stored characters, and is part of the returned list.
 *
 * @throws Never — token, network, and DB errors are swallowed and surfaced as
 *         `null` or via `logServerError`.
 */
export async function refreshRosterFromBattleNet(
	userId: string
): Promise<RosterCharacter[] | null> {
	try {
		const result = await syncRoster(userId, { left: SYNC_CALL_BUDGET }, true);
		return result.status === 'ok' ? result.characters : null;
	} catch (error) {
		logServerError('myWowRoster', 'roster refresh failed', error);
		return null;
	}
}

/**
 * Returns the user's WoW character roster, preferring the in-memory cache,
 * then the DB. Battle.net's roster is fetched only when `options.refresh` is
 * set; an empty DB on a read is answered from the account state alone.
 *
 * Scores come from the isolate's cache, then the scores the site has stored,
 * then a few live lookups. Pass `scores: false` when only the characters and
 * guilds are needed: no score is looked up at all.
 *
 * `stale` is true when a refresh was asked for and Battle.net did not fully
 * answer, so the characters are (partly) the saved roster. `needsReauth`
 * means the player must sign in again: the sign-in has expired or lacks the
 * WoW profile scope. `hasScope` / `hasAccount` distinguish a missing Bnet
 * OAuth scope from no linked account at all when there is nothing to list.
 *
 * @throws When the database cannot be read and there is nothing to answer
 *         with: the API then answers with an error, which the client shows as
 *         such, rather than an empty roster that reads as "no account linked".
 */
export async function getMyWowRoster(
	userId: string,
	options: { refresh?: boolean; scores?: boolean } = {}
): Promise<RosterResult> {
	const wantScores = options.scores !== false;
	const budget: CallBudget = { left: options.refresh ? SYNC_CALL_BUDGET : READ_SCORE_LOOKUPS };
	const found = (characters: RosterCharacter[], stale = false): RosterResult => ({
		characters,
		hasScope: true,
		hasAccount: true,
		needsReauth: false,
		stale
	});

	// Fast path: in-memory cache.
	if (!options.refresh) {
		const cached = cachedRoster(userId);
		if (cached && (cached.scored || !wantScores)) return found(cached.value);
		if (cached) {
			// Scores still missing from an earlier request: fill them in now.
			const characters = cached.value.map((c) => ({ ...c }));
			const scored = await enrichScores(characters, budget);
			cacheRoster(userId, characters, scored, cached.fetchedAt);
			return found(characters);
		}
	}

	let sync: SyncResult | null = null;
	if (options.refresh) {
		sync = await syncRoster(userId, budget, wantScores);
		if (sync.status === 'ok') return found(sync.characters, sync.partial);
		// Fall through to the stored roster if the refresh produced nothing usable.
		// It is answered like a read: Battle.net is likely failing, so no more
		// live lookups than a read makes.
		budget.left = Math.min(budget.left, READ_SCORE_LOOKUPS);
	}

	// A refresh that did not reach Battle.net (or could not use it) serves the
	// saved roster as stale. One where every region answered with no
	// max-level character is not a failure.
	const stale = sync !== null && sync.status !== 'empty';
	const reauth = sync?.status === 'expired' || sync?.status === 'noScope';

	// Read the persisted roster - the default path for every request.
	const stored = sortRoster((await getStoredCharacters(userId)).map(fromStored));
	if (stored.length > 0) {
		const scored = wantScores ? await enrichScores(stored, budget) : false;
		cacheRoster(userId, stored, scored);
		return { ...found(stored, stale), needsReauth: reauth };
	}

	// DB empty - figure out the account/scope state so the UI renders the
	// correct empty message. A refresh already found it out; a read asks the
	// accounts table, not Battle.net.
	if (sync?.status === 'noAccount') return emptyRoster(false, false, false, stale);
	if (sync?.status === 'noScope') return emptyRoster(true, false, true, stale);
	if (sync?.status === 'expired') return emptyRoster(true, sync.hasScope, true, stale);

	const tokenInfo = await getValidBattleNetUserToken(userId);
	if (tokenInfo.status === 'none') return emptyRoster(false, false, false, stale);
	const hasScope = hasProfileScope(tokenInfo.scope);
	return emptyRoster(true, hasScope, tokenInfo.status === 'expired' || !hasScope, stale);
}

function emptyRoster(
	hasAccount: boolean,
	hasScope: boolean,
	needsReauth: boolean,
	stale: boolean
): RosterResult {
	return { characters: [], hasAccount, hasScope, needsReauth, stale };
}

/** Clears the in-memory caches. For tests. */
export function clearRosterCaches(): void {
	rosterCache.clear();
	scoreCache.clear();
}
