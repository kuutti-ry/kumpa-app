CREATE TABLE "staff_mail" (
	"identity_id" uuid PRIMARY KEY NOT NULL,
	"address" text NOT NULL,
	"given_at" timestamp with time zone DEFAULT now() NOT NULL,
	"summary_on" date,
	"reports_told_at" timestamp with time zone,
	CONSTRAINT "staff_mail_address_check" CHECK (length("staff_mail"."address") BETWEEN 3 AND 254)
);
--> statement-breakpoint
ALTER TABLE "staff_mail" ADD CONSTRAINT "staff_mail_identity_id_moderator_roles_identity_id_fk" FOREIGN KEY ("identity_id") REFERENCES "public"."moderator_roles"("identity_id") ON DELETE cascade ON UPDATE no action;