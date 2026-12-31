import { eq, and, sql, inArray, notInArray } from 'drizzle-orm';
import type { PaginationInput, CreateRouteInput, StopResult } from '@homer-io/shared';
import { db } from '../../lib/db/index.js';
import { routes, routeStatusEnum } from '../../lib/db/schema/routes.js';
import { orders } from '../../lib/db/schema/orders.js';
import { drivers } from '../../lib/db/schema/drivers.js';
import { notifications } from '../../lib/db/schema/notifications.js';
import { users } from '../../lib/db/schema/users.js';
import { NotFoundError, HttpError } from '../../lib/errors.js';
import { broadcastToTenant } from '../../lib/ws/index.js';
import { logActivity } from '../../lib/activity.js';
import { enqueueWebhook } from '../../lib/webhooks.js';
import { enqueueCustomerNotification } from '../customer-notifications/service.js';
import { enqueueDeliveryLearning } from '../../lib/delivery-learning.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { checkDeliveryLimits } from '../cannabis/service.js';
import { logger } from '../../lib/logger.js';
import { tapTime } from '../../lib/tap-time.js';

export async function createRoute(tenantId: string, input: CreateRouteInput) {
  const [route] = await db.transaction(async (tx) => {
    const [newRoute] = await tx
      .insert(routes)
      .values({
        tenantId,
        name: input.name,
        driverId: input.driverId,
        vehicleId: input.vehicleId,
        depotAddress: input.depotAddress,
        depotLat: input.depotLat?.toString(),
        depotLng: input.depotLng?.toString(),
        plannedStartAt: input.plannedStartAt ? new Date(input.plannedStartAt) : undefined,
        plannedEndAt: input.plannedEndAt ? new Date(input.plannedEndAt) : undefined,
        totalStops: input.orderIds?.length ?? 0,
      })
      .returning();

    // Assign orders to route — single bulk UPDATE with a CASE WHEN expression
    // so we set each order's stopSequence in one round-trip instead of N.
    if (input.orderIds?.length) {
      // Pre-check: verify every orderId exists for this tenant. Preserves the
      // prior implicit semantics where a caller-supplied bogus id would simply
      // not match and silently be ignored — now we fail loudly, which is safer
      // and matches how `batchAssignToRoute` is expected to behave.
      const existing = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(and(inArray(orders.id, input.orderIds), eq(orders.tenantId, tenantId)));
      if (existing.length !== input.orderIds.length) {
        throw new NotFoundError('One or more orders not found for this tenant');
      }

      const cases = input.orderIds.map(
        (id, i) => sql`WHEN ${id} THEN ${i + 1}`,
      );
      const stopSequenceExpr = sql`CASE ${orders.id} ${sql.join(cases, sql` `)} END`;

      await tx.update(orders)
        .set({
          routeId: newRoute.id,
          stopSequence: stopSequenceExpr,
          status: 'assigned',
          updatedAt: new Date(),
        })
        .where(and(inArray(orders.id, input.orderIds), eq(orders.tenantId, tenantId)));
    }

    return [newRoute];
  });

  // Check for time window overlaps (warnings only, not errors)
  const warnings: string[] = [];
  if (input.orderIds?.length) {
    const assignedOrders = await db.select({
      id: orders.id,
      recipientName: orders.recipientName,
      stopSequence: orders.stopSequence,
      timeWindowStart: orders.timeWindowStart,
      timeWindowEnd: orders.timeWindowEnd,
    }).from(orders)
      .where(and(eq(orders.routeId, route.id), eq(orders.tenantId, tenantId)))
      .orderBy(orders.stopSequence);

    const withWindows = assignedOrders.filter(o => o.timeWindowStart && o.timeWindowEnd);
    for (let i = 1; i < withWindows.length; i++) {
      const prev = withWindows[i - 1];
      const curr = withWindows[i];
      if (prev.timeWindowEnd! > curr.timeWindowStart!) {
        warnings.push(`Time windows overlap between stop ${prev.stopSequence} (${prev.recipientName}) and stop ${curr.stopSequence} (${curr.recipientName})`);
      }
    }
  }

  // Delivery limits check (any industry with delivery_limits feature)
  if (input.orderIds?.length) {
    try {
      const [tenant] = await db.select({ settings: tenants.settings })
        .from(tenants).where(eq(tenants.id, tenantId)).limit(1);
      const tSettings = (tenant?.settings ?? {}) as Record<string, unknown>;
      const feats = (tSettings.enabledFeatures ?? []) as string[];
      if (feats.includes('delivery_limits')) {
        const limits = await checkDeliveryLimits(tenantId, route.id);
        warnings.push(...limits.warnings);
      }
    } catch {
      // Non-critical — don't block route creation
    }
  }

  return { ...route, warnings };
}

export async function listRoutes(tenantId: string, pagination: PaginationInput, status?: string) {
  const { page, limit } = pagination;
  const offset = (page - 1) * limit;

  const conditions = [eq(routes.tenantId, tenantId)];
  if (status && routeStatusEnum.enumValues.includes(status as any)) {
    conditions.push(eq(routes.status, status as any));
  }

  const where = and(...conditions);

  const [items, countResult] = await Promise.all([
    db.select().from(routes).where(where)
      .limit(limit).offset(offset)
      .orderBy(routes.createdAt),
    db.select({ count: sql<number>`count(*)` }).from(routes).where(where),
  ]);

  const total = Number(countResult[0]?.count ?? 0);
  return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
}

export async function getRoute(tenantId: string, id: string) {
  const [route] = await db.select().from(routes)
    .where(and(eq(routes.id, id), eq(routes.tenantId, tenantId)))
    .limit(1);
  if (!route) throw new NotFoundError('Route not found');

  // Get associated orders
  const routeOrders = await db.select().from(orders)
    .where(and(eq(orders.routeId, id), eq(orders.tenantId, tenantId)))
    .orderBy(orders.stopSequence);

  return { ...route, orders: routeOrders };
}

export async function updateRoute(tenantId: string, id: string, input: Partial<CreateRouteInput>) {
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (input.name !== undefined) updates.name = input.name;
  if (input.driverId !== undefined) updates.driverId = input.driverId;
  if (input.vehicleId !== undefined) updates.vehicleId = input.vehicleId;

  const [route] = await db.update(routes)
    .set(updates)
    .where(and(eq(routes.id, id), eq(routes.tenantId, tenantId)))
    .returning();
  if (!route) throw new NotFoundError('Route not found');
  return route;
}

export async function deleteRoute(tenantId: string, id: string) {
  await db.transaction(async (tx) => {
    // Unassign orders
    await tx.update(orders)
      .set({ routeId: null, stopSequence: null, status: 'received', updatedAt: new Date() })
      .where(and(eq(orders.routeId, id), eq(orders.tenantId, tenantId)));

    const result = await tx.delete(routes)
      .where(and(eq(routes.id, id), eq(routes.tenantId, tenantId)))
      .returning({ id: routes.id });
    if (result.length === 0) throw new NotFoundError('Route not found');
  });
}

export async function optimizeRoute(tenantId: string, routeId: string) {
  // Metered billing — feature key is 'aiOptimizations' for legacy reasons (now OSRM+VRP powered)
  const { recordMeteredUsage } = await import('../billing/service.js');
  const meter = await recordMeteredUsage(tenantId, 'aiOptimizations');
  if (!meter.allowed) {
    throw new Error(meter.reason || 'Route optimization quota exceeded. Enable Pay-as-you-go in Settings > Billing.');
  }

  const routeData = await getRoute(tenantId, routeId);

  if (routeData.orders.length === 0) {
    return { message: 'No orders to optimize', route: routeData, optimized: false };
  }

  // Build stop data from orders with valid coordinates
  const { optimizeRouteStops } = await import('../../lib/routing/index.js');

  const stops = routeData.orders
    .map((order, idx) => ({
      id: order.id,
      lat: order.deliveryLat ? Number(order.deliveryLat) : NaN,
      lng: order.deliveryLng ? Number(order.deliveryLng) : NaN,
      originalIndex: idx,
    }))
    .filter(s => !isNaN(s.lat) && !isNaN(s.lng));

  if (stops.length < 2) {
    return { message: 'Not enough geocoded orders to optimize', route: routeData, optimized: false };
  }

  const depot = routeData.depotLat && routeData.depotLng
    ? { lat: Number(routeData.depotLat), lng: Number(routeData.depotLng) }
    : undefined;

  try {
    const result = await optimizeRouteStops(stops, depot);

    // Update stopSequence on orders in a transaction
    await db.transaction(async (tx) => {
      for (let newSeq = 0; newSeq < result.orderedStopIds.length; newSeq++) {
        const orderId = result.orderedStopIds[newSeq];
        await tx.update(orders)
          .set({ stopSequence: newSeq + 1, updatedAt: new Date() })
          .where(and(eq(orders.id, orderId), eq(orders.tenantId, tenantId)));
      }

      const method = result.usedOsrm ? 'OSRM+VRP' : 'VRP (approximate distances)';
      await tx.update(routes)
        .set({
          optimizationNotes: `${method} optimized on ${new Date().toISOString()}. Sequence: ${result.orderedIndices.join(' → ')}`,
          totalDistance: String(Math.round(result.totalDistance / 1000 * 100) / 100), // meters → km
          totalDuration: Math.round(result.totalDuration / 60), // seconds → minutes
          waypoints: result.geometry ? [result.geometry] : [],
          updatedAt: new Date(),
        })
        .where(and(eq(routes.id, routeId), eq(routes.tenantId, tenantId)));
    });

    const updatedRoute = await getRoute(tenantId, routeId);
    return {
      message: 'Route optimized successfully',
      route: updatedRoute,
      optimized: true,
    };
  } catch (error) {
    return {
      message: 'Route optimization failed: ' + (error instanceof Error ? error.message : 'Unknown error'),
      route: routeData,
      optimized: false,
    };
  }
}

// ---- Route Status Transitions ----

const VALID_TRANSITIONS: Record<string, string[]> = {
  draft: ['planned'],
  planned: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export async function transitionRouteStatus(
  tenantId: string,
  routeId: string,
  newStatus: 'planned' | 'in_progress' | 'completed' | 'cancelled',
  userId?: string,
  now = new Date(),
) {
  const [route] = await db
    .select()
    .from(routes)
    .where(and(eq(routes.id, routeId), eq(routes.tenantId, tenantId)))
    .limit(1);

  if (!route) throw new NotFoundError('Route not found');

  const allowed = VALID_TRANSITIONS[route.status] ?? [];
  // Any non-terminal status can transition to 'cancelled'
  if (!allowed.includes(newStatus) && !(newStatus === 'cancelled' && route.status !== 'completed' && route.status !== 'cancelled')) {
    throw new HttpError(422, `Cannot transition from '${route.status}' to '${newStatus}'`);
  }

  const routeUpdates: Record<string, unknown> = {
    status: newStatus,
    updatedAt: now,
  };

  if (newStatus === 'in_progress') {
    routeUpdates.actualStartAt = now;
  }
  if (newStatus === 'completed') {
    routeUpdates.actualEndAt = now;
  }

  const moved = await db.transaction(async (tx) => {
    // Only from the status read above: of two requests at once, one moves the route and tells the customers.
    const [updated] = await tx
      .update(routes)
      .set(routeUpdates)
      .where(and(eq(routes.id, routeId), eq(routes.tenantId, tenantId), eq(routes.status, route.status)))
      .returning({ id: routes.id });
    if (!updated) return false;

    // Update driver status based on route transition
    if (route.driverId) {
      if (newStatus === 'in_progress') {
        await tx
          .update(drivers)
          .set({ status: 'on_route', updatedAt: now })
          .where(eq(drivers.id, route.driverId));
      } else if (newStatus === 'completed' || newStatus === 'cancelled') {
        await tx
          .update(drivers)
          .set({ status: 'available', updatedAt: now })
          .where(eq(drivers.id, route.driverId));
      }
    }

    // Update order statuses when route starts
    if (newStatus === 'in_progress') {
      await tx
        .update(orders)
        .set({ status: 'in_transit', updatedAt: now })
        .where(and(eq(orders.routeId, routeId), eq(orders.tenantId, tenantId), notInArray(orders.status, ENDED)));
    }
    return true;
  });
  if (!moved) return getRoute(tenantId, routeId);

  // Broadcast via Socket.IO
  broadcastToTenant(tenantId, 'route:status', {
    routeId,
    routeName: route.name,
    previousStatus: route.status,
    newStatus,
    driverId: route.driverId,
    timestamp: now.toISOString(),
  });

  // Log activity
  await logActivity({
    tenantId,
    userId,
    action: `route_${newStatus}`,
    entityType: 'route',
    entityId: routeId,
    metadata: { previousStatus: route.status, newStatus },
  });

  // Webhook: route status change
  const webhookEventMap: Record<string, string> = {
    planned: 'route.planned', in_progress: 'route.started',
    completed: 'route.completed', cancelled: 'route.cancelled',
  };
  if (webhookEventMap[newStatus]) {
    // Fire-and-forget enqueue. BullMQ handles delivery retry; only the
    // enqueue itself can fail here (e.g. Redis down) — log loudly if so.
    enqueueWebhook(tenantId, webhookEventMap[newStatus], { routeId, routeName: route.name, previousStatus: route.status, newStatus, driverId: route.driverId }).catch(err =>
      logger.error({ err, tenantId, routeId, event: webhookEventMap[newStatus] }, '[routes] Failed to enqueue webhook on route status change'),
    );
  }

  // Customer notifications: driver_en_route for all orders when route starts
  if (newStatus === 'in_progress') {
    const routeOrders = await db.select().from(orders)
      .where(and(eq(orders.routeId, routeId), eq(orders.tenantId, tenantId), notInArray(orders.status, ENDED)));
    for (const order of routeOrders) {
      enqueueCustomerNotification(tenantId, order.id, 'driver_en_route').catch(err =>
        logger.error({ err, tenantId, orderId: order.id }, '[routes] Failed to enqueue driver_en_route customer notification'),
      );
    }
  }

  // Return updated route
  return getRoute(tenantId, routeId);
}

// ---- Delivery Stop Completion ----

const ENDED: Array<'delivered' | 'failed' | 'returned'> = ['delivered', 'failed', 'returned'];

/**
 * Ends a stop at the moment the driver tapped. The phone sends again when it
 * lost the answer, so the same result once more is fine and changes nothing.
 * Another result for an ended stop is refused.
 */
export async function completeStop(
  tenantId: string,
  routeId: string,
  orderId: string,
  result: StopResult,
  userId?: string,
) {
  const [route] = await db
    .select()
    .from(routes)
    .where(and(eq(routes.id, routeId), eq(routes.tenantId, tenantId)))
    .limit(1);

  if (!route) throw new NotFoundError('Route not found');

  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.routeId, routeId), eq(orders.tenantId, tenantId)))
    .limit(1);

  if (!order) throw new NotFoundError('Order not found on this route');

  const now = tapTime(result.completedAt, route.actualStartAt);

  const ended = await db.transaction(async (tx) => {
    // Of two requests at once, only one ends the stop and counts it.
    const [updated] = await tx
      .update(orders)
      .set({
        status: result.status,
        failureReason: result.failureReason ?? null,
        completedAt: now,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, orderId), eq(orders.tenantId, tenantId), notInArray(orders.status, ENDED)))
      .returning({ id: orders.id });
    if (!updated) return false;

    await tx
      .update(routes)
      .set({
        completedStops: sql`${routes.completedStops} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(routes.id, routeId), eq(routes.tenantId, tenantId)));
    return true;
  });

  if (!ended) {
    const [{ status }] = await db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)).limit(1);
    if (status !== result.status) throw new HttpError(422, `Order is already ${status}`);
    return finishRouteWhenDone(tenantId, routeId, userId, now);
  }

  // Find a dispatcher/admin to notify
  const [dispatcher] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(
      eq(users.tenantId, tenantId),
      eq(users.isActive, true),
      sql`${users.role} IN ('owner', 'admin', 'dispatcher')`,
    ))
    .limit(1);

  if (dispatcher) {
    const notifTitle = result.status === 'delivered'
      ? `Delivery completed: ${order.recipientName}`
      : `Delivery failed: ${order.recipientName}`;

    const notifBody = result.status === 'delivered'
      ? `Order to ${order.recipientName} was successfully delivered on route "${route.name}".`
      : `Order to ${order.recipientName} failed on route "${route.name}". Reason: ${result.failureReason || 'Not specified'}`;

    await db.insert(notifications).values({
      tenantId,
      userId: dispatcher.id,
      type: result.status === 'delivered' ? 'delivery_completed' : 'delivery_failed',
      title: notifTitle,
      body: notifBody,
      data: { routeId, orderId, status: result.status },
    });

    // Broadcast notification
    broadcastToTenant(tenantId, 'notification:new', {
      type: result.status === 'delivered' ? 'delivery_completed' : 'delivery_failed',
      title: notifTitle,
      body: notifBody,
      routeId,
      orderId,
      timestamp: now.toISOString(),
    });
  }

  // Broadcast delivery event
  broadcastToTenant(tenantId, 'delivery:event', {
    routeId,
    routeName: route.name,
    orderId,
    recipientName: order.recipientName,
    status: result.status,
    failureReason: result.failureReason ?? null,
    timestamp: now.toISOString(),
  });

  // Log activity
  await logActivity({
    tenantId,
    userId,
    action: result.status === 'delivered' ? 'order_delivered' : 'order_failed',
    entityType: 'order',
    entityId: orderId,
    metadata: { routeId, status: result.status, failureReason: result.failureReason },
  });

  // Webhook: delivery event
  const webhookEvent = result.status === 'delivered' ? 'delivery.completed' : 'delivery.failed';
  enqueueWebhook(tenantId, webhookEvent, { routeId, orderId, recipientName: order.recipientName, status: result.status, failureReason: result.failureReason ?? null }).catch(err =>
    logger.error({ err, tenantId, routeId, orderId, event: webhookEvent }, '[routes] Failed to enqueue delivery webhook'),
  );
  enqueueWebhook(tenantId, result.status === 'delivered' ? 'order.delivered' : 'order.failed', { orderId, recipientName: order.recipientName, status: result.status }).catch(err =>
    logger.error({ err, tenantId, orderId }, '[routes] Failed to enqueue order status webhook'),
  );

  // Customer notification: delivered or failed
  enqueueCustomerNotification(tenantId, orderId, result.status).catch(err =>
    logger.error({ err, tenantId, orderId, status: result.status }, '[routes] Failed to enqueue customer notification'),
  );

  // Delivery learning: record metrics + build address intelligence
  enqueueDeliveryLearning(tenantId, orderId, routeId, result.status, result.failureReason, now).catch(err =>
    logger.error({ err, tenantId, orderId, routeId }, '[routes] Failed to enqueue delivery learning'),
  );

  return finishRouteWhenDone(tenantId, routeId, userId, now);
}

/** Closes the route once its last stop has ended, and tells how far it is. */
async function finishRouteWhenDone(tenantId: string, routeId: string, userId: string | undefined, now: Date) {
  const [route] = await db
    .select({ completedStops: routes.completedStops, totalStops: routes.totalStops, status: routes.status })
    .from(routes)
    .where(and(eq(routes.id, routeId), eq(routes.tenantId, tenantId)))
    .limit(1);

  if (route && route.completedStops >= route.totalStops && route.totalStops > 0 && route.status === 'in_progress') {
    await transitionRouteStatus(tenantId, routeId, 'completed', userId, now);
  }
  return { success: true, completedStops: route?.completedStops ?? 0, totalStops: route?.totalStops ?? 0 };
}
