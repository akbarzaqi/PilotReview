CREATE TYPE "public"."comment_category" AS ENUM('security', 'bug', 'performance', 'readability', 'style');--> statement-breakpoint
CREATE TYPE "public"."reaction_type" AS ENUM('thumbs_up', 'thumbs_down', 'none');--> statement-breakpoint
CREATE TYPE "public"."review_status" AS ENUM('queued', 'running', 'completed', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."strictness_level" AS ENUM('relaxed', 'standard', 'strict');--> statement-breakpoint
CREATE TABLE "comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"review_id" uuid NOT NULL,
	"repo_id" uuid NOT NULL,
	"pr_number" integer NOT NULL,
	"file_path" text NOT NULL,
	"line" integer NOT NULL,
	"category" "comment_category" NOT NULL,
	"body" text NOT NULL,
	"fingerprint" text NOT NULL,
	"github_comment_id" bigint,
	"github_thread_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comments_github_comment_id_unique" UNIQUE("github_comment_id"),
	CONSTRAINT "comments_line_positive" CHECK ("comments"."line" > 0)
);
--> statement-breakpoint
CREATE TABLE "feedback" (
	"comment_id" uuid PRIMARY KEY NOT NULL,
	"reaction" "reaction_type" DEFAULT 'none' NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL,
	"line_changed_after" boolean DEFAULT false NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repositories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"github_repo_id" bigint NOT NULL,
	"github_installation_id" bigint NOT NULL,
	"owner_user_id" uuid,
	"full_name" text NOT NULL,
	"is_private" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"installed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repositories_github_repo_id_unique" UNIQUE("github_repo_id")
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repo_id" uuid NOT NULL,
	"pr_number" integer NOT NULL,
	"pr_title" text DEFAULT '' NOT NULL,
	"pr_url" text DEFAULT '' NOT NULL,
	"commit_sha" text NOT NULL,
	"status" "review_status" DEFAULT 'queued' NOT NULL,
	"summary" text,
	"github_summary_comment_id" bigint,
	"error_message" text,
	"truncated" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"tokens_used" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_pr_number_positive" CHECK ("reviews"."pr_number" > 0),
	CONSTRAINT "reviews_tokens_used_non_negative" CHECK ("reviews"."tokens_used" >= 0)
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"repo_id" uuid PRIMARY KEY NOT NULL,
	"focus_areas" jsonb DEFAULT '["security","bug","performance","readability"]'::jsonb NOT NULL,
	"strictness" "strictness_level" DEFAULT 'standard' NOT NULL,
	"allow_style_comments" boolean DEFAULT false NOT NULL,
	"custom_instructions" text DEFAULT '' NOT NULL,
	"ignored_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"github_user_id" bigint NOT NULL,
	"login" text NOT NULL,
	"name" text,
	"email" text,
	"avatar_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_github_user_id_unique" UNIQUE("github_user_id")
);
--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_repo_id_repositories_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_comment_id_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repositories" ADD CONSTRAINT "repositories_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_repo_id_repositories_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_repo_id_repositories_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comments_review_id_idx" ON "comments" USING btree ("review_id");--> statement-breakpoint
CREATE INDEX "comments_dedup_idx" ON "comments" USING btree ("repo_id","pr_number","fingerprint");--> statement-breakpoint
CREATE UNIQUE INDEX "comments_review_fingerprint_uidx" ON "comments" USING btree ("review_id","fingerprint");--> statement-breakpoint
CREATE INDEX "repositories_owner_user_id_idx" ON "repositories" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "repositories_installation_id_idx" ON "repositories" USING btree ("github_installation_id");--> statement-breakpoint
CREATE INDEX "reviews_repo_created_idx" ON "reviews" USING btree ("repo_id","created_at");--> statement-breakpoint
CREATE INDEX "reviews_repo_status_created_idx" ON "reviews" USING btree ("repo_id","status","created_at");--> statement-breakpoint
CREATE INDEX "reviews_repo_pr_sha_idx" ON "reviews" USING btree ("repo_id","pr_number","commit_sha");