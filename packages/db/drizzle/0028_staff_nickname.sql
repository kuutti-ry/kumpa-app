CREATE TABLE "staff_nickname" (
	"identity_id" uuid PRIMARY KEY NOT NULL,
	"nickname" text NOT NULL,
	CONSTRAINT "staff_nickname_length_check" CHECK (length("staff_nickname"."nickname") BETWEEN 1 AND 40)
);
--> statement-breakpoint
ALTER TABLE "staff_nickname" ADD CONSTRAINT "staff_nickname_identity_id_moderator_roles_identity_id_fk" FOREIGN KEY ("identity_id") REFERENCES "public"."moderator_roles"("identity_id") ON DELETE cascade ON UPDATE no action;