import { eq, and, isNull, sql } from 'drizzle-orm';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import type { InviteUserInput, Role } from '@homer-io/shared';
import { db } from '../../lib/db/index.js';
import { drivers, freeColor } from '../../lib/db/schema/drivers.js';
import { users } from '../../lib/db/schema/users.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { HttpError } from '../../lib/errors.js';
import { logActivity } from '../../lib/activity.js';
import { sendTransactionalEmail, escapeHtml } from '../../lib/email.js';
import { logger } from '../../lib/logger.js';
import { config } from '../../config.js';

export async function inviteUser(
  tenantId: string,
  input: InviteUserInput,
  invitedBy?: string,
) {
  // Check if email already exists
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email.toLowerCase()))
    .limit(1);

  if (existing) {
    throw new HttpError(409, 'Email already registered');
  }

  // Generate temporary password
  const tempPassword = randomBytes(12).toString('base64url');
  const passwordHash = await argon2.hash(tempPassword);

  const [user] = await db
    .insert(users)
    .values({
      tenantId,
      email: input.email.toLowerCase(),
      passwordHash,
      name: input.name,
      role: input.role,
    })
    .returning({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      isActive: users.isActive,
      createdAt: users.createdAt,
    });

  // A driver's account is of use only with a driver behind it: the one from the
  // fleet with this address, or a new one.
  if (input.role === 'driver') {
    const linked = await db.update(drivers).set({ userId: user.id })
      .where(and(eq(drivers.tenantId, tenantId), isNull(drivers.userId), sql`lower(${drivers.email}) = ${user.email}`))
      .returning({ id: drivers.id });
    if (linked.length === 0) {
      await db.insert(drivers).values({ tenantId, userId: user.id, name: user.name, email: user.email, status: 'available', color: freeColor(tenantId) });
    }
  }

  await logActivity({
    tenantId,
    userId: invitedBy,
    action: 'invite',
    entityType: 'user',
    entityId: user.id,
    metadata: { email: input.email, role: input.role },
  });

  // Send invite email
  db.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId)).limit(1)
    .then(([tenant]) => {
      if (tenant) {
        const safeName = escapeHtml(tenant.name);
        sendTransactionalEmail(
          input.email,
          `You've been invited to ${tenant.name} on HOMER.io`,
          `<h2>Welcome to HOMER.io!</h2>
           <p>You've been invited to join <strong>${safeName}</strong>.</p>
           <p>Your temporary password is: <code>${tempPassword}</code></p>
           <p><a href="${config.app.frontendUrl}/login">Sign in here</a></p>
           <p>Please change your password after your first login.</p>`
        ).catch(err => logger.error({ err }, '[team] invite email failed'));
      }
    })
    .catch(err => logger.error({ err }, '[team] tenant lookup for invite email failed'));

  return {
    ...user,
    createdAt: user.createdAt.toISOString(),
  };
}

export async function listTeamMembers(tenantId: string) {
  const members = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      isActive: users.isActive,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.tenantId, tenantId));

  return members.map(m => ({
    ...m,
    lastLoginAt: m.lastLoginAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
  }));
}

export async function updateMemberRole(
  tenantId: string,
  userId: string,
  role: Role,
  requestingUserId: string,
) {
  if (userId === requestingUserId) {
    throw new HttpError(400, 'Cannot change your own role');
  }

  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);

  if (!target) {
    throw new HttpError(404, 'User not found');
  }

  if (target.role === 'owner') {
    throw new HttpError(403, 'Cannot change the owner role');
  }

  const [updated] = await db
    .update(users)
    .set({ role, updatedAt: new Date() })
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .returning({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      isActive: users.isActive,
      createdAt: users.createdAt,
    });

  await logActivity({
    tenantId,
    userId: requestingUserId,
    action: 'update_role',
    entityType: 'user',
    entityId: userId,
    metadata: { newRole: role, previousRole: target.role },
  });

  return {
    ...updated,
    createdAt: updated.createdAt.toISOString(),
  };
}

export async function deactivateMember(
  tenantId: string,
  userId: string,
  requestingUserId: string,
) {
  if (userId === requestingUserId) {
    throw new HttpError(400, 'Cannot deactivate yourself');
  }

  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);

  if (!target) {
    throw new HttpError(404, 'User not found');
  }

  if (target.role === 'owner') {
    throw new HttpError(403, 'Cannot deactivate the owner');
  }

  const [deactivated] = await db
    .update(users)
    .set({ isActive: false, updatedAt: new Date() })
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .returning({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      isActive: users.isActive,
      createdAt: users.createdAt,
    });

  await logActivity({
    tenantId,
    userId: requestingUserId,
    action: 'deactivate',
    entityType: 'user',
    entityId: userId,
  });

  return {
    ...deactivated,
    createdAt: deactivated.createdAt.toISOString(),
  };
}
