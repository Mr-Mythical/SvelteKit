CREATE TABLE "character_score_weeks" (
	"region" text NOT NULL,
	"realm" text NOT NULL,
	"name" text NOT NULL,
	"week_start" timestamp NOT NULL,
	"baseline_score" real NOT NULL,
	"baseline_at" timestamp NOT NULL,
	"end_score" real NOT NULL,
	CONSTRAINT "character_score_weeks_region_realm_name_week_start_pk" PRIMARY KEY("region","realm","name","week_start")
);
--> statement-breakpoint
CREATE TABLE "character_snapshots" (
	"region" text NOT NULL,
	"realm" text NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	"score" real NOT NULL,
	"fetched_at" timestamp NOT NULL,
	CONSTRAINT "character_snapshots_region_realm_name_pk" PRIMARY KEY("region","realm","name")
);
--> statement-breakpoint
CREATE INDEX "idx_character_snapshots_fetched" ON "character_snapshots" USING btree ("fetched_at");