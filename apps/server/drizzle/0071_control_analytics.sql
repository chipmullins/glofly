CREATE TABLE "app_usage" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"platform" text NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "app_usage_user_id_day_platform_pk" PRIMARY KEY("user_id","day","platform")
);
--> statement-breakpoint
CREATE TABLE "demo_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"world_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text,
	"referrer" text,
	"platform" text,
	"country" text,
	"region" text,
	"active_seconds" integer DEFAULT 0 NOT NULL,
	"last_active_at" timestamp with time zone,
	"milestones" text[] DEFAULT '{}'::text[] NOT NULL,
	"sam_joined_at" timestamp with time zone,
	"converted_user_id" uuid,
	"converted_at" timestamp with time zone,
	CONSTRAINT "demo_visits_world_id_unique" UNIQUE("world_id")
);
--> statement-breakpoint
ALTER TABLE "active_days" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "active_days" ADD COLUMN "region" text;--> statement-breakpoint
ALTER TABLE "admin_devices" ADD COLUMN "kind" text DEFAULT 'phone' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signup_source" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signup_platform" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signup_country" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signup_region" text;--> statement-breakpoint
ALTER TABLE "app_usage" ADD CONSTRAINT "app_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_visits" ADD CONSTRAINT "demo_visits_converted_user_id_users_id_fk" FOREIGN KEY ("converted_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_usage_day_idx" ON "app_usage" USING btree ("day");--> statement-breakpoint
CREATE INDEX "demo_visits_started_idx" ON "demo_visits" USING btree ("started_at");