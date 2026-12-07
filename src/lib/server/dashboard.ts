/**
 * The signed-in home page: the account's main character with its week at a
 * glance, the characters to switch between, and the saved team whose best
 * key the page looks up. The main is the one the player picked, else the
 * highest score on the account.
 */
import type { Dashboard, DashboardCharacter } from '$lib/account/types';
import { summarizeMain } from '$lib/calculations/dashboard';
import { memberKey, parseMemberKey } from '$lib/calculations/teamPlan';
import { isTitleRegion, type TitleRegion } from '$lib/calculations/titleCutoff';
import { teamSummary } from '$lib/calculations/savedTeam';
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import { knownScores, type KnownScore } from '$lib/db/playerCollection';
import { listSavedTeams } from '$lib/db/savedTeams';
import { listScoreGoals, type ScoreGoal } from '$lib/db/scoreGoals';
import { getUserProfile } from '$lib/db/users';
import { accountCharacters } from './account';
import { characterKeyFrom, loadCharacterProfile } from './characterProfile';
import { realmSlug } from './characterRuns';
import { getRegionTitle } from './raiderioSeason';
import { logServerError } from './logger';

/** Key in user_profiles.preferences: the main character's `region:realm:name`. */
export const MAIN_PREFERENCE = 'mainCharacter';
/** Characters offered in the main switcher. */
export const SWITCHER_LIMIT = 12;

function preferredMain(preferences: unknown): string | null {
	if (!preferences || typeof preferences !== 'object') return null;
	const value = (preferences as Record<string, unknown>)[MAIN_PREFERENCE];
	return typeof value === 'string' ? value : null;
}

/**
 * The region an account plays in: its main character's, else the region most
 * of its characters are in. Null without characters.
 */
export async function accountRegion(userId: string): Promise<TitleRegion | null> {
	const [profile, stored] = await Promise.all([
		getUserProfile(userId),
		getStoredCharacters(userId)
	]);
	const main = parseMemberKey(preferredMain(profile?.preferences) ?? '');
	if (main && isTitleRegion(main.region)) return main.region;
	const counts = new Map<string, number>();
	for (const c of stored) counts.set(c.region, (counts.get(c.region) ?? 0) + 1);
	const top = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
	return top && isTitleRegion(top) ? top : null;
}

function goalFor(goals: ScoreGoal[], main: DashboardCharacter): ScoreGoal | null {
	const name = main.name.toLowerCase();
	return (
		goals.find(
			(g) =>
				g.region === main.region &&
				realmSlug(g.realm) === main.realm &&
				g.characterName.toLowerCase() === name
		) ?? null
	);
}

function soft<T>(what: string, fallback: T) {
	return (error: unknown): T => {
		logServerError('dashboard', `${what} failed`, error);
		return fallback;
	};
}

export async function loadDashboard(userId: string, now: Date = new Date()): Promise<Dashboard> {
	const [stored, profile, goals, teams] = await Promise.all([
		getStoredCharacters(userId),
		getUserProfile(userId).catch(soft('profile lookup', null)),
		listScoreGoals(userId, now).catch(soft('goal lookup', [] as ScoreGoal[])),
		listSavedTeams(userId).catch(soft('team lookup', []))
	]);
	const scores = await knownScores(
		stored.map((c) => ({
			region: c.region,
			realm: c.realmSlug,
			name: c.characterName.toLowerCase()
		}))
	).catch(soft('score lookup', new Map<string, KnownScore>()));

	const characters: DashboardCharacter[] = accountCharacters(stored, scores).map((c) => ({
		...c,
		key: memberKey({ region: c.region, realm: c.realm, name: c.name })
	}));
	const chosen = preferredMain(profile?.preferences);
	const main =
		characters.find((c) => c.key === chosen) ??
		characters.find((c) => c.score !== null) ??
		characters[0] ??
		null;

	const latestWithMain = main ? teams.find((t) => t.members.includes(main.key)) : undefined;
	const team = latestWithMain ?? teams[0];
	const dashboard: Dashboard = {
		characters: characters.slice(0, SWITCHER_LIMIT),
		main: null,
		team: team ? teamSummary(team) : null
	};
	if (!main) return dashboard;
	// The main stays in the switcher even when it is not among the top characters.
	if (!dashboard.characters.some((c) => c.key === main.key)) dashboard.characters.push(main);

	const key = characterKeyFrom(main.region, main.realm, main.name);
	const [character, title] = await Promise.all([
		key
			? loadCharacterProfile(key, { now }).catch(soft('main character load', null))
			: Promise.resolve(null),
		isTitleRegion(main.region) ? getRegionTitle(main.region, now) : Promise.resolve(null)
	]);

	const goal = goalFor(goals, main);
	const summary = character
		? summarizeMain({
				region: main.region,
				score: character.data.score,
				runs: character.data.runs,
				weekRuns: character.data.weekRuns ?? [],
				hasMythicPlus: character.data.hasMythicPlus,
				weekGain: character.week?.gain ?? null,
				goal,
				cutoffs: title?.cutoffs ?? null,
				trend: title?.trend ?? null,
				now
			})
		: null;

	dashboard.main = {
		...main,
		score: character ? character.data.score : main.score,
		summary,
		stale: character?.stale ?? false
	};
	return dashboard;
}
