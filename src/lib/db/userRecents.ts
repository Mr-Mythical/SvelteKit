import { eq, desc, and, notInArray } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { userRecents } from './userSchema';
import { dbOperation } from './_helpers';

/** How many recents of each type an account keeps. */
const RECENT_RETENTION_BY_TYPE: Record<string, number> = {
	report: 6,
	character: 6,
	current_state: 1
};

const DEFAULT_RECENT_RETENTION = 6;

function getRetentionLimit(type: string): number {
	return RECENT_RETENTION_BY_TYPE[type] ?? DEFAULT_RECENT_RETENTION;
}

async function trimUserRecentsByType(userId: string, type: string): Promise<void> {
	const db = getUserDb();
	const keepLimit = getRetentionLimit(type);

	const newestIds = await db
		.select({ id: userRecents.id })
		.from(userRecents)
		.where(and(eq(userRecents.userId, userId), eq(userRecents.type, type)))
		.orderBy(desc(userRecents.lastAccessedAt), desc(userRecents.id))
		.limit(keepLimit);

	if (newestIds.length === 0) return;

	const idsToKeep = newestIds.map((row) => row.id);

	await db
		.delete(userRecents)
		.where(
			and(
				eq(userRecents.userId, userId),
				eq(userRecents.type, type),
				notInArray(userRecents.id, idsToKeep)
			)
		);
}

// The shapes of `entityData` for each type the site stores. The routes that
// read and write a type use its shape; this module stores whatever it is given.
export interface CharacterRecentData {
	characterName: string;
	realm: string;
	region: string;
	className?: string | null;
}

export interface ReportRecentData {
	code: string;
	title?: string;
	guild?: string;
	owner?: string;
}

export interface CurrentStateRecentData {
	urlParams: string;
	timestamp: number;
}

export interface RecentItem<T = unknown> {
	id: number;
	userId: string;
	type: string;
	entityId: string;
	entityData: T;
	title: string;
	subtitle?: string | null;
	metadata: Record<string, unknown>;
	lastAccessedAt: Date;
	createdAt: Date;
}

export function addUserRecent(
	userId: string,
	type: string,
	entityId: string,
	entityData: unknown,
	title: string,
	subtitle?: string,
	metadata: Record<string, unknown> = {}
): Promise<void> {
	return dbOperation('addUserRecent', async () => {
		const db = getUserDb();
		const insertData = {
			userId,
			type,
			entityId,
			entityData,
			title,
			subtitle,
			metadata,
			lastAccessedAt: new Date(),
			createdAt: new Date()
		};

		await db
			.insert(userRecents)
			.values(insertData)
			.onConflictDoUpdate({
				target: [userRecents.userId, userRecents.type, userRecents.entityId],
				set: {
					lastAccessedAt: new Date(),
					entityData,
					title,
					subtitle,
					metadata
				}
			});

		// Keep recents bounded per type so the table does not grow unbounded.
		await trimUserRecentsByType(userId, type);
	});
}

export function getUserRecents<T = unknown>(
	userId: string,
	type?: string,
	limit: number = 6
): Promise<RecentItem<T>[]> {
	return dbOperation('getUserRecents', async () => {
		const whereConditions = type
			? and(eq(userRecents.userId, userId), eq(userRecents.type, type))
			: eq(userRecents.userId, userId);

		const recents = await getUserDb()
			.select()
			.from(userRecents)
			.where(whereConditions)
			.orderBy(desc(userRecents.lastAccessedAt))
			.limit(limit);

		return recents as unknown as RecentItem<T>[];
	});
}
