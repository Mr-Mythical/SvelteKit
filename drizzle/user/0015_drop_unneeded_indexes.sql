-- Three indexes the site does not need. Every write to their table still had to
-- keep them up to date, and on known_characters the two were close to half of
-- all index storage.
--
-- idx_known_characters_spec_score and idx_known_characters_realm_score served
-- ranks worked out in the database, which the character pages no longer use
-- (the ranks come from Raider.IO). Nothing filters by class and spec any more.
-- The search for a name on a given realm still picks the realm index to find
-- that realm's characters, so its idx_scan is not zero; without it the search
-- uses the primary key (region, realm, name) at the same cost (788 against 794
-- blocks for the same search among 600,000 test characters).
--
-- Nothing reads character_snapshots by fetched_at, and with that index gone a
-- refreshed copy changes no indexed column, so Postgres can store it without
-- touching an index.
--
-- To confirm before applying: idx_scan of the spec index and of the fetched
-- index should stay the same between two looks a day apart.
--   select indexrelname, idx_scan, pg_size_pretty(pg_relation_size(indexrelid))
--   from pg_stat_user_indexes
--   where indexrelname in ('idx_known_characters_realm_score',
--     'idx_known_characters_spec_score', 'idx_character_snapshots_fetched');
DROP INDEX IF EXISTS "idx_character_snapshots_fetched";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_known_characters_realm_score";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_known_characters_spec_score";
