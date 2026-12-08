-- The Gradient Grinder leaderboard: the 100 public profiles with the highest
-- gradients. The database works the list out from every account's characters
-- and scores every few hours, so a page view reads these few rows. Until this
-- table exists the page shows no leaderboard and logs that it could not read one.
CREATE TABLE "gradient_leaderboard" (
	"position" integer PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"main_region" text NOT NULL,
	"main_realm" text NOT NULL,
	"main_key_name" text NOT NULL,
	"main_name" text NOT NULL,
	"main_class" text,
	"characters" jsonb NOT NULL,
	"gradient" real NOT NULL,
	"built_at" timestamp NOT NULL,
	"colours" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gradient_leaderboard" ENABLE ROW LEVEL SECURITY;