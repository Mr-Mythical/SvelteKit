CREATE TABLE "discord_link_codes" (
	"code" text PRIMARY KEY NOT NULL,
	"discord_user_id" text NOT NULL,
	"discord_username" text NOT NULL,
	"expires_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "discord_links" (
	"userId" text PRIMARY KEY NOT NULL,
	"discord_user_id" text NOT NULL,
	"reminders_enabled" boolean DEFAULT true NOT NULL,
	"last_reminder_at" timestamp,
	"linked_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "discord_links" ADD CONSTRAINT "discord_links_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_discord_links_discord_user" ON "discord_links" USING btree ("discord_user_id");