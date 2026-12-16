-- Three changes from a review of the database code. The site works before and
-- after this migration.
--
-- 1. The gradient leaderboard (rankedProfiles in $lib/db/gradientLeaderboard)
-- lowercases character names with the database's lower() and matches them to
-- keys lowercased in JavaScript: scores, hidden pages and the picked main.
-- With a character type setting (LC_CTYPE) of plain C, lower() leaves accented
-- letters as they are, and every such character would drop out of the ranking.
-- This stops the migration on such a database. If it does stop here, the
-- leaderboard has to match on a key lowercased in JavaScript instead.
DO $$
BEGIN
	IF lower('ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞŸАБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ')
		<> 'àáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿабвгдеёжзийклмнопрстуфхцчшщъыьэюя' THEN
		RAISE EXCEPTION 'lower() does not lowercase accented letters as JavaScript does (LC_CTYPE %); the gradient leaderboard would miss characters with such names',
			(SELECT datctype FROM pg_database WHERE datname = current_database());
	END IF;
END
$$;
--> statement-breakpoint

-- 2. Battle.net tokens are no longer kept: nothing reads these columns, and
-- the sign-in no longer writes them. Tokens stored by earlier versions go. The
-- columns stay until no running version of the site names them in its inserts.
UPDATE "user_profiles"
SET "battlenet_access_token" = NULL, "battlenet_refresh_token" = NULL, "battlenet_expires_at" = NULL
WHERE "battlenet_access_token" IS NOT NULL
	OR "battlenet_refresh_token" IS NOT NULL
	OR "battlenet_expires_at" IS NOT NULL;
--> statement-breakpoint

-- 3. Six indexes no query uses, kept up to date on every write. Every read of
-- user_profiles is by id, and the sign-in's write changes last_seen_at, which
-- its index kept Postgres from updating in place. Every read and trim of
-- user_recents is by account and type, which idx_user_recents_user_type and
-- the unique index serve; idx_user_recents_user is the first column of both.
--
-- To confirm before applying: idx_scan of these should stay the same between
-- two looks a day apart.
--   select indexrelname, idx_scan, pg_size_pretty(pg_relation_size(indexrelid))
--   from pg_stat_user_indexes
--   where indexrelname in ('idx_profiles_battletag', 'idx_profiles_active',
--     'idx_profiles_last_seen', 'idx_user_recents_user', 'idx_user_recents_type',
--     'idx_user_recents_last_accessed');
DROP INDEX IF EXISTS "idx_profiles_battletag";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_profiles_active";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_profiles_last_seen";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_user_recents_user";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_user_recents_type";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_user_recents_last_accessed";
