CREATE TABLE "character_hidden" (
	"region" text NOT NULL,
	"realm" text NOT NULL,
	"name" text NOT NULL,
	"userId" text NOT NULL,
	"hidden_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "character_hidden_region_realm_name_pk" PRIMARY KEY("region","realm","name")
);
--> statement-breakpoint
ALTER TABLE "character_hidden" ADD CONSTRAINT "character_hidden_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;