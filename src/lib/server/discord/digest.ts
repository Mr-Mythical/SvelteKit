/**
 * Builds the per-goal lines the bot shows for a linked user: refreshed score,
 * progress and the keys to time next. Shared by `/goals` and the weekly message.
 */
import { planKeysForGoal, weekStartFor } from '$lib/calculations/goalPlan';
import { WEEK_MS } from '$lib/calculations/titleCutoff';
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import { getCharacterWeeks } from '$lib/db/characterSnapshots';
import { hiddenAmong } from '$lib/db/publicProfiles';
import { getGoalWeek, getScoreGoalRows, recordGoalScore } from '$lib/db/scoreGoals';
import { checkCharacter, planTargetFor, runsFromProfile } from '$lib/server/characterRuns';
import { characterKeyFrom } from '$lib/server/characterProfile';
import { ownsCharacter } from '$lib/server/characterViewer';
import { logServerWarn } from '$lib/server/logger';
import { realmName } from '$lib/server/siteSearch';
import type { GoalLine } from './format';

/**
 * Goals looked up per digest. Each is one or two Battle.net requests (more
 * when Battle.net asks for a retry), and the weekly message sends several
 * digests in one call under Workers' limit of 50 subrequests, so keep this
 * small.
 */
export const DIGEST_MAX_GOALS = 5;

export interface DigestOptions {
	/** Only goals in this region. */
	region?: string;
	/** Skip goals already reached. */
	unreachedOnly?: boolean;
	/** `last-week` at reset time, `this-week` when asked mid-week. */
	compare: 'this-week' | 'last-week';
	maxGoals?: number;
	/**
	 * The most goals the caller can afford to look up. When more would be
	 * looked up, nothing is, and the digest comes back with `overBudget`, so
	 * the caller can leave the user for a call with room for them rather than
	 * send a shortened message.
	 */
	maxLookups?: number;
	/**
	 * Caps Battle.net's retries after a 429 or 503 for each lookup. A caller
	 * that counts its subrequests passes 0, so a lookup costs at most its
	 * plain requests, and a failed goal shows as unavailable this time.
	 */
	maxRetries?: number;
	now?: Date;
}

export interface GoalDigest {
	/** The goals shown, each looked up again. */
	goals: GoalLine[];
	/** Goals that matched the options, shown or not. */
	total: number;
	/** Battle.net lookups started, each one or more subrequests. */
	lookups: number;
	/** Set when `maxLookups` was too few: `goals` is empty and nothing was looked up. */
	overBudget?: boolean;
}

type GoalRow = Awaited<ReturnType<typeof getScoreGoalRows>>[number];

/**
 * Unreached goals first, the closest to their target (by the last stored
 * score) first, so the goals a player can finish soonest are the ones shown
 * when there are more than fit. Reached goals follow, oldest first.
 */
function byClosestToTarget(a: GoalRow, b: GoalRow): number {
	const reachedA = a.achievedAt !== null;
	const reachedB = b.achievedAt !== null;
	if (reachedA !== reachedB) return reachedA ? 1 : -1;
	if (reachedA) return 0;
	return a.targetScore - a.currentScore - (b.targetScore - b.currentScore);
}

/**
 * The goals the user may see: a goal on a character whose owner hid its page
 * is left out unless the user owns that character, as a hidden page is never
 * shown to anyone else. Both checks fail closed (they throw), before any
 * lookup, so nothing of a hidden character is shown when they can't be made.
 */
async function visibleGoals(userId: string, rows: GoalRow[]): Promise<GoalRow[]> {
	const keyed = rows.map((row) => ({
		row,
		key: characterKeyFrom(row.region, row.realm, row.characterName)
	}));
	const keys = keyed.flatMap(({ key }) => (key ? [key] : []));
	if (keys.length === 0) return rows;
	const hidden = await hiddenAmong(keys);
	const isHidden = (key: (typeof keyed)[number]['key']) =>
		key !== null && hidden.has(`${key.region}:${key.realm}:${key.name}`);
	if (!keyed.some(({ key }) => isHidden(key))) return rows;
	// Only read the roster when a goal is on a hidden character.
	const stored = await getStoredCharacters(userId);
	return keyed
		.filter(({ key }) => !isHidden(key) || ownsCharacter(stored, key!))
		.map(({ row }) => row);
}

export async function buildGoalDigest(userId: string, options: DigestOptions): Promise<GoalDigest> {
	const now = options.now ?? new Date();
	let rows = await getScoreGoalRows(userId);
	if (options.region) rows = rows.filter((row) => row.region === options.region);
	if (options.unreachedOnly) rows = rows.filter((row) => row.achievedAt === null);
	rows = await visibleGoals(userId, rows);
	const total = rows.length;
	// A stable sort, so goals equally close keep the order they were made in.
	rows = rows
		.slice()
		.sort(byClosestToTarget)
		.slice(0, options.maxGoals ?? DIGEST_MAX_GOALS);
	if (options.maxLookups !== undefined && rows.length > options.maxLookups) {
		return { goals: [], total, lookups: 0, overBudget: true };
	}

	let lookups = 0;
	const gainLabel = options.compare === 'last-week' ? 'last week' : 'this week';
	/** The stored score with no plan, for a goal whose lookup failed. */
	const unavailable = (row: GoalRow): GoalLine => ({
		characterName: row.characterName,
		realm: row.realm,
		region: row.region,
		targetScore: row.targetScore,
		gainLabel,
		score: row.currentScore,
		gain: null,
		plan: null,
		lookupFailed: true
	});

	const readLine = async (row: GoalRow, skip: boolean): Promise<GoalLine> => {
		const key = characterKeyFrom(row.region, row.realm, row.characterName);
		const base = {
			characterName: row.characterName,
			realm: row.realm,
			realmName: realmName(row.region, key?.realm ?? row.realm),
			region: row.region,
			targetScore: row.targetScore,
			gainLabel
		};
		if (skip) return { ...unavailable(row), ...base };

		// The lookup is stored, which closes last week's row on the first check after a reset.
		if (key) lookups += 1;
		const check = key ? await checkCharacter(key, { now, maxRetries: options.maxRetries }) : null;
		const character =
			check?.status === 'ok' ? runsFromProfile(check.profile, row.characterName) : null;
		if (!key || !character) {
			return {
				...base,
				score: row.currentScore,
				gain: null,
				plan: null,
				lookupFailed: check?.status === 'error'
			};
		}

		let gain: number | null = null;
		try {
			await recordGoalScore(row, character.score, now);
			const thisWeek = weekStartFor(row.region, now);
			const compareWeek =
				options.compare === 'last-week' ? new Date(thisWeek.getTime() - WEEK_MS) : thisWeek;
			const week = (await getCharacterWeeks(key)).find(
				(w) => w.weekStart.getTime() === compareWeek.getTime()
			);
			if (week) {
				gain = Math.round((week.endScore - week.baselineScore) * 10) / 10;
			} else {
				// Goals checked before weekly rows were kept per character. Last week
				// ends at its last stored score: today's score would add gains made
				// since the reset. This week's last score is the one just stored.
				const goalWeek = await getGoalWeek(row.id, compareWeek);
				if (goalWeek) {
					const end = options.compare === 'last-week' ? goalWeek.endScore : character.score;
					gain = Math.round((end - goalWeek.baselineScore) * 10) / 10;
				}
			}
		} catch (error) {
			logServerWarn('discord/digest', `failed to record score for goal ${row.id}`, error);
		}

		const plan =
			character.score >= row.targetScore
				? null
				: planKeysForGoal(
						character.runs,
						planTargetFor(character.runs, character.score, row.targetScore)
					);
		return { ...base, score: character.score, gain, plan, lookupFailed: false };
	};

	// A goal's failure stays on its own line, so the digest only throws when the
	// goals themselves, or which of them are hidden, can't be read, before any
	// lookup: the weekly message counts its subrequests on that.
	const lineFor = async (row: GoalRow, skip = false): Promise<GoalLine> => {
		try {
			return await readLine(row, skip);
		} catch (error) {
			logServerWarn('discord/digest', `failed to build the line for goal ${row.id}`, error);
			return unavailable(row);
		}
	};

	if (rows.length === 0) return { goals: [], total, lookups };
	// The first lookup on its own: on a fresh isolate it reads and caches the
	// season (and the Battle.net token), which the others would each read again
	// if they all started at once, and each read is another subrequest. When it
	// fails, Battle.net is struggling: the others are not tried, so an outage
	// costs one lookup rather than one (and a season read) per goal.
	const first = await lineFor(rows[0]);
	const rest = await Promise.all(
		rows.slice(1).map((row) => lineFor(row, first.lookupFailed === true))
	);
	return { goals: [first, ...rest], total, lookups };
}
