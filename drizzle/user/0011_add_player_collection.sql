CREATE TABLE "collector_state" (
	"region" text PRIMARY KEY NOT NULL,
	"period" integer NOT NULL,
	"realm_ids" jsonb NOT NULL,
	"cursor" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "known_characters" (
	"region" text NOT NULL,
	"realm" text NOT NULL,
	"name" text NOT NULL,
	"display_name" text NOT NULL,
	"class_name" text,
	"spec_name" text,
	"score" real,
	"score_at" timestamp,
	"last_seen_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "known_characters_region_realm_name_pk" PRIMARY KEY("region","realm","name")
);
--> statement-breakpoint
CREATE TABLE "leaderboard_run_members" (
	"run_id" integer NOT NULL,
	"region" text NOT NULL,
	"realm" text NOT NULL,
	"name" text NOT NULL,
	"spec_id" integer,
	CONSTRAINT "leaderboard_run_members_run_id_region_realm_name_pk" PRIMARY KEY("run_id","region","realm","name")
);
--> statement-breakpoint
CREATE TABLE "leaderboard_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"region" text NOT NULL,
	"dungeon_id" integer NOT NULL,
	"period" integer NOT NULL,
	"keystone_level" integer NOT NULL,
	"duration_ms" integer NOT NULL,
	"completed_at" timestamp NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leaderboard_run_members" ADD CONSTRAINT "leaderboard_run_members_run_id_leaderboard_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."leaderboard_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_known_characters_realm_score" ON "known_characters" USING btree ("region","realm","score");--> statement-breakpoint
CREATE INDEX "idx_known_characters_spec_score" ON "known_characters" USING btree ("region","class_name","spec_name","score");--> statement-breakpoint
CREATE INDEX "idx_known_characters_score_at" ON "known_characters" USING btree ("region","score_at");--> statement-breakpoint
CREATE INDEX "idx_leaderboard_run_members_character" ON "leaderboard_run_members" USING btree ("region","realm","name");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_leaderboard_runs_unique" ON "leaderboard_runs" USING btree ("region","dungeon_id","completed_at","duration_ms");--> statement-breakpoint
CREATE INDEX "idx_leaderboard_runs_completed" ON "leaderboard_runs" USING btree ("completed_at");