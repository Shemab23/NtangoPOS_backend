CREATE TYPE "public"."contact_report_category" AS ENUM('bug', 'client_incident', 'setup', 'other');--> statement-breakpoint
CREATE TYPE "public"."tenant_kind" AS ENUM('grocery', 'pharmacy', 'restaurant', 'boutique', 'electronics', 'cosmetics', 'stationery', 'hardware', 'other');--> statement-breakpoint
CREATE TABLE "contact_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"category" "contact_report_category" DEFAULT 'other' NOT NULL,
	"name" varchar(120),
	"email" varchar(160),
	"phone" varchar(40),
	"shop_name" varchar(120),
	"page_path" varchar(200),
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "kind" "tenant_kind" DEFAULT 'grocery' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "logo_url" text;--> statement-breakpoint
ALTER TABLE "contact_reports" ADD CONSTRAINT "contact_reports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contact_reports_created_idx" ON "contact_reports" USING btree ("created_at");