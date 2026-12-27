CREATE TABLE "campfire_invite_uses" (
	"campaign_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"invite_id" uuid NOT NULL,
	"status" text DEFAULT 'joined' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campfire_invite_uses_campaign_id_user_id_pk" PRIMARY KEY("campaign_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "campfire_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"code" text NOT NULL,
	"role_id" uuid,
	"days" integer DEFAULT 7 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"max_uses" integer NOT NULL,
	"uses" integer DEFAULT 0 NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campfire_invites_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "campfire_invite_uses" ADD CONSTRAINT "campfire_invite_uses_campaign_id_campfire_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campfire_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_invite_uses" ADD CONSTRAINT "campfire_invite_uses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_invite_uses" ADD CONSTRAINT "campfire_invite_uses_invite_id_campfire_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."campfire_invites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_invites" ADD CONSTRAINT "campfire_invites_campaign_id_campfire_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campfire_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_invites" ADD CONSTRAINT "campfire_invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_invites" ADD CONSTRAINT "campfire_invites_role_id_constellation_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."constellation_roles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campfire_invite_uses_user_idx" ON "campfire_invite_uses" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "campfire_invite_uses_invite_idx" ON "campfire_invite_uses" USING btree ("invite_id");--> statement-breakpoint
CREATE INDEX "campfire_invites_campaign_idx" ON "campfire_invites" USING btree ("campaign_id");