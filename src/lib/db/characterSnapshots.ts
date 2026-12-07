import { and, desc, eq } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { characterHidden, characterScoreWeeks, characterSnapshots } from './userSchema';
import { dbOperation } from './_helpers';
import { weekStartFor } from '$lib/calculations/goalPlan';

/** Lowercase region, realm slug and character name. */
export interface CharacterKey {
	region: string;
	realm: string;
	name: string;
}

export interface StoredSnapshot<T> {
	data: T;
	score: number;
	fetchedAt: Date;
}

export interface CharacterWeek {
	weekStart: Date;
	baselineScore: number;
	baselineAt: Date;
	endScore: number;
}

const MAX_WEEKS = 12;

function keyMatches(key: CharacterKey) {
	return and(
		eq(characterSnapshots.region, key.region),
		eq(characterSnapshots.realm, key.realm),
		eq(characterSnapshots.name, key.name)
	);
}

/** A database handle to share between calls, so they use one connection. */
export type UserDb = ReturnType<typeof getUserDb>;

export function getCharacterSnapshot<T>(
	key: CharacterKey,
	db: UserDb = getUserDb()
): Promise<StoredSnapshot<T> | null> {
	return dbOperation('getCharacterSnapshot', async () => {
		const [row] = await db.select().from(characterSnapshots).where(keyMatches(key));
		return row ? { data: row.data as T, score: row.score, fetchedAt: row.fetchedAt } : null;
	});
}

/**
 * Store the latest copy and update this week's score row. The week's baseline
 * is the previous stored score, so the gain covers the time since that check.
 */
export function saveCharacterSnapshot<T>(
	key: CharacterKey,
	data: T,
	score: number,
	previous: { score: number; fetchedAt: Date } | null,
	now: Date = new Date()
): Promise<void> {
	return dbOperation('saveCharacterSnapshot', async () => {
		const db = getUserDb();
		await db
			.insert(characterSnapshots)
			.values({ ...key, data, score, fetchedAt: now })
			.onConflictDoUpdate({
				target: [characterSnapshots.region, characterSnapshots.realm, characterSnapshots.name],
				set: { data, score, fetchedAt: now }
			});
		await db
			.insert(characterScoreWeeks)
			.values({
				...key,
				weekStart: weekStartFor(key.region, now),
				baselineScore: previous?.score ?? score,
				baselineAt: previous?.fetchedAt ?? now,
				endScore: score
			})
			.onConflictDoUpdate({
				target: [
					characterScoreWeeks.region,
					characterScoreWeeks.realm,
					characterScoreWeeks.name,
					characterScoreWeeks.weekStart
				],
				set: { endScore: score }
			});
	});
}

/** Recorded weeks for a character, newest first. */
export function getCharacterWeeks(
	key: CharacterKey,
	db: UserDb = getUserDb()
): Promise<CharacterWeek[]> {
	return dbOperation('getCharacterWeeks', () =>
		db
			.select({
				weekStart: characterScoreWeeks.weekStart,
				baselineScore: characterScoreWeeks.baselineScore,
				baselineAt: characterScoreWeeks.baselineAt,
				endScore: characterScoreWeeks.endScore
			})
			.from(characterScoreWeeks)
			.where(
				and(
					eq(characterScoreWeeks.region, key.region),
					eq(characterScoreWeeks.realm, key.realm),
					eq(characterScoreWeeks.name, key.name)
				)
			)
			.orderBy(desc(characterScoreWeeks.weekStart))
			.limit(MAX_WEEKS)
	);
}

export function isCharacterHidden(key: CharacterKey, db: UserDb = getUserDb()): Promise<boolean> {
	return dbOperation('isCharacterHidden', async () => {
		const [row] = await db
			.select({ name: characterHidden.name })
			.from(characterHidden)
			.where(
				and(
					eq(characterHidden.region, key.region),
					eq(characterHidden.realm, key.realm),
					eq(characterHidden.name, key.name)
				)
			);
		return Boolean(row);
	});
}

/** Hide or show a character's page. The caller checks ownership. */
export function setCharacterHidden(
	key: CharacterKey,
	userId: string,
	hidden: boolean
): Promise<void> {
	return dbOperation('setCharacterHidden', async () => {
		const db = getUserDb();
		if (hidden) {
			await db
				.insert(characterHidden)
				.values({ ...key, userId })
				.onConflictDoNothing();
		} else {
			await db
				.delete(characterHidden)
				.where(
					and(
						eq(characterHidden.region, key.region),
						eq(characterHidden.realm, key.realm),
						eq(characterHidden.name, key.name)
					)
				);
		}
	});
}
