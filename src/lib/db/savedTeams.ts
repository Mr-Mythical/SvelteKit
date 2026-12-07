/**
 * Saved teams in the database. Validation and the code format live in
 * `$lib/calculations/savedTeam`.
 */
import { and, count, desc, eq } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { savedTeams } from './userSchema';
import { dbOperation } from './_helpers';
import {
	isTeamCode,
	MAX_SAVED_TEAMS,
	randomTeamCode,
	type SavedTeam
} from '$lib/calculations/savedTeam';

export interface TeamInput {
	name: string;
	members: string[];
	level: number | null;
}

function toTeam(row: typeof savedTeams.$inferSelect): SavedTeam {
	return { ...row, members: (row.members as string[]) ?? [] };
}

export function getSavedTeam(code: string): Promise<SavedTeam | null> {
	return dbOperation('getSavedTeam', async () => {
		if (!isTeamCode(code)) return null;
		const [row] = await getUserDb().select().from(savedTeams).where(eq(savedTeams.code, code));
		return row ? toTeam(row) : null;
	});
}

export function listSavedTeams(userId: string): Promise<SavedTeam[]> {
	return dbOperation('listSavedTeams', async () => {
		const rows = await getUserDb()
			.select()
			.from(savedTeams)
			.where(eq(savedTeams.userId, userId))
			.orderBy(desc(savedTeams.updatedAt));
		return rows.map(toTeam);
	});
}

/** Save a new team under a fresh code. */
export function createSavedTeam(
	userId: string,
	team: TeamInput,
	now: Date = new Date()
): Promise<SavedTeam | 'limit-reached'> {
	return dbOperation('createSavedTeam', async () => {
		const db = getUserDb();
		const [owned] = await db
			.select({ n: count() })
			.from(savedTeams)
			.where(eq(savedTeams.userId, userId));
		if ((owned?.n ?? 0) >= MAX_SAVED_TEAMS) return 'limit-reached';

		// A clash is unlikely (31^6 codes); try a few times before giving up.
		for (let attempt = 0; attempt < 5; attempt++) {
			const [row] = await db
				.insert(savedTeams)
				.values({ code: randomTeamCode(), userId, ...team, createdAt: now, updatedAt: now })
				.onConflictDoNothing({ target: savedTeams.code })
				.returning();
			if (row) return toTeam(row);
		}
		throw new Error('Could not find a free team code');
	});
}

/** Change an owned team. Returns false when the team is not the user's. */
export function updateSavedTeam(
	userId: string,
	code: string,
	changes: Partial<TeamInput>,
	now: Date = new Date()
): Promise<boolean> {
	return dbOperation('updateSavedTeam', async () => {
		if (!isTeamCode(code)) return false;
		const updated = await getUserDb()
			.update(savedTeams)
			.set({ ...changes, updatedAt: now })
			.where(and(eq(savedTeams.code, code), eq(savedTeams.userId, userId)))
			.returning({ code: savedTeams.code });
		return updated.length > 0;
	});
}

/** Remove an owned team. Returns false when the team is not the user's. */
export function deleteSavedTeam(userId: string, code: string): Promise<boolean> {
	return dbOperation('deleteSavedTeam', async () => {
		if (!isTeamCode(code)) return false;
		const removed = await getUserDb()
			.delete(savedTeams)
			.where(and(eq(savedTeams.code, code), eq(savedTeams.userId, userId)))
			.returning({ code: savedTeams.code });
		return removed.length > 0;
	});
}
