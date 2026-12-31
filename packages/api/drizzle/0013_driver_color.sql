ALTER TABLE "drivers" ADD COLUMN "color" smallint;--> statement-breakpoint
-- The colors the vans had until now: by the driver's name.
UPDATE "drivers" SET "color" = "by_name"."n" FROM (
  SELECT "id", (row_number() OVER (PARTITION BY "tenant_id" ORDER BY "name", "id") - 1) % 8 AS "n" FROM "drivers"
) AS "by_name" WHERE "by_name"."id" = "drivers"."id";--> statement-breakpoint
ALTER TABLE "drivers" ALTER COLUMN "color" SET NOT NULL;
