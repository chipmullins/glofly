CREATE TABLE "campfire_explored" (
	"scene_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"grid" text NOT NULL,
	"bits" "bytea" NOT NULL,
	"doors" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campfire_explored_scene_id_user_id_pk" PRIMARY KEY("scene_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "campfire_macros" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"character_id" uuid,
	"name" text NOT NULL,
	"icon" text DEFAULT 'dice' NOT NULL,
	"steps" jsonb NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"visibility" text DEFAULT 'all' NOT NULL,
	"pinned" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campfire_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"scene_id" uuid NOT NULL,
	"token_id" uuid NOT NULL,
	"wall_id" text NOT NULL,
	"kind" text NOT NULL,
	"dc" integer,
	"total" integer,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campfire_tables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"name" text NOT NULL,
	"dice" text NOT NULL,
	"rows" jsonb NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campfire_files" ADD COLUMN "tiles" jsonb;--> statement-breakpoint
ALTER TABLE "campfire_scenes" ADD COLUMN "lighting" jsonb;--> statement-breakpoint
ALTER TABLE "campfire_tokens" ADD COLUMN "light" jsonb;--> statement-breakpoint
ALTER TABLE "campfire_tokens" ADD COLUMN "vision" jsonb;--> statement-breakpoint
ALTER TABLE "campfire_explored" ADD CONSTRAINT "campfire_explored_scene_id_campfire_scenes_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."campfire_scenes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_explored" ADD CONSTRAINT "campfire_explored_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_macros" ADD CONSTRAINT "campfire_macros_campaign_id_campfire_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campfire_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_macros" ADD CONSTRAINT "campfire_macros_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_macros" ADD CONSTRAINT "campfire_macros_character_id_campfire_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."campfire_characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_requests" ADD CONSTRAINT "campfire_requests_campaign_id_campfire_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campfire_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_requests" ADD CONSTRAINT "campfire_requests_scene_id_campfire_scenes_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."campfire_scenes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_requests" ADD CONSTRAINT "campfire_requests_token_id_campfire_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."campfire_tokens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_requests" ADD CONSTRAINT "campfire_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_tables" ADD CONSTRAINT "campfire_tables_campaign_id_campfire_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campfire_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_tables" ADD CONSTRAINT "campfire_tables_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campfire_explored_user_idx" ON "campfire_explored" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "campfire_macros_owner_idx" ON "campfire_macros" USING btree ("campaign_id","owner_id");--> statement-breakpoint
CREATE INDEX "campfire_requests_campaign_idx" ON "campfire_requests" USING btree ("campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "campfire_requests_one_idx" ON "campfire_requests" USING btree ("token_id","wall_id");--> statement-breakpoint
CREATE INDEX "campfire_tables_campaign_idx" ON "campfire_tables" USING btree ("campaign_id");