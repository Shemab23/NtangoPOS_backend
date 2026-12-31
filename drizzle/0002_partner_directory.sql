ALTER TABLE "tenants" ADD COLUMN "is_partner" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "accepts_online_orders" boolean DEFAULT false NOT NULL;