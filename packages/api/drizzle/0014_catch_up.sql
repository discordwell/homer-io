-- Databases that were first made with `drizzle-kit push` lack these three. On every other database nothing happens here.
CREATE TABLE IF NOT EXISTS "device_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL CONSTRAINT "device_tokens_user_id_users_id_fk" REFERENCES "public"."users"("id") ON DELETE cascade,
	"tenant_id" uuid NOT NULL CONSTRAINT "device_tokens_tenant_id_tenants_id_fk" REFERENCES "public"."tenants"("id") ON DELETE cascade,
	"token" varchar(500) NOT NULL,
	"platform" varchar(10) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "device_tokens_token_unique" UNIQUE("token")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_device_tokens_user_id" ON "device_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_device_tokens_tenant_id" ON "device_tokens" USING btree ("tenant_id");--> statement-breakpoint
ALTER TABLE "integration_orders" ADD COLUMN IF NOT EXISTS "tenant_id" uuid CONSTRAINT "integration_orders_tenant_id_tenants_id_fk" REFERENCES "public"."tenants"("id") ON DELETE cascade;--> statement-breakpoint
UPDATE "integration_orders" SET "tenant_id" = "c"."tenant_id" FROM "integration_connections" AS "c" WHERE "c"."id" = "connection_id" AND "integration_orders"."tenant_id" IS NULL;--> statement-breakpoint
ALTER TABLE "integration_orders" ALTER COLUMN "tenant_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "integration_drivers" ADD COLUMN IF NOT EXISTS "tenant_id" uuid CONSTRAINT "integration_drivers_tenant_id_tenants_id_fk" REFERENCES "public"."tenants"("id") ON DELETE cascade;--> statement-breakpoint
UPDATE "integration_drivers" SET "tenant_id" = "j"."tenant_id" FROM "migration_jobs" AS "j" WHERE "j"."id" = "migration_job_id" AND "integration_drivers"."tenant_id" IS NULL;--> statement-breakpoint
ALTER TABLE "integration_drivers" ALTER COLUMN "tenant_id" SET NOT NULL;
