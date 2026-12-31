import { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { db } from '../../lib/db/index.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { users } from '../../lib/db/schema/users.js';
import { HttpError, NotFoundError } from '../../lib/errors.js';
import { isSigned, sign } from '../../lib/signed.js';
import { logActivity } from '../../lib/activity.js';
import { config } from '../../config.js';
import { generateAuthResponse } from '../auth/service.js';

const LINK_DAYS = 3;

/** A link that signs one driver in on the phone where it is opened. */
export async function createPhoneLink(tenantId: string, userId: string, driverId: string) {
  const [driver] = await db.select({ id: drivers.id }).from(drivers)
    .where(and(eq(drivers.id, driverId), eq(drivers.tenantId, tenantId))).limit(1);
  if (!driver) throw new NotFoundError('Driver not found');

  const until = Math.floor(Date.now() / 1000) + LINK_DAYS * 86_400;
  await logActivity({ tenantId, userId, action: 'phone_link', entityType: 'driver', entityId: driverId });
  return { url: `${config.app.frontendUrl}/join/${driverId}.${until}.${sign('phone', driverId, until)}` };
}

function driverOf(code: string): string {
  const [driverId, until, signature] = code.split('.');
  if (!signature || !isSigned('phone', driverId, Number(until), signature)) {
    throw new NotFoundError('This link is too old or not complete. Ask the office for a new one.');
  }
  return driverId;
}

/** For the phone that opens the link: nobody is signed in yet, the link is the permission. */
export async function phoneLinkRoutes(app: FastifyInstance) {
  app.get('/:code', async (request) => {
    const driverId = driverOf((request.params as { code: string }).code);
    const [found] = await db.select({ driver: drivers.name, shop: tenants.name }).from(drivers)
      .innerJoin(tenants, eq(tenants.id, drivers.tenantId)).where(eq(drivers.id, driverId)).limit(1);
    if (!found) throw new NotFoundError('This driver is not here any more. Ask the office.');
    return found;
  });

  app.post('/:code', async (request) => {
    const user = await accountOf(driverOf((request.params as { code: string }).code));
    if (!user.isActive) throw new HttpError(403, 'This account is closed. Ask the office.');
    // An owner who also drives has an owner's account; the office must not be able to hand that out.
    if (user.role !== 'driver') throw new HttpError(403, 'You have an office account. Sign in with your email.');
    return generateAuthResponse(app, user);
  });
}

/** The account of a driver. The first time it is found by e-mail in the same shop, or made. */
async function accountOf(driverId: string): Promise<typeof users.$inferSelect> {
  return db.transaction(async (tx) => {
    const [driver] = await tx.select().from(drivers).where(eq(drivers.id, driverId)).limit(1).for('update');
    if (!driver) throw new NotFoundError('This driver is not here any more. Ask the office.');
    if (driver.userId) {
      const [user] = await tx.select().from(users).where(eq(users.id, driver.userId)).limit(1);
      if (user) return user;
    }

    const email = driver.email?.toLowerCase();
    const [taken] = email ? await tx.select().from(users).where(eq(users.email, email)).limit(1) : [];
    const own = taken && taken.tenantId === driver.tenantId && taken.role === 'driver' ? taken : null;
    const [user] = own ? [own] : await tx.insert(users).values({
      tenantId: driver.tenantId,
      email: email && !taken ? email : `driver-${driver.id}@drivers.homer.io`,
      name: driver.name,
      role: 'driver',
    }).returning();
    await tx.update(drivers).set({ userId: user.id, updatedAt: new Date() }).where(eq(drivers.id, driver.id));
    return user;
  });
}
