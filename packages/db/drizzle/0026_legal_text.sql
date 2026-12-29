CREATE TABLE "legal_text" (
	"kind" "consent_kind" NOT NULL,
	"version" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "legal_text_kind_version_pk" PRIMARY KEY("kind","version")
);
