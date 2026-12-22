ALTER TABLE "campfire_characters" ADD COLUMN "companion_of" uuid;--> statement-breakpoint
ALTER TABLE "campfire_members" ADD COLUMN "removed_by" uuid;--> statement-breakpoint
ALTER TABLE "campfire_characters" ADD CONSTRAINT "campfire_characters_companion_of_campfire_characters_id_fk" FOREIGN KEY ("companion_of") REFERENCES "public"."campfire_characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campfire_members" ADD CONSTRAINT "campfire_members_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campfire_characters_companion_idx" ON "campfire_characters" USING btree ("companion_of");