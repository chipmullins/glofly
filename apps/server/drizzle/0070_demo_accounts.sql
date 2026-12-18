ALTER TABLE "users" ADD COLUMN "demo" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "demo_world" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "demo_role" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "demo_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "users_demo_world_idx" ON "users" USING btree ("demo_world") WHERE "users"."demo_world" is not null;--> statement-breakpoint
CREATE INDEX "users_demo_expires_idx" ON "users" USING btree ("demo_expires_at") WHERE "users"."demo_expires_at" is not null;--> statement-breakpoint
-- 1.0.1: trails started from a message the Discord bridge copied in were named "name: text" (the
-- body older apps see). New ones use just the text; this renames the ones already made.
UPDATE "nebula_threads" t SET "title" = substr(t."title", length(m."bridged"->>'name') + 3) FROM "messages" m WHERE m."id" = t."parent_message_id" AND m."bridged" IS NOT NULL AND left(t."title", length(m."bridged"->>'name') + 2) = (m."bridged"->>'name') || ': ' AND length(t."title") > length(m."bridged"->>'name') + 2;
