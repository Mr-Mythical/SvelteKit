-- The character sitemap's list: the highest-scored characters in order, built
-- again once a day. A sitemap file is read from these few rows; without them
-- every crawler request for one read all of known_characters to find the
-- highest scores. Until this table exists the site keeps reading
-- known_characters for the sitemap, and logs that it did.
CREATE TABLE "sitemap_characters" (
	"position" integer PRIMARY KEY NOT NULL,
	"region" text NOT NULL,
	"realm" text NOT NULL,
	"name" text NOT NULL,
	"score_at" timestamp,
	"built_at" timestamp NOT NULL,
	"cap" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sitemap_characters" ENABLE ROW LEVEL SECURITY;
