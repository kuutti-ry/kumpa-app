CREATE TABLE "inactivity_mail" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"last_use_at" timestamp with time zone,
	"attempted_at" timestamp with time zone,
	"unsubscribe_hash" text,
	CONSTRAINT "inactivity_mail_unsubscribe_hash_unique" UNIQUE("unsubscribe_hash")
);
--> statement-breakpoint
CREATE TABLE "mail_suppression" (
	"address_hash" text PRIMARY KEY NOT NULL,
	CONSTRAINT "mail_suppression_hash_check" CHECK ("mail_suppression"."address_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "inactivity_mail" ADD CONSTRAINT "inactivity_mail_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;