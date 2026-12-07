import { eq, or } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { patreonLinks } from './userSchema';
import { dbOperation } from './_helpers';

export type PatreonLink = typeof patreonLinks.$inferSelect;

export function getPatreonLink(userId: string): Promise<PatreonLink | null> {
	return dbOperation('getPatreonLink', async () => {
		const [row] = await getUserDb()
			.select()
			.from(patreonLinks)
			.where(eq(patreonLinks.userId, userId));
		return row ?? null;
	});
}

export interface PatreonLinkInput {
	patreonUserId: string;
	patronStatus: string | null;
	isSupporter: boolean;
	accessToken: string;
	refreshToken: string | null;
	tokenExpiresAt: Date | null;
}

/** Connect a Patreon account. One Patreon account backs at most one site account. */
export function savePatreonLink(userId: string, input: PatreonLinkInput): Promise<void> {
	return dbOperation('savePatreonLink', async () => {
		const db = getUserDb();
		await db
			.delete(patreonLinks)
			.where(
				or(eq(patreonLinks.userId, userId), eq(patreonLinks.patreonUserId, input.patreonUserId))
			);
		await db.insert(patreonLinks).values({ userId, ...input, checkedAt: new Date() });
	});
}

export function updatePatreonLink(
	userId: string,
	changes: Partial<
		Pick<
			PatreonLink,
			'patronStatus' | 'isSupporter' | 'accessToken' | 'refreshToken' | 'tokenExpiresAt'
		>
	>
): Promise<void> {
	return dbOperation('updatePatreonLink', async () => {
		await getUserDb()
			.update(patreonLinks)
			.set({ ...changes, checkedAt: new Date() })
			.where(eq(patreonLinks.userId, userId));
	});
}

export function deletePatreonLink(userId: string): Promise<void> {
	return dbOperation('deletePatreonLink', async () => {
		await getUserDb().delete(patreonLinks).where(eq(patreonLinks.userId, userId));
	});
}
