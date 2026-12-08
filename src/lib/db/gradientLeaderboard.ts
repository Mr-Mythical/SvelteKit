/**
 * The stored Gradient Grinder leaderboard (gradient_leaderboard): read for
 * every page view, built again every few hours. Building it reads every
 * account's characters with their scores, which is why it is not done per
 * view. See `$lib/server/gradientLeaderboard` for when it is built.
 */
import { gt, sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { gradientLeaderboard } from './userSchema';
import { dbOperation, rowsOf, statementChunks } from './_helpers';
import { hiddenFilter } from './playerCollection';
import type { UserDb, UserDbOrTx } from './characterSnapshots';
import type { LeaderboardCharacterRow, RankedProfile } from '$lib/calculations/gradientLeaderboard';

/** The key of the lock that lets one build of the list run at a time; any number. */
const LEADERBOARD_LOCK = 7_418_206;

/** When the stored list was built and for which colours; null when it never was. */
export interface LeaderboardStamp {
	builtAt: Date;
	colours: string;
}

export interface StoredLeaderboardEntry {
	position: number;
	main: RankedProfile['main'];
	scores: number[];
	/** Whose entry it is; never sent to the browser. */
	userId: string;
	/** The account's preferences now, and whether it still exists. */
	preferences: unknown;
	profileExists: boolean;
}

async function stampOf(db: UserDbOrTx): Promise<LeaderboardStamp | null> {
	const [marker] = rowsOf<{ built_at: Date; colours: string }>(
		await db.execute(
			sql`select built_at, colours from gradient_leaderboard where position = 0 limit 1`
		)
	);
	return marker ? { builtAt: new Date(marker.built_at), colours: marker.colours } : null;
}

/** When the list was built, without its rows. Throws when the table does not exist. */
export function leaderboardStamp(db: UserDb = getUserDb()): Promise<LeaderboardStamp | null> {
	return stampOf(db);
}

/**
 * The stored list, highest first. An entry whose main's page was hidden since
 * is left out here; one whose profile went private is marked by its
 * preferences, for the caller to leave out.
 */
export function readLeaderboard(db: UserDb = getUserDb()): Promise<StoredLeaderboardEntry[]> {
	return dbOperation('readLeaderboard', async () => {
		const rows = rowsOf<{
			position: number;
			user_id: string;
			main_region: string;
			main_realm: string;
			main_key_name: string;
			main_name: string;
			main_class: string | null;
			scores: number[];
			preferences: unknown;
			profile_id: string | null;
		}>(
			await db.execute(sql`
				select gl.position, gl.user_id, gl.main_region, gl.main_realm, gl.main_key_name,
					gl.main_name, gl.main_class, gl.scores, p.preferences, p.id as profile_id
				from gradient_leaderboard gl
				left join user_profiles p on p.id = gl.user_id
				where gl.position > 0
					and ${hiddenFilter(sql`gl.main_region`, sql`gl.main_realm`, sql`gl.main_key_name`)}
				order by gl.position
			`)
		);
		return rows.map((row) => ({
			position: row.position,
			main: {
				region: row.main_region,
				realm: row.main_realm,
				keyName: row.main_key_name,
				name: row.main_name,
				className: row.main_class
			},
			scores: row.scores,
			userId: row.user_id,
			preferences: row.preferences,
			profileExists: row.profile_id !== null
		}));
	});
}

/**
 * Every signed-in account's characters with the scores the site has, and the
 * characters whose page is hidden: what a ranking is made from. Characters
 * are matched to their scores by lowercase name, as the site stores them.
 */
export function leaderboardSource(
	db: UserDbOrTx
): Promise<{ rows: LeaderboardCharacterRow[]; hidden: Set<string> }> {
	return dbOperation('leaderboardSource', async () => {
		const rows = rowsOf<{
			user_id: string;
			preferences: unknown;
			fetched_at: Date;
			region: string;
			realm_slug: string;
			character_name: string;
			class_name: string | null;
			level: number;
			score: number | null;
			known_class: string | null;
		}>(
			await db.execute(sql`
				select p.id as user_id, p.preferences, uc.fetched_at, uc.region, uc.realm_slug,
					uc.character_name, uc.class_name, uc.level, kc.score, kc.class_name as known_class
				from user_profiles p
				join user_characters uc on uc."userId" = p.id
				left join known_characters kc
					on kc.region = uc.region and kc.realm = uc.realm_slug and kc.name = lower(uc.character_name)
			`)
		);
		const hidden = rowsOf<{ region: string; realm: string; name: string }>(
			await db.execute(sql`select region, realm, name from character_hidden`)
		);
		return {
			rows: rows.map((row) => ({
				userId: row.user_id,
				preferences: row.preferences,
				fetchedAt: new Date(row.fetched_at),
				region: row.region,
				realmSlug: row.realm_slug,
				characterName: row.character_name,
				className: row.class_name,
				level: row.level,
				score: row.score,
				knownClass: row.known_class
			})),
			hidden: new Set(hidden.map((h) => `${h.region}:${h.realm}:${h.name}`))
		};
	});
}

/**
 * Build the list again unless `isCurrent` says the stored one will do, one
 * build at a time: a second request waits for the first, then finds the list
 * current. `rank` turns the accounts into the list.
 */
export function rebuildLeaderboard(
	opts: {
		isCurrent: (stamp: LeaderboardStamp | null) => boolean;
		rank: (source: Awaited<ReturnType<typeof leaderboardSource>>) => RankedProfile[];
		colours: string;
		now: Date;
	},
	db: UserDb = getUserDb()
): Promise<void> {
	return dbOperation('rebuildLeaderboard', async () => {
		await db.transaction(async (tx) => {
			await tx.execute(sql`select pg_advisory_xact_lock(${LEADERBOARD_LOCK}::bigint)`);
			if (opts.isCurrent(await stampOf(tx))) return;
			const ranked = opts.rank(await leaderboardSource(tx));
			// Every row; the condition is for databases set up to refuse a delete without one.
			await tx.delete(gradientLeaderboard).where(gt(gradientLeaderboard.position, -1));
			const stamp = { builtAt: opts.now, colours: opts.colours };
			const values = [
				{
					position: 0,
					userId: '',
					mainRegion: '',
					mainRealm: '',
					mainKeyName: '',
					mainName: '',
					mainClass: null,
					scores: [],
					gradient: 0,
					...stamp
				},
				...ranked.map((entry, i) => ({
					position: i + 1,
					userId: entry.userId,
					mainRegion: entry.main.region,
					mainRealm: entry.main.realm,
					mainKeyName: entry.main.keyName,
					mainName: entry.main.name,
					mainClass: entry.main.className,
					scores: entry.scores,
					gradient: entry.gradient,
					...stamp
				}))
			];
			for (const chunk of statementChunks(values)) {
				await tx.insert(gradientLeaderboard).values(chunk);
			}
		});
	});
}
