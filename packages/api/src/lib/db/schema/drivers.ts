import { pgTable, uuid, varchar, timestamp, jsonb, numeric, pgEnum, index, smallint } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { tenants } from './tenants.js';
import { users } from './users.js';
import { vehicles } from './vehicles.js';

export const driverStatusEnum = pgEnum('driver_status', [
  'available', 'on_route', 'on_break', 'offline',
]);

export const drivers = pgTable('drivers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }).notNull(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  name: varchar('name', { length: 255 }).notNull(),
  email: varchar('email', { length: 255 }),
  phone: varchar('phone', { length: 20 }),
  licenseNumber: varchar('license_number', { length: 50 }),
  status: driverStatusEnum('status').default('offline').notNull(),
  currentVehicleId: uuid('current_vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
  externalId: varchar('external_id', { length: 255 }),
  /** Which of the van colors is theirs, for good: see `freeColor`. */
  color: smallint('color').notNull(),
  skillTags: jsonb('skill_tags').default([]).notNull(),
  currentLat: numeric('current_lat', { precision: 10, scale: 7 }),
  currentLng: numeric('current_lng', { precision: 10, scale: 7 }),
  lastLocationAt: timestamp('last_location_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_drivers_tenant_status').on(table.tenantId, table.status),
  index('idx_drivers_tenant_user').on(table.tenantId, table.userId),
]);

/** As many as the web app has (components/map/van-colors.ts). */
const VAN_COLORS = 8;

/**
 * The color of a new driver: the one the fewest drivers of the workspace have.
 * It is written down once and never worked out again, so a van looks the same on
 * every screen whoever is sick, new or gone.
 */
export const freeColor = (tenantId: string) => sql<number>`(
  select c from generate_series(0, ${sql.raw(String(VAN_COLORS - 1))}) c left join drivers d on d.color = c and d.tenant_id = ${tenantId}
  group by c order by count(d.id), c limit 1)`;
