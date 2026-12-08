/**
 * The Mythic+ scores of a signed-in account's characters, kept fresh a small
 * batch of Battle.net lookups at a time. Gradient Grinder needs the score of
 * every character on the account, not only of the ones somebody opened.
 */
import type { AccountCharacter } from '$lib/account/types';
import { getStoredCharacters, type StoredCharacter } from '$lib/data/myWow/userCharacters';
import {
	claimLookups,
	lookupKey,
	lookupStates,
	type LookupCandidate,
	type LookupState
} from '$lib/db/accountLookups';
import type { CharacterKey, UserDb } from '$lib/db/characterSnapshots';
import type { ClaimedMember, LookupDue } from '$lib/db/guilds';
import { getUserDb } from '$lib/db/userDb';
import { weekStartFor } from '$lib/calculations/goalPlan';
import { accountCharacters } from './account';
import {
	blizzardReaders,
	lookUpClaimed,
	lookupDue,
	REFRESH_BATCH,
	type Readers,
	type RefreshProgress
} from './guildService';
import { logServerError } from './logger';

/**
 * While the page is open, a character is looked up again after this long,
 * and always once after each weekly reset.
 */
export const ACCOUNT_FRESH_MS = 60 * 60 * 1000;
/** When the player asks for it, a character is looked up again after this long. */
export const ASKED_FRESH_MS = 5 * 60 * 1000;

/** The lowercase key a stored character goes by in known_characters. */
export const characterKeyOf = (c: StoredCharacter): CharacterKey => ({
	region: c.region,
	realm: c.realmSlug,
	name: c.characterName.toLowerCase()
});
const keyOf = characterKeyOf;

/**
 * When a lookup of a character in this region is due. Unasked, a character
 * is looked up again after `freshMs` and after each weekly reset.
 */
export function accountLookupDue(
	region: string,
	now: Date,
	asked: boolean,
	freshMs: number = ACCOUNT_FRESH_MS
): LookupDue {
	if (!asked) return lookupDue(region, now, freshMs);
	// Asked for: a failed lookup waits no longer than an answered one.
	const recent = now.getTime() - ASKED_FRESH_MS;
	return {
		staleBefore: new Date(Math.max(recent, weekStartFor(region, now).getTime())),
		retryBefore: new Date(recent)
	};
}

/** The same rule the database applies when it claims a lookup (lookupIsDue). */
export function isLookupDue(state: LookupState | undefined, due: LookupDue): boolean {
	const before = (at: Date | null | undefined, limit: Date) =>
		!at || at.getTime() < limit.getTime();
	return before(state?.checkedAt, due.staleBefore) && before(state?.triedAt, due.retryBefore);
}

export interface ScoredCharacter extends AccountCharacter {
	/** Battle.net has answered for this character at least once. */
	checked: boolean;
}

export interface AccountScores {
	/** Highest score first. */
	characters: ScoredCharacter[];
	/** Characters waiting for a Battle.net check. */
	due: number;
	/** Characters Battle.net has not answered for yet. */
	unchecked: number;
	/** The oldest of the characters' last checks; null when none was checked. */
	checkedAt: Date | null;
}

/**
 * These characters with the scores the site has for them, and how fresh the
 * scores are. `freshMs` is how old a score may get before a lookup is due.
 */
export function scoredCharacters(
	stored: StoredCharacter[],
	states: Map<string, LookupState>,
	now: Date,
	freshMs: number = ACCOUNT_FRESH_MS
): AccountScores {
	let due = 0;
	let oldest: Date | null = null;
	const checked = new Set<string>();
	for (const character of stored) {
		const key = lookupKey(keyOf(character));
		const state = states.get(key);
		if (isLookupDue(state, accountLookupDue(character.region, now, false, freshMs))) due += 1;
		if (!state?.checkedAt) continue;
		checked.add(key);
		if (!oldest || state.checkedAt < oldest) oldest = state.checkedAt;
	}
	const characters = accountCharacters(stored, states).map((character) => ({
		...character,
		checked: checked.has(
			lookupKey({
				region: character.region,
				realm: character.realm,
				name: character.name.toLowerCase()
			})
		)
	}));
	return { characters, due, unchecked: stored.length - checked.size, checkedAt: oldest };
}

/** The account's characters with the scores the site has, and how fresh they are. */
export async function loadAccountScores(
	userId: string,
	opts: { now?: Date; db?: UserDb } = {}
): Promise<AccountScores> {
	const stored = await getStoredCharacters(userId);
	const states = await lookupStates(stored.map(keyOf), opts.db ?? getUserDb());
	return scoredCharacters(stored, states, opts.now ?? new Date());
}

/**
 * Look up the next batch of the account's characters that are due: never
 * checked first, then the longest unchecked. A failed lookup stays marked as
 * tried, so a page that keeps calling until nothing remains does not retry
 * it in a loop.
 */
export async function refreshAccountScores(
	userId: string,
	opts: {
		/** The player asked for a refresh: look up again sooner. */
		asked?: boolean;
		/** Unasked: how old a score may get before it is looked up again. */
		freshMs?: number;
		/** Characters to leave alone, as `region:realm:name`. */
		skip?: ReadonlySet<string>;
		limit?: number;
		now?: Date;
		db?: UserDb;
		readersFor?: (region: string) => Readers;
	} = {}
): Promise<RefreshProgress> {
	const now = opts.now ?? new Date();
	const db = opts.db ?? getUserDb();
	const limit = opts.limit ?? REFRESH_BATCH;
	const readersFor = opts.readersFor ?? blizzardReaders;

	const stored = await getStoredCharacters(userId);
	const states = await lookupStates(stored.map(keyOf), db);
	const waiting: (LookupCandidate & { checked: number })[] = [];
	for (const character of stored) {
		const key = keyOf(character);
		if (opts.skip?.has(lookupKey(key))) continue;
		const state = states.get(lookupKey(key));
		const due = accountLookupDue(character.region, now, opts.asked ?? false, opts.freshMs);
		if (!isLookupDue(state, due)) continue;
		waiting.push({
			...key,
			displayName: character.characterName,
			className: character.className,
			level: character.level,
			due,
			checked: state?.checkedAt?.getTime() ?? 0
		});
	}
	waiting.sort((a, b) => a.checked - b.checked || a.name.localeCompare(b.name));
	const picked = waiting.slice(0, limit).map(({ checked: _checked, ...candidate }) => candidate);
	const progress: RefreshProgress = {
		updated: 0,
		failed: 0,
		remaining: waiting.length - picked.length
	};
	if (picked.length === 0) return progress;

	const byRegion = new Map<string, ClaimedMember[]>();
	for (const claimed of await claimLookups(picked, now, db)) {
		const list = byRegion.get(claimed.region);
		if (list) list.push(claimed);
		else byRegion.set(claimed.region, [claimed]);
	}
	for (const [region, claimed] of byRegion) {
		try {
			const looked = await lookUpClaimed(region, claimed, { now, db, readers: readersFor(region) });
			progress.updated += looked.updated;
			progress.failed += looked.failed;
		} catch (error) {
			// Battle.net is down for this region: they stay marked as tried.
			logServerError('accountScores', `lookups failed for ${region}`, error);
			progress.failed += claimed.length;
		}
	}
	return progress;
}
