/**
 * Lookups of characters that are not found through a guild: a signed-in
 * account's own characters. Scores and runs are kept in known_characters like
 * every other character's. A character is claimed (marked tried now) before
 * Battle.net is asked, so a second tab does not ask for the same ones, and a
 * failed lookup waits before it is tried again.
 */
import { and, eq, or } from 'drizzle-orm';
import { getUserDb, type UserDb } from './userDb';
import { knownCharacters } from './userSchema';
import { dbOperation, statementChunks } from './_helpers';
import { lookupIsDue, type ClaimedMember, type LookupDue } from './guilds';
import type { CharacterKey } from './characterSnapshots';
import type { BestRun } from '$lib/calculations/goalPlan';

export interface LookupState {
	score: number | null;
	className: string | null;
	/** The last lookup Battle.net answered. */
	checkedAt: Date | null;
	/** The last try, answered or not. */
	triedAt: Date | null;
}

/** The key lookup states are stored under: `region:realm:name`. */
export const lookupKey = (key: CharacterKey) => `${key.region}:${key.realm}:${key.name}`;

const matches = (key: CharacterKey) =>
	and(
		eq(knownCharacters.region, key.region),
		eq(knownCharacters.realm, key.realm),
		eq(knownCharacters.name, key.name)
	);

/** What the site has stored for these characters. Ones it never saw are left out. */
export function lookupStates(
	keys: CharacterKey[],
	db: UserDb = getUserDb()
): Promise<Map<string, LookupState>> {
	return dbOperation('lookupStates', async () => {
		const found = new Map<string, LookupState>();
		if (keys.length === 0) return found;
		// An account can have hundreds of characters, and each one adds three
		// values to the statement. Split the keys so no single statement grows
		// past the size that works on Cloudflare, as knownScores does.
		const chunks = statementChunks(
			keys.map((key) => ({ region: key.region, realm: key.realm, name: key.name }))
		);
		const read = await Promise.all(
			chunks.map((chunk) =>
				db
					.select({
						region: knownCharacters.region,
						realm: knownCharacters.realm,
						name: knownCharacters.name,
						score: knownCharacters.score,
						className: knownCharacters.className,
						checkedAt: knownCharacters.runsAt,
						triedAt: knownCharacters.runsCheckedAt
					})
					.from(knownCharacters)
					.where(or(...chunk.map(matches)))
			)
		);
		for (const { region, realm, name, ...state } of read.flat()) {
			found.set(lookupKey({ region, realm, name }), state);
		}
		return found;
	});
}

export interface LookupCandidate extends CharacterKey {
	displayName: string;
	className: string | null;
	level: number;
	/** When a lookup of this character is due. */
	due: LookupDue;
}

/**
 * Mark the candidates tried now and return the ones this call got: those the
 * site did not know yet, and those still due. A candidate another call
 * claimed in the meantime is left out.
 */
export function claimLookups(
	candidates: LookupCandidate[],
	now: Date,
	db: UserDb = getUserDb()
): Promise<ClaimedMember[]> {
	return dbOperation('claimLookups', async () => {
		if (candidates.length === 0) return [];
		const added = await db
			.insert(knownCharacters)
			.values(
				candidates.map(({ region, realm, name, displayName, className, level }) => ({
					region,
					realm,
					name,
					displayName,
					className,
					level,
					lastSeenAt: now,
					runsCheckedAt: now
				}))
			)
			.onConflictDoNothing()
			.returning({
				region: knownCharacters.region,
				realm: knownCharacters.realm,
				name: knownCharacters.name,
				displayName: knownCharacters.displayName
			});
		const isNew = new Set(added.map(lookupKey));
		const known = candidates.filter((candidate) => !isNew.has(lookupKey(candidate)));
		const claimed: ClaimedMember[] = added.map((row) => ({ ...row, runs: null, runsAt: null }));
		if (known.length === 0) return claimed;

		const taken = await db
			.update(knownCharacters)
			.set({ runsCheckedAt: now })
			.where(or(...known.map((c) => and(matches(c), lookupIsDue(knownCharacters, c.due)))))
			.returning({
				region: knownCharacters.region,
				realm: knownCharacters.realm,
				name: knownCharacters.name,
				displayName: knownCharacters.displayName,
				runs: knownCharacters.runs,
				runsAt: knownCharacters.runsAt
			});
		for (const row of taken) {
			claimed.push({ ...row, runs: (row.runs as BestRun[] | null) ?? null });
		}
		return claimed;
	});
}
