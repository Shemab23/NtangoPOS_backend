ALTER TYPE "public"."tenant_status" ADD VALUE 'archived';--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "archived_at" timestamp with time zone;