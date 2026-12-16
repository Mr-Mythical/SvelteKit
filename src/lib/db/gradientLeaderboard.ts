/**
 * The stored Gradient Grinder leaderboard (gradient_leaderboard): read for
 * every page view, built again every few hours. The database ranks every
 * account in one statement and returns only the top of the list, so a build
 * costs the Worker no more than reading the list does. See
 * `$lib/server/gradientLeaderboard` for when it is built.
 *
 * Characters are matched to their scores, to hidden pages and to the picked
 * main by the lowercase name, which the query works out with the database's
 * `lower()`. Those keys were lowercased in JavaScript, so the two have to
 * agree on every letter a character name can have. Whether they do depends
 * on the database's character type setting (LC_CTYPE): with plain `C`,
 * `lower()` leaves accented letters as they are. Migration 0020 checks the
 * database it runs on and fails if `lower()` lowercases accented Latin or
 * Cyrillic capitals differently from JavaScript.
 */
import { eq, gt, sql, type SQL } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { gradientLeaderboard, type LeaderboardCharacter } from './userSchema';
import { dbOperation, rowsOf, statementChunks } from './_helpers';
import { hiddenFilter } from './playerCollection';
import type { UserDb, UserDbOrTx } from './characterSnapshots';
import {
	FULL_BAR_CHARACTERS,
	LEFTOVER,
	STRETCH,
	TOP_WORTH,
	type GradientBar
} from '$lib/calculations/gradient';
import {
	LEADERBOARD_SIZE,
	orderLeaderboard,
	type RankedProfile
} from '$lib/calculations/gradientLeaderboard';
import { MAIN_PREFERENCE } from '$lib/account/preferences';
import { PUBLIC_PROFILE_PREFERENCE } from '$lib/calculations/publicProfile';

/** The key of the lock that lets one build of the list run at a time; any number. */
const LEADERBOARD_LOCK = 7_418_206;
/**
 * Profiles the database returns beyond the list's size. The page works each
 * gradient out again in JavaScript; this many spare covers a tie at the
 * bottom that the last digit of the two sums would order differently.
 */
const SPARE = 20;

/** When the stored list was built and for which colours; null when it never was. */
export interface LeaderboardStamp {
	builtAt: Date;
	colours: string;
}

export interface StoredLeaderboardEntry extends RankedProfile {
	position: number;
	/** The account's preferences now, and whether it still exists. */
	preferences: unknown;
	profileExists: boolean;
}

/**
 * The marker row's stamp. Read through the table's columns, not raw SQL: the
 * driver hands a time stored without a zone over as text, and the column
 * reads it as UTC, as it was written. `new Date()` of that text would read it
 * in the machine's own zone.
 */
async function stampOf(db: UserDbOrTx): Promise<LeaderboardStamp | null> {
	const [marker] = await db
		.select({ builtAt: gradientLeaderboard.builtAt, colours: gradientLeaderboard.colours })
		.from(gradientLeaderboard)
		.where(eq(gradientLeaderboard.position, 0))
		.limit(1);
	return marker ?? null;
}

/** When the list was built, without its rows. Throws when the table does not exist. */
export function leaderboardStamp(db: UserDb = getUserDb()): Promise<LeaderboardStamp | null> {
	return dbOperation('leaderboardStamp', () => stampOf(db));
}

/**
 * The stored list, highest first. A character whose page was hidden since is
 * left out of its entry, and an entry whose main's page was hidden is left
 * out; one whose profile went private is marked by its preferences, for the
 * caller to leave out.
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
			characters: LeaderboardCharacter[] | null;
			gradient: number;
			preferences: unknown;
			profile_id: string | null;
		}>(
			await db.execute(sql`
				select gl.position, gl.user_id, gl.main_region, gl.main_realm, gl.main_key_name,
					gl.main_name, gl.main_class, gl.gradient, p.preferences, p.id as profile_id,
					(
						select jsonb_agg(c order by c.score desc)
						from jsonb_to_recordset(gl.characters) as c(region text, realm text, name text, score integer)
						where not exists (
							select 1 from character_hidden h
							where h.region = c.region and h.realm = c.realm and h.name = c.name
						)
					) as characters
				from gradient_leaderboard gl
				left join user_profiles p on p.id = gl.user_id
				where gl.position > 0
					and ${hiddenFilter(sql`gl.main_region`, sql`gl.main_realm`, sql`gl.main_key_name`)}
				order by gl.position
			`)
		);
		return rows.map((row) => ({
			position: row.position,
			userId: row.user_id,
			main: {
				region: row.main_region,
				realm: row.main_realm,
				keyName: row.main_key_name,
				name: row.main_name,
				className: row.main_class
			},
			characters: row.characters ?? [],
			gradient: Number(row.gradient),
			preferences: row.preferences,
			profileExists: row.profile_id !== null
		}));
	});
}

/** The bar as rows the query can read: each tier's score and place, lowest first. */
function barValues(bar: GradientBar): SQL {
	return sql.join(
		bar.scores.map((score, i) => sql`(${i}::integer, ${score}::float8, ${bar.places[i]}::float8)`),
		sql`, `
	);
}

/**
 * The `limit` public profiles with the highest gradients, worked out by the
 * database from every account's characters. The rules are those of
 * `buildProfiles` and `gradientScore`:
 *
 * - A character two accounts list counts for the one whose characters were
 *   read last. Accounts without a profile row own none.
 * - Hidden characters are left out; private profiles are not ranked.
 * - A profile's characters go highest score first (no score last), then
 *   highest level, then by name. The main is the picked character when it is
 *   among them, else the first.
 * - Whole scores (rounded) above 0 count. The highest lights the bar from its
 *   own place down one stretch; each next one from its own place or the free
 *   top, whichever is lower. Worth rises along the bar to TOP_WORTH times
 *   the bottom's.
 */
export function rankedProfiles(
	bar: GradientBar,
	limit: number,
	db: UserDbOrTx
): Promise<RankedProfile[]> {
	return dbOperation('rankedProfiles', async () => {
		const half = (TOP_WORTH - 1) / 2;
		const rows = rowsOf<{
			user_id: string;
			region: string;
			realm: string;
			key_name: string;
			name: string;
			class_name: string | null;
			characters: LeaderboardCharacter[];
			gradient: number;
		}>(
			await db.execute(sql`
				with bar(i, s, p) as (values ${barValues(bar)}),
				steps as (
					select b1.s as low, b2.s as high, b1.p as low_place, b2.p as high_place
					from bar b1 join bar b2 on b2.i = b1.i + 1
				),
				owned as (
					select distinct on (lower(uc.region), lower(uc.realm_slug), lower(uc.character_name))
						uc."userId" as user_id, lower(uc.region) as region, lower(uc.realm_slug) as realm,
						lower(uc.character_name) as key_name, uc.character_name as name,
						uc.class_name, uc.level
					from user_characters uc
					join user_profiles p on p.id = uc."userId"
					order by lower(uc.region), lower(uc.realm_slug), lower(uc.character_name),
						uc.fetched_at desc, uc."userId" collate "C"
				),
				shown as (
					select o.user_id, o.region, o.realm, o.key_name, o.name, o.level,
						coalesce(o.class_name, kc.class_name) as class_name,
						case when kc.score > 0 then floor(kc.score + 0.5)::integer end as score,
						o.region || ':' || o.realm || ':' || o.key_name
							= case when jsonb_typeof(p.preferences -> ${MAIN_PREFERENCE}::text) = 'string'
								then p.preferences ->> ${MAIN_PREFERENCE}::text end as picked
					from owned o
					join user_profiles p on p.id = o.user_id
					left join known_characters kc
						on kc.region = o.region and kc.realm = o.realm and kc.name = o.key_name
					where (p.preferences -> ${PUBLIC_PROFILE_PREFERENCE}::text) is distinct from 'false'::jsonb
						and not exists (
							select 1 from character_hidden h
							where h.region = o.region and h.realm = o.realm and h.name = o.key_name
						)
				),
				mains as (
					select distinct on (user_id) user_id, region, realm, key_name, name, class_name
					from shown
					order by user_id, picked desc nulls last, coalesce(score, -1) desc, level desc,
						name, region, realm, key_name
				),
				scored as (
					select user_id, region, realm, key_name, score,
						row_number() over (
							partition by user_id
							order by score desc, level desc, name, region, realm, key_name
						) - 1 as j
					from shown
					where score is not null
				),
				lit as (
					select sc.user_id, sc.j,
						case
							when sc.score <= (select min(s) from bar) then 0::float8
							when sc.score >= (select max(s) from bar) then 1::float8
							else (
								select st.low_place + (sc.score - st.low) / (st.high - st.low) * (st.high_place - st.low_place)
								from steps st where st.low <= sc.score order by st.low desc limit 1
							)
						end as own
					from scored sc
					where sc.j < ${FULL_BAR_CHARACTERS}
				),
				tops as (
					select user_id,
						least(1::float8, min(own + j * ${STRETCH}::float8) over (
							partition by user_id order by j rows between unbounded preceding and current row
						)) - j * ${STRETCH}::float8 as top
					from lit
				),
				lights as (
					select user_id, t, greatest(0::float8, t - ${STRETCH}::float8) as f
					from (
						select user_id, case when top > ${LEFTOVER}::float8 then top else 0::float8 end as t
						from tops
					) lit_tops
				),
				gradients as (
					select user_id,
						sum(
							((t + ${half}::float8 * t * t) - (f + ${half}::float8 * f * f)) / (1 + ${half}::float8)
						) as gradient
					from lights
					group by user_id
				),
				totals as (
					select user_id, sum(score) as total,
						jsonb_agg(
							jsonb_build_object('region', region, 'realm', realm, 'name', key_name, 'score', score)
							order by j
						) as characters
					from scored
					group by user_id
				)
				select g.user_id, m.region, m.realm, m.key_name, m.name, m.class_name, g.gradient,
					t.characters
				from gradients g
				join mains m on m.user_id = g.user_id
				join totals t on t.user_id = g.user_id
				order by g.gradient desc, t.total desc, m.name, g.user_id collate "C"
				limit ${limit}
			`)
		);
		return rows.map((row) => ({
			userId: row.user_id,
			main: {
				region: row.region,
				realm: row.realm,
				keyName: row.key_name,
				name: row.name,
				className: row.class_name
			},
			characters: row.characters,
			gradient: Number(row.gradient)
		}));
	});
}

/**
 * Build the list again unless `isCurrent` says the stored one will do, one
 * build at a time: while one runs, another request leaves it to that one.
 * Resolves to whether this call built the list.
 */
export function rebuildLeaderboard(
	opts: {
		isCurrent: (stamp: LeaderboardStamp | null) => boolean;
		bar: GradientBar;
		colours: string;
		now: Date;
	},
	db: UserDb = getUserDb()
): Promise<boolean> {
	return dbOperation('rebuildLeaderboard', () =>
		db.transaction(async (tx) => {
			const [lock] = rowsOf<{ locked: boolean }>(
				await tx.execute(
					sql`select pg_try_advisory_xact_lock(${LEADERBOARD_LOCK}::bigint) as locked`
				)
			);
			if (!lock?.locked) return false;
			if (opts.isCurrent(await stampOf(tx))) return false;
			const ranked = orderLeaderboard(
				await rankedProfiles(opts.bar, LEADERBOARD_SIZE + SPARE, tx),
				opts.bar
			).slice(0, LEADERBOARD_SIZE);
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
					characters: [],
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
					characters: entry.characters,
					gradient: entry.gradient,
					...stamp
				}))
			];
			for (const chunk of statementChunks(values)) {
				await tx.insert(gradientLeaderboard).values(chunk);
			}
			return true;
		})
	);
}
