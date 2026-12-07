CREATE TABLE "discord_guild_posts" (
	"channel_id" text PRIMARY KEY NOT NULL,
	"discord_guild_id" text NOT NULL,
	"region" text NOT NULL,
	"guild_realm" text NOT NULL,
	"guild_slug" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_posted_week" timestamp,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "guild_members" (
	"region" text NOT NULL,
	"guild_realm" text NOT NULL,
	"guild_slug" text NOT NULL,
	"realm" text NOT NULL,
	"name" text NOT NULL,
	"display_name" text NOT NULL,
	"class_name" text,
	"level" integer NOT NULL,
	"rank" integer NOT NULL,
	CONSTRAINT "guild_members_region_guild_realm_guild_slug_realm_name_pk" PRIMARY KEY("region","guild_realm","guild_slug","realm","name")
);
--> statement-breakpoint
CREATE TABLE "guilds" (
	"region" text NOT NULL,
	"realm" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"realm_name" text NOT NULL,
	"faction" text,
	"roster_at" timestamp NOT NULL,
	"first_seen_at" timestamp DEFAULT now() NOT NULL,
	"last_viewed_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "guilds_region_realm_slug_pk" PRIMARY KEY("region","realm","slug")
);
--> statement-breakpoint
CREATE TABLE "saved_teams" (
	"code" text PRIMARY KEY NOT NULL,
	"userId" text NOT NULL,
	"name" text NOT NULL,
	"members" jsonb NOT NULL,
	"level" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "known_characters" ADD COLUMN "level" integer;--> statement-breakpoint
ALTER TABLE "known_characters" ADD COLUMN "runs" jsonb;--> statement-breakpoint
ALTER TABLE "known_characters" ADD COLUMN "runs_at" timestamp;--> statement-breakpoint
ALTER TABLE "known_characters" ADD COLUMN "runs_checked_at" timestamp;--> statement-breakpoint
ALTER TABLE "saved_teams" ADD CONSTRAINT "saved_teams_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_discord_guild_posts_region" ON "discord_guild_posts" USING btree ("region","last_posted_week");--> statement-breakpoint
CREATE INDEX "idx_discord_guild_posts_discord_guild" ON "discord_guild_posts" USING btree ("discord_guild_id");--> statement-breakpoint
CREATE INDEX "idx_guild_members_character" ON "guild_members" USING btree ("region","realm","name");--> statement-breakpoint
CREATE INDEX "idx_guilds_last_viewed" ON "guilds" USING btree ("region","last_viewed_at");--> statement-breakpoint
CREATE INDEX "idx_saved_teams_user" ON "saved_teams" USING btree ("userId");