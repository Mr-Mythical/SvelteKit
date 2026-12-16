import type { RequestHandler } from './$types';
import { apiError, apiOk } from '$lib/server/apiResponses';
import { requireSession } from '$lib/server/requireSession';
import { handleApiError, logServerWarn } from '$lib/server/logger';
import { parseJsonBody, parseScoreGoalBody } from '$lib/server/requestBody';
import { checkCharacter } from '$lib/server/characterRuns';
import { characterKeyFrom } from '$lib/server/characterProfile';
import { ownsCharacter } from '$lib/server/characterViewer';
import { isCharacterHidden, type CharacterKey } from '$lib/db/characterSnapshots';
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import {
	deleteScoreGoal,
	getScoreGoalRows,
	listScoreGoals,
	MAX_GOALS_PER_USER,
	recordGoalScore,
	saveScoreGoal
} from '$lib/db/scoreGoals';

/** Scores older than this are re-fetched when the goal list is read. */
const SCORE_STALE_MS = 10 * 60 * 1000;
/**
 * The most stale goals one read refreshes. Each refresh is a few Battle.net
 * requests plus a profile to parse and store, and a request may make at most
 * 50 subrequests in 10 ms of CPU, so 20 goals at once would not fit. The
 * rest keep their stored score until a later read.
 */
const MAX_REFRESHES_PER_READ = 3;

/**
 * Picks up to `count` goals at random. Oldest-first would not do: only a
 * successful check moves lastCheckedAt, so a goal whose character was renamed
 * or deleted would stay the oldest and hold a slot on every read, and the
 * healthy goals behind it would never be refreshed. A random pick reaches
 * every stale goal sooner or later.
 */
function pickRefreshBatch<T>(stale: readonly T[], count: number): T[] {
	const pool = [...stale];
	const picked = Math.min(count, pool.length);
	// The first steps of a Fisher-Yates shuffle: each goal is equally likely.
	for (let i = 0; i < picked; i++) {
		const j = i + Math.floor(Math.random() * (pool.length - i));
		[pool[i], pool[j]] = [pool[j], pool[i]];
	}
	return pool.slice(0, picked);
}

type ScoreLookup =
	| { status: 'ok'; score: number }
	| { status: 'none' }
	| { status: 'hidden' }
	| { status: 'error' };

/** Shown, with a 404, for a hidden character to anyone but its owner, as its page does. */
const HIDDEN = "This character's owner has hidden their page.";

/**
 * True when the character's page is hidden and the user does not own it.
 * Such a character is not there for anyone but its owner: a goal would show
 * its class and score on the calculator and in Discord. The roster is read
 * only for a hidden character.
 */
async function hiddenFromUser(key: CharacterKey, userId: string): Promise<boolean> {
	if (!(await isCharacterHidden(key))) return false;
	return !ownsCharacter(await getStoredCharacters(userId), key);
}

/**
 * A character's score from its Battle.net season profile, which is stored
 * too and so also keeps the character's weekly rows. A character with no
 * runs this season is 'ok' with a score of 0; 'none' means Battle.net has
 * no such character, 'hidden' that its owner hid it from this user (checked
 * before any Battle.net request), 'error' that Battle.net did not answer.
 */
async function lookUpScore(
	userId: string,
	region: string,
	realm: string,
	characterName: string,
	now: Date
): Promise<ScoreLookup> {
	const key = characterKeyFrom(region, realm, characterName);
	if (!key) return { status: 'none' };
	if (await hiddenFromUser(key, userId)) return { status: 'hidden' };
	const check = await checkCharacter(key, { now });
	if (check.status === 'ok') return { status: 'ok', score: check.profile.score };
	return { status: check.status === 'none' ? 'none' : 'error' };
}

/**
 * GET /api/score-goals
 *
 * The signed-in user's goals. Up to MAX_REFRESHES_PER_READ stale scores,
 * picked at random, are refreshed from Battle.net first, which is also what
 * records weekly progress. A failed refresh keeps the stored score rather
 * than failing the request.
 */
export const GET: RequestHandler = async ({ locals }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;
	const userId = auth.session.user.id;

	try {
		const now = new Date();
		const rows = await getScoreGoalRows(userId);
		const stale = pickRefreshBatch(
			rows.filter((r) => now.getTime() - r.lastCheckedAt.getTime() > SCORE_STALE_MS),
			MAX_REFRESHES_PER_READ
		);

		await Promise.all(
			stale.map(async (row) => {
				try {
					// A character hidden since keeps its stored score: no new data is read for it.
					const lookup = await lookUpScore(userId, row.region, row.realm, row.characterName, now);
					if (lookup.status !== 'ok') return;
					await recordGoalScore(row, lookup.score, now);
				} catch (error) {
					logServerWarn('api/score-goals', `score refresh failed for goal ${row.id}`, error);
				}
			})
		);

		return apiOk({ goals: await listScoreGoals(userId, now), maxGoals: MAX_GOALS_PER_USER });
	} catch (error) {
		return handleApiError('api/score-goals', error, 'Failed to load score goals');
	}
};

/**
 * POST /api/score-goals  { characterName, realm, region, targetScore, className? }
 *
 * Creates a goal, or updates the target when one already exists for the character.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;
	const userId = auth.session.user.id;

	try {
		const parsed = await parseJsonBody(request, parseScoreGoalBody);
		if (parsed instanceof Response) return parsed;

		// A new goal past the limit is refused before any Battle.net request.
		// saveScoreGoal checks again under its lock, so two saves at once
		// still cannot both take the last place.
		const existing = await getScoreGoalRows(userId);
		const isUpdate = existing.some(
			(row) =>
				row.region === parsed.region &&
				row.realm === parsed.realm &&
				row.characterName === parsed.characterName
		);
		if (!isUpdate && existing.length >= MAX_GOALS_PER_USER) {
			return apiError(`You can track up to ${MAX_GOALS_PER_USER} goals`, 409);
		}

		const lookup = await lookUpScore(
			userId,
			parsed.region,
			parsed.realm,
			parsed.characterName,
			new Date()
		);
		if (lookup.status === 'hidden') return apiError(HIDDEN, 404);
		if (lookup.status === 'none') {
			return apiError('Could not find that character on Battle.net', 422);
		}
		if (lookup.status === 'error') {
			return apiError('Battle.net is not responding right now. Try again shortly.', 503);
		}

		const outcome = await saveScoreGoal(userId, { ...parsed, currentScore: lookup.score });
		if (outcome === 'limit-reached') {
			return apiError(`You can track up to ${MAX_GOALS_PER_USER} goals`, 409);
		}

		return apiOk({ goals: await listScoreGoals(userId), maxGoals: MAX_GOALS_PER_USER });
	} catch (error) {
		return handleApiError('api/score-goals', error, 'Failed to save score goal');
	}
};

/** DELETE /api/score-goals?id=123 */
export const DELETE: RequestHandler = async ({ url, locals }) => {
	const auth = await requireSession(locals);
	if ('response' in auth) return auth.response;

	const id = Number(url.searchParams.get('id'));
	if (!Number.isInteger(id) || id <= 0) return apiError('Invalid goal id', 400);

	try {
		await deleteScoreGoal(auth.session.user.id, id);
		return apiOk({ success: true });
	} catch (error) {
		return handleApiError('api/score-goals', error, 'Failed to remove score goal');
	}
};
