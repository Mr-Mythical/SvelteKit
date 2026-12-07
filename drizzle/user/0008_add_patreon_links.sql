CREATE TABLE "patreon_links" (
	"userId" text PRIMARY KEY NOT NULL,
	"patreon_user_id" text NOT NULL,
	"patron_status" text,
	"is_supporter" boolean DEFAULT false NOT NULL,
	"access_token" text NOT NULL,
	"refresh_token" text,
	"token_expires_at" timestamp,
	"checked_at" timestamp DEFAULT now() NOT NULL,
	"linked_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "patreon_links" ADD CONSTRAINT "patreon_links_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_patreon_links_patreon_user" ON "patreon_links" USING btree ("patreon_user_id");