-- Row level security on every table, with no policies.
--
-- The site reads and writes through its own database connection, as the role
-- that owns these tables, and an owner is not held back by row level security.
-- Supabase's Data API roles (anon, authenticated) own nothing: with row level
-- security on and no policy they get no rows and can change none, which is
-- what the schema advisory asks for. Nothing in the site uses the Data API.
--
-- Fourteen of these tables had it switched on outside the migrations already;
-- for them the statement changes nothing. The seventeen from 0006 to 0012 are new.
--
-- Safe only if the role the site connects as owns the tables (or may bypass row
-- level security): any other role would be locked out of them. Check first:
--   select pg_get_userbyid(c.relowner) as owner, c.relrowsecurity as rls_on, count(*) as tables,
--     (select count(*) from pg_policies where schemaname = 'public') as policies
--   from pg_class c join pg_namespace n on n.oid = c.relnamespace
--   where n.nspname = 'public' and c.relkind = 'r'
--   group by 1, 2 order by 1, 2;
-- One owner for every table and no policies means the site already works, as
-- that owner, on the tables that have row level security on, and it will on
-- the rest. Several owners, or any policy: compare with the user name in
-- DATABASE_USER_URL before applying. To undo for one table:
--   ALTER TABLE "<table>" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "damage_averages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "death_hotspots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "death_rate" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "encounters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "healer_compositions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "spec_performance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "spec_statistics" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "analytics_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "character_hidden" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "character_score_weeks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "character_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "collector_state" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "discord_guild_posts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "discord_link_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "discord_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "guild_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "guilds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "known_characters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "leaderboard_run_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "leaderboard_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "patreon_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "saved_teams" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "score_goal_weeks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "score_goals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_characters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_recents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "verificationToken" ENABLE ROW LEVEL SECURITY;
