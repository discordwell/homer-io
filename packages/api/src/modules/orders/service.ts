import { eq, and, sql, ilike, gte, lte, desc, asc, inArray, notInArray } from 'drizzle-orm';
import type { CreateOrderInput, EditOrderInput, UpdateOrderStatusInput, PaginationInput } from '@homer-io/shared';
import { resolveCsvAliases } from '@homer-io/shared';
import { db } from '../../lib/db/index.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { orders, orderStatusEnum } from '../../lib/db/schema/orders.js';
import { routes } from '../../lib/db/schema/routes.js';
import { NotFoundError, HttpError } from '../../lib/errors.js';
import { stopSequenceOf } from '../../lib/stop-sequence.js';
import { findPlace } from '../../lib/find-place.js';
import { lookUpPlaces, ordersChanged } from './places.js';
import { logActivity } from '../../lib/activity.js';
import { hasFeature } from '@homer-io/shared';
import { checkDeliveryZone } from '../cannabis/service.js';
import { assertOrderLimitAndLock } from '../billing/service.js';

export async function createOrder(tenantId: string, input: CreateOrderInput) {
  let requiresSignature = input.requiresSignature;
  let requiresPhoto = input.requiresPhoto;
  let serviceDurationMinutes = input.serviceDurationMinutes;
  const place = input.deliveryAddress.coords ?? await findPlace(input.deliveryAddress);

  const [tenant] = await db.select({ industry: tenants.industry, settings: tenants.settings })
    .from(tenants).where(eq(tenants.id, tenantId)).limit(1);

  const tenantSettings = (tenant?.settings ?? {}) as Record<string, unknown>;
  const features = (tenantSettings.enabledFeatures ?? []) as string[];

  // Feature-based auto-enforcement (works across all industries)
  if (hasFeature(features, 'id_verification') || hasFeature(features, 'controlled_substances')) {
    requiresSignature = true;
  }
  if (hasFeature(features, 'delivery_photo')) {
    requiresPhoto = true;
  }
  if (hasFeature(features, 'id_verification') && !serviceDurationMinutes) {
    serviceDurationMinutes = 5;
  }

  // Delivery zone validation (any industry with delivery_zones enabled)
  if (hasFeature(features, 'delivery_zones')) {
    const lat = place?.lat;
    const lng = place?.lng;
    const zip = input.deliveryAddress.zip || '';
    if (lat && lng) {
      const zoneCheck = await checkDeliveryZone(tenantId, lat, lng, zip);
      if (!zoneCheck.allowed) {
        throw new HttpError(422, zoneCheck.reason || 'Delivery address is outside allowed zone');
      }
    }
  }

  // Enforce the plan's monthly order limit atomically with the insert so two
  // concurrent createOrder calls cannot both pass the check and both insert.
  // assertOrderLimitAndLock takes a per-tenant advisory xact lock; different
  // tenants never contend.
  const order = await db.transaction(async (tx) => {
    await assertOrderLimitAndLock(tx, tenantId, 1);
    const [row] = await tx
      .insert(orders)
      .values({
        tenantId,
        externalId: input.externalId,
        recipientName: input.recipientName,
        recipientPhone: input.recipientPhone,
        recipientEmail: input.recipientEmail,
        pickupAddress: input.pickupAddress,
        deliveryAddress: input.deliveryAddress,
        deliveryLat: place?.lat.toString() ?? null,
        deliveryLng: place?.lng.toString() ?? null,
        packageCount: input.packageCount,
        weight: input.weight?.toString(),
        volume: input.volume?.toString(),
        priority: input.priority,
        timeWindowStart: input.timeWindow?.start ? new Date(input.timeWindow.start) : undefined,
        timeWindowEnd: input.timeWindow?.end ? new Date(input.timeWindow.end) : undefined,
        notes: input.notes,
        serviceDurationMinutes,
        orderType: input.orderType,
        barcodes: input.barcodes,
        customFields: input.customFields,
        requiresSignature,
        requiresPhoto,
        // Sender / gift fields
        senderName: input.senderName,
        senderEmail: input.senderEmail,
        senderPhone: input.senderPhone,
        giftMessage: input.giftMessage,
        isGift: input.isGift || !!input.giftMessage,
        showSender: input.showSender ?? false,
        // Pharmacy compliance
        isControlledSubstance: input.isControlledSubstance || false,
        controlledSchedule: input.controlledSchedule,
        isColdChain: input.isColdChain || false,
        patientDob: input.patientDob,
        prescriberName: input.prescriberName,
        prescriberNpi: input.prescriberNpi,
        hipaaSafeNotes: input.hipaaSafeNotes,
        // Grocery
        substitutionAllowed: input.substitutionAllowed,
        substitutionNotes: input.substitutionNotes,
        temperatureZone: input.temperatureZone,
        // Furniture
        crewSize: input.crewSize,
        assemblyRequired: input.assemblyRequired,
        haulAway: input.haulAway,
        // Cash-on-delivery / Copay
        cashAmount: input.cashAmount?.toString(),
        paymentMethod: input.paymentMethod,
      })
      .returning();
    return row;
  });
  logActivity({ tenantId, action: 'order_created', entityType: 'order', entityId: order.id });
  ordersChanged(tenantId);
  return order;
}

export async function listOrders(
  tenantId: string,
  pagination: PaginationInput,
  status?: string,
  search?: string,
  dateFrom?: string,
  dateTo?: string,
  sortBy?: string,
  sortDir?: 'asc' | 'desc',
) {
  const { page, limit } = pagination;
  const offset = (page - 1) * limit;

  const conditions = [eq(orders.tenantId, tenantId)];
  if (status && orderStatusEnum.enumValues.includes(status as any)) {
    conditions.push(eq(orders.status, status as any));
  }
  if (search) {
    const escaped = search.replace(/[%_\\]/g, '\\$&');
    conditions.push(ilike(orders.recipientName, `%${escaped}%`));
  }
  if (dateFrom) {
    conditions.push(gte(orders.createdAt, new Date(dateFrom)));
  }
  if (dateTo) {
    // If dateTo is a bare date (YYYY-MM-DD), set to end of that day so the full day is included
    const dateToVal = dateTo.length === 10 ? new Date(dateTo + 'T23:59:59.999Z') : new Date(dateTo);
    conditions.push(lte(orders.createdAt, dateToVal));
  }

  const where = and(...conditions);

  // Determine sort column and direction
  const sortColumn = (() => {
    switch (sortBy) {
      case 'recipientName': return orders.recipientName;
      case 'priority': return orders.priority;
      case 'status': return orders.status;
      case 'createdAt':
      default: return orders.createdAt;
    }
  })();
  const orderByClause = sortDir === 'asc' ? asc(sortColumn) : desc(sortColumn);

  // M3: explicit column list — avoid pulling heavy JSONB blobs (barcodes, customFields,
  // pickupAddress) and PHI-sensitive text (hipaaSafeNotes) on list views. Only columns
  // the LIST UI / orders store actually consume.
  const listColumns = {
    id: orders.id,
    externalId: orders.externalId,
    status: orders.status,
    priority: orders.priority,
    recipientName: orders.recipientName,
    recipientPhone: orders.recipientPhone,
    recipientEmail: orders.recipientEmail,
    deliveryAddress: orders.deliveryAddress,
    deliveryLat: orders.deliveryLat,
    deliveryLng: orders.deliveryLng,
    timeWindowStart: orders.timeWindowStart,
    timeWindowEnd: orders.timeWindowEnd,
    packageCount: orders.packageCount,
    weight: orders.weight,
    volume: orders.volume,
    notes: orders.notes,
    routeId: orders.routeId,
    stopSequence: orders.stopSequence,
    createdAt: orders.createdAt,
  };
  const [items, countResult] = await Promise.all([
    db.select(listColumns).from(orders).where(where)
      .limit(limit).offset(offset)
      .orderBy(orderByClause, desc(orders.createdAt)),
    db.select({ count: sql<number>`count(*)` }).from(orders).where(where),
  ]);

  const total = Number(countResult[0]?.count ?? 0);
  return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
}

export async function getOrder(tenantId: string, id: string) {
  const [order] = await db.select().from(orders)
    .where(and(eq(orders.id, id), eq(orders.tenantId, tenantId)))
    .limit(1);
  if (!order) throw new NotFoundError('Order not found');
  return order;
}

/** Corrects an order that is not done yet. A changed address is looked up again unless a pin comes with it. */
export async function editOrder(tenantId: string, id: string, input: EditOrderInput) {
  const { timeWindow, place: pin, ...plain } = input;
  const place = pin ?? (input.deliveryAddress && await findPlace(input.deliveryAddress));
  const [order] = await db.update(orders)
    .set({
      ...plain,
      ...((pin || input.deliveryAddress) && { deliveryLat: place?.lat.toString() ?? null, deliveryLng: place?.lng.toString() ?? null }),
      ...(timeWindow !== undefined && { timeWindowStart: timeWindow ? new Date(timeWindow.start) : null, timeWindowEnd: timeWindow ? new Date(timeWindow.end) : null }),
      updatedAt: new Date(),
    })
    .where(and(eq(orders.id, id), eq(orders.tenantId, tenantId), notInArray(orders.status, ['delivered', 'returned'])))
    .returning();
  if (!order) {
    await getOrder(tenantId, id);
    throw new HttpError(409, 'This order is done and stays as it is');
  }
  logActivity({ tenantId, action: 'order_edited', entityType: 'order', entityId: id, metadata: { fields: Object.keys(input) } });
  ordersChanged(tenantId);
  return order;
}

export async function updateOrderStatus(tenantId: string, id: string, input: UpdateOrderStatusInput) {
  const updates: Record<string, unknown> = {
    status: input.status,
    updatedAt: new Date(),
  };
  if (input.failureReason) updates.failureReason = input.failureReason;
  if (input.notes) updates.notes = input.notes;
  if (input.status === 'delivered' || input.status === 'failed') {
    updates.completedAt = new Date();
  }

  const [order] = await db.update(orders)
    .set(updates)
    .where(and(eq(orders.id, id), eq(orders.tenantId, tenantId)))
    .returning();
  if (!order) throw new NotFoundError('Order not found');
  logActivity({ tenantId, action: 'order_status_updated', entityType: 'order', entityId: id, metadata: { newStatus: input.status } });
  return order;
}

/** Takes an order that was not delivered off its route and back among those to plan. Its old promise is gone. */
export async function deliverAgain(tenantId: string, id: string, userId: string) {
  const [order] = await db.update(orders)
    .set({
      status: 'received', routeId: null, stopSequence: null, completedAt: null, failureReason: null, failureCategory: null,
      timeWindowStart: null, timeWindowEnd: null, updatedAt: new Date(),
    })
    .where(and(eq(orders.id, id), eq(orders.tenantId, tenantId), inArray(orders.status, ['failed', 'returned'])))
    .returning();
  if (!order) throw new HttpError(409, 'This order is not waiting for another try');
  logActivity({ tenantId, userId, action: 'order_again', entityType: 'order', entityId: id });
  ordersChanged(tenantId);
  return order;
}

export async function deleteOrder(tenantId: string, id: string) {
  const result = await db.delete(orders)
    .where(and(eq(orders.id, id), eq(orders.tenantId, tenantId)))
    .returning({ id: orders.id });
  if (result.length === 0) throw new NotFoundError('Order not found');
  logActivity({ tenantId, action: 'order_deleted', entityType: 'order', entityId: id });
  ordersChanged(tenantId);
}

export async function importOrdersCsv(tenantId: string, rows: Array<Record<string, string | undefined>>) {
  const created: Array<typeof orders.$inferSelect> = [];
  const errors: Array<{ row: number; error: string }> = [];

  // Use a transaction so partial imports can be rolled back on catastrophic failure.
  // assertOrderLimitAndLock takes a per-tenant advisory xact lock and verifies
  // count(orders) + rows.length <= limit *inside* the tx, before any insert —
  // so concurrent imports (or concurrent single-order creations) for the same
  // tenant serialize and cannot collectively overshoot the plan limit.
  await db.transaction(async (tx) => {
    await assertOrderLimitAndLock(tx, tenantId, rows.length);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        const aliases = resolveCsvAliases(row);
        const coords = aliases.latitude && aliases.longitude
          ? { lat: aliases.latitude, lng: aliases.longitude }
          : undefined;
        const [order] = await tx
          .insert(orders)
          .values({
            tenantId,
            externalId: aliases.externalId,
            recipientName: row.recipient_name || row.name || 'Unknown',
            recipientPhone: row.phone,
            recipientEmail: row.email || undefined,
            deliveryAddress: {
              street: row.street || row.address || '',
              city: row.city || '',
              state: row.state || '',
              zip: row.zip || row.postal_code || '',
              country: row.country || 'US',
              ...(coords ? { coords } : {}),
            },
            deliveryLat: aliases.latitude?.toString() ?? null,
            deliveryLng: aliases.longitude?.toString() ?? null,
            packageCount: row.packages ? parseInt(row.packages) || 1 : 1,
            weight: aliases.weight?.toString() ?? null,
            volume: aliases.volume?.toString() ?? null,
            timeWindowStart: aliases.timeWindowStart ? new Date(aliases.timeWindowStart) : undefined,
            timeWindowEnd: aliases.timeWindowEnd ? new Date(aliases.timeWindowEnd) : undefined,
            serviceDurationMinutes: aliases.serviceDurationMinutes,
            orderType: aliases.orderType ?? 'delivery',
            barcodes: aliases.barcodes,
            notes: row.notes,
            giftMessage: row.gift_message,
            senderName: row.sender_name,
            isGift: !!row.gift_message || !!row.sender_name,
            priority: row.priority === 'high' || row.priority === 'urgent' ? row.priority : 'normal',
          })
          .returning();
        created.push(order);
      } catch {
        errors.push({ row: i + 1, error: 'Failed to import row' });
      }
    }
  });

  logActivity({ tenantId, action: 'orders_imported', entityType: 'order', metadata: { count: created.length } });
  ordersChanged(tenantId);
  lookUpPlaces(tenantId);
  return { imported: created.length, errors, total: rows.length };
}

export async function batchUpdateStatus(tenantId: string, orderIds: string[], status: string) {
  // Validate status is a valid enum value
  if (!orderStatusEnum.enumValues.includes(status as any)) {
    throw new NotFoundError('Invalid order status');
  }
  const result = await db.update(orders)
    .set({
      status: status as any,
      updatedAt: new Date(),
      ...(status === 'delivered' || status === 'failed' ? { completedAt: new Date() } : {}),
    })
    .where(and(
      eq(orders.tenantId, tenantId),
      inArray(orders.id, orderIds),
    ))
    .returning({ id: orders.id });

  await logActivity({ tenantId, action: 'batch_status_updated', entityType: 'order', metadata: { count: result.length, newStatus: status } });
  return { updated: result.length };
}

export async function batchAssignToRoute(tenantId: string, orderIds: string[], routeId: string) {
  // Empty input: nothing to assign. Match prior behavior (no-op transaction).
  if (orderIds.length === 0) {
    await logActivity({ tenantId, action: 'batch_assigned', entityType: 'order', metadata: { count: 0, routeId } });
    return { assigned: 0 };
  }

  await db.transaction(async (tx) => {
    // Pre-check: ensure all orderIds exist for this tenant before mutating.
    const existing = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(inArray(orders.id, orderIds), eq(orders.tenantId, tenantId)));
    if (existing.length !== orderIds.length) {
      throw new NotFoundError('One or more orders not found for this tenant');
    }

    // Get current max stop sequence on the route
    const [maxSeq] = await tx.select({ max: sql<number>`coalesce(max(${orders.stopSequence}), 0)` })
      .from(orders).where(and(eq(orders.routeId, routeId), eq(orders.tenantId, tenantId)));
    const baseSeq = Number(maxSeq?.max ?? 0);

    await tx.update(orders).set({
      routeId,
      stopSequence: stopSequenceOf(orderIds, baseSeq),
      status: 'assigned' as any,
      updatedAt: new Date(),
    }).where(and(inArray(orders.id, orderIds), eq(orders.tenantId, tenantId)));

    // Update route total stops
    const [countResult] = await tx.select({ count: sql<number>`count(*)` })
      .from(orders).where(and(eq(orders.routeId, routeId), eq(orders.tenantId, tenantId)));
    await tx.update(routes).set({ totalStops: Number(countResult.count), updatedAt: new Date() })
      .where(and(eq(routes.id, routeId), eq(routes.tenantId, tenantId)));
  });

  await logActivity({ tenantId, action: 'batch_assigned', entityType: 'order', metadata: { count: orderIds.length, routeId } });
  return { assigned: orderIds.length };
}
