import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import {
	characterPath,
	currentRaidSummaries,
	GRADIENT_SHARE_PARAM
} from '$lib/calculations/characterProfile';
import { RAIDS, bossGuidePath, currentSeasonBosses } from '$lib/types/bossData';
import {
	characterKeyFrom,
	CRAWLER_FRESH_FOR_MS,
	loadCharacterProfile,
	REFRESH_AFTER_MS,
	type CharacterProfileData
} from '$lib/server/characterProfile';
import { isBotUserAgent } from '$lib/bots';
import { getCharacterViewer, ownsCharacter } from '$lib/server/characterViewer';
import { loadCharacterCommunity } from '$lib/server/characterCommunity';
import {
	getCharacterSnapshot,
	setCharacterHidden,
	type CharacterKey
} from '$lib/db/characterSnapshots';
import { getKnownCharacter, sitemapListing } from '$lib/db/playerCollection';
import { getStoredCharacters } from '$lib/data/myWow/userCharacters';
import { deleteScoreGoal, getScoreGoalRows, saveScoreGoal } from '$lib/db/scoreGoals';
import { getLinkByUser, setReminders } from '$lib/db/discordLinks';
import { getRegionTitle } from '$lib/server/raiderioSeason';
import { isTitleRegion, titleOutlook } from '$lib/calculations/titleCutoff';
import { memberKey } from '$lib/calculations/teamPlan';
import { hasSupporterBadge } from '$lib/server/supporterBadges';
import { loadCharacterAccount } from '$lib/server/publicProfile';
import { logServerError } from '$lib/server/logger';
import { realmName } from '$lib/server/siteSearch';
import { sitemapCharacterLimit } from '$lib/server/characterSitemap';

const NOT_FOUND =
	'No character by that name on that realm. Check the spelling and the region, or the character may have been renamed or moved.';
const HIDDEN = "This character's owner has hidden their page.";
const UNAVAILABLE = 'Battle.net is not responding right now. Try again in a minute.';
const DATABASE_DOWN = "This page can't be loaded right now. Try again in a minute.";
const MIN_GOAL = 100;
const MAX_GOAL = 5000;

function keyFor(params: { region: string; realm: string; name: string }) {
	const key = characterKeyFrom(params.region, params.realm, params.name);
	if (!key) error(404, NOT_FOUND);
	return key;
}

/**
 * How a crawler's request may load a character. Fetching one from Battle.net
 * costs API calls and database writes, and crawlers follow links from
 * character to character, so a crawler has a character fetched only when it
 * is on the sitemap's list (at most once a day). Any other character is served
 * as stored, however old. With the character sitemap turned off
 * (CHARACTER_SITEMAP_MAX=0) no character is listed. Without a list to go by
 * (never built, or before migration 0017), the once-a-day rule applies to
 * every character.
 */
async function crawlerOptions(
	key: CharacterKey
): Promise<{ storedOnly: true } | { freshForMs: number }> {
	if (sitemapCharacterLimit() === 0) return { storedOnly: true };
	return (await sitemapListing(key)) === 'unlisted'
		? { storedOnly: true }
		: { freshForMs: CRAWLER_FRESH_FOR_MS };
}

async function sessionUserId(event: RequestEvent): Promise<string | null> {
	const session = await (event.locals.auth?.() ?? event.locals.getSession?.());
	return session?.user?.id ?? null;
}

export const load: PageServerLoad = async (event) => {
	const { params, url } = event;
	const key = keyFor(params);

	// One URL per character: lowercase realm slug and name. The query (a
	// gradient share link's `?gradient`) goes along.
	const canonical = characterPath(key.region, key.realm, key.name);
	if (decodeURIComponent(url.pathname) !== decodeURIComponent(canonical)) {
		redirect(301, canonical + url.search);
	}

	const { session } = await event.parent();
	const viewerId = session?.user?.id ?? null;
	// A crawler's listing is looked up while the viewer is: one wait, not two.
	const crawler = isBotUserAgent(event.request.headers.get('user-agent'));
	const listing = crawler ? crawlerOptions(key) : null;
	// A failure is handled where the listing is awaited, below.
	listing?.catch(() => {});
	const viewer = await getCharacterViewer(viewerId, key);
	if (viewer.hidden && !viewer.owner) error(404, HIDDEN);

	let profile;
	let storedOnly = false;
	try {
		// A person gets the stored copy at once; their page asks for a fetch
		// when that copy is due (the refresh action).
		const options = listing ? await listing : { deferFetch: true };
		storedOnly = 'storedOnly' in options;
		profile = await loadCharacterProfile(key, options);
	} catch (err) {
		console.error('[character] load failed:', err);
		error(502, UNAVAILABLE);
	}
	if (!profile) {
		// A crawler that may not have this character fetched: a short page from
		// what rosters and leaderboards told us, kept out of search results.
		let known = null;
		try {
			known = storedOnly ? await getKnownCharacter(key) : null;
		} catch {
			// Logged where it failed. Not a 404: the page may well exist.
			error(503, DATABASE_DOWN);
		}
		if (!known) error(404, NOT_FOUND);
		// A gradient link (shared from Gradient Grinder) still previews the
		// account's gradient, from what is stored.
		const account =
			url.searchParams.has(GRADIENT_SHARE_PARAM) && !viewer.hidden
				? await loadCharacterAccount(key, known.displayName, { viewerId: null }).catch((err) => {
						logServerError('character', 'account lookup failed', err);
						return null;
					})
				: null;
		const gradientScores = account?.public && account.scores.length ? account.scores : null;
		return {
			pending: { key, ...known, realmName: realmName(key.region, key.realm), gradientScores }
		};
	}

	// Boss names link to our guides: Mythic once Heroic is down, otherwise Heroic.
	const raids = currentRaidSummaries(
		profile.data.raids,
		Object.values(RAIDS)
			.filter((raid) => raid.current)
			.map((raid) => raid.name),
		currentSeasonBosses().map((boss) => ({ name: boss.name, slug: boss.slug }))
	).map((raid) => ({
		...raid,
		bosses: raid.bosses.map((boss) => ({
			...boss,
			href: boss.slug ? bossGuidePath(boss.slug, boss.kills.HEROIC ? 'mythic' : 'heroic') : null
		}))
	}));

	const [community, regionTitle, supporter, account] = await Promise.all([
		loadCharacterCommunity(key),
		isTitleRegion(key.region) ? getRegionTitle(key.region) : Promise.resolve(null),
		hasSupporterBadge(memberKey(key), (promise) => event.platform?.context?.waitUntil(promise)),
		// The account the character is on, for its gradient: an extra the page does
		// without when it fails. A hidden page is part of no profile.
		viewer.hidden
			? null
			: loadCharacterAccount(key, profile.data.armory.name, { viewerId }).catch((err) => {
					logServerError('character', 'account lookup failed', err);
					return null;
				})
	]);
	// How far the score is from the season title (top 0.1% of the region).
	const title =
		regionTitle && profile.data.hasMythicPlus
			? titleOutlook(profile.data.score, regionTitle.trend)
			: null;

	return {
		pending: null,
		profile,
		raids,
		viewer,
		community,
		title,
		supporter,
		/** The account the character is on, when its player signed in here and shows it. */
		account,
		refreshAfterMs: REFRESH_AFTER_MS
	};
};

export const actions: Actions = {
	refresh: async ({ params }) => {
		const key = keyFor(params);
		try {
			const profile = await loadCharacterProfile(key, { refresh: true });
			if (!profile) return fail(404, { message: NOT_FOUND });
			if (profile.stale) return fail(503, { message: UNAVAILABLE });
		} catch (err) {
			console.error('[character] refresh failed:', err);
			return fail(503, { message: UNAVAILABLE });
		}
		return { refreshed: true };
	},

	setGoal: async (event) => {
		const key = keyFor(event.params);
		const userId = await sessionUserId(event);
		if (!userId) return fail(401, { message: 'Sign in to track a goal.' });

		const target = Number((await event.request.formData()).get('target'));
		if (!Number.isInteger(target) || target < MIN_GOAL || target > MAX_GOAL) {
			return fail(400, { message: `Pick a target between ${MIN_GOAL} and ${MAX_GOAL}.` });
		}
		const stored = await getCharacterSnapshot<CharacterProfileData>(key);
		if (!stored) return fail(404, { message: NOT_FOUND });

		const result = await saveScoreGoal(userId, {
			region: key.region,
			realm: key.realm,
			characterName: key.name,
			className: stored.data.armory.characterClass,
			targetScore: target,
			currentScore: stored.score
		});
		if (result === 'limit-reached') {
			return fail(409, { message: 'You already track 20 goals. Remove one on the calculator.' });
		}
		return { goalSaved: target };
	},

	removeGoal: async (event) => {
		const key = keyFor(event.params);
		const userId = await sessionUserId(event);
		if (!userId) return fail(401, { message: 'Sign in first.' });
		const goal = (await getScoreGoalRows(userId)).find(
			(g) => g.region === key.region && g.realm === key.realm && g.characterName === key.name
		);
		if (goal) await deleteScoreGoal(userId, goal.id);
		return { goalRemoved: true };
	},

	setHidden: async (event) => {
		const key = keyFor(event.params);
		const userId = await sessionUserId(event);
		if (!userId) return fail(401, { message: 'Sign in first.' });
		// Ownership comes from the stored Battle.net roster, never from the form.
		if (!ownsCharacter(await getStoredCharacters(userId), key)) {
			return fail(403, { message: 'Only the owner of this character can change that.' });
		}
		const hidden = (await event.request.formData()).get('hidden') === '1';
		await setCharacterHidden(key, userId, hidden);
		return { hidden };
	},

	reminders: async (event) => {
		const userId = await sessionUserId(event);
		if (!userId) return fail(401, { message: 'Sign in first.' });
		const link = await getLinkByUser(userId);
		if (!link) return fail(400, { message: 'Link Discord first with /link.' });
		const enabled = (await event.request.formData()).get('enabled') === '1';
		await setReminders(link.discordUserId, enabled);
		return { reminders: enabled };
	}
};
