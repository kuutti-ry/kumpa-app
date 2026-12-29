CREATE TYPE "public"."voice_rejection_reason" AS ENUM('contact_details', 'hateful', 'sexual', 'threatening', 'someone_else', 'nothing_heard', 'other', 'not_reviewed');--> statement-breakpoint
CREATE TYPE "public"."voice_state" AS ENUM('pending', 'approved', 'queued', 'rejected');--> statement-breakpoint
ALTER TYPE "public"."like_anchor_kind" ADD VALUE 'voice';--> statement-breakpoint
CREATE TABLE "voice_access" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"voice_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_answer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"question" text NOT NULL,
	"key" text NOT NULL,
	"duration_ms" integer NOT NULL,
	"state" "voice_state" DEFAULT 'pending' NOT NULL,
	"doubts" text[] DEFAULT '{}'::text[] NOT NULL,
	"checked_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"rejection_reason" "voice_rejection_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voice_answer_duration_check" CHECK ("voice_answer"."duration_ms" BETWEEN 1000 AND 30000),
	CONSTRAINT "voice_answer_reason_check" CHECK (("voice_answer"."state" = 'rejected') = ("voice_answer"."rejection_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "report" ADD COLUMN "voice_id" uuid;--> statement-breakpoint
ALTER TABLE "report" ADD COLUMN "voice_pointed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "voice_access" ADD CONSTRAINT "voice_access_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_answer" ADD CONSTRAINT "voice_answer_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_answer" ADD CONSTRAINT "voice_answer_decided_by_identity_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."identity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "voice_access_account_at_idx" ON "voice_access" USING btree ("account_id","at");--> statement-breakpoint
CREATE INDEX "voice_access_at_idx" ON "voice_access" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "voice_answer_account_idx" ON "voice_answer" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "voice_answer_key_idx" ON "voice_answer" USING btree ("key");--> statement-breakpoint
CREATE INDEX "voice_answer_waiting_idx" ON "voice_answer" USING btree ("state","created_at") WHERE "voice_answer"."state" IN ('pending', 'queued');--> statement-breakpoint
ALTER TABLE "report" ADD CONSTRAINT "report_voice_id_voice_answer_id_fk" FOREIGN KEY ("voice_id") REFERENCES "public"."voice_answer"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_voice_idx" ON "report" USING btree ("voice_id") WHERE "report"."voice_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "report" ADD CONSTRAINT "report_voice_check" CHECK ((NOT "report"."voice_pointed" OR ("report"."source" = 'card' AND NOT "report"."photo_pointed"))
        AND ("report"."voice_id" IS NULL OR "report"."voice_pointed"));