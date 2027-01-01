import { eq, and, desc, inArray, sql } from 'drizzle-orm';
import { Queue } from 'bullmq';
import type { CreateNotificationTemplateInput, UpdateNotificationTemplateInput } from '@homer-io/shared';
import { db } from '../../lib/db/index.js';
import { notificationTemplates } from '../../lib/db/schema/notification-templates.js';
import { customerNotificationsLog } from '../../lib/db/schema/customer-notifications-log.js';
import { orders } from '../../lib/db/schema/orders.js';
import { NotFoundError } from '../../lib/errors.js';
import { config } from '../../config.js';
import { logActivity } from '../../lib/activity.js';
import { logger } from '../../lib/logger.js';
import { checkIsDemo } from '../../plugins/auth.js';
import { recordMeteredUsage } from '../billing/service.js';
import { getToday } from '../dashboard/today.js';

const customerNotificationQueue = new Queue('customer-notifications', {
  connection: { url: config.redis.url },
});

const trackingUrl = (orderId: string) => `${config.app.frontendUrl}/track/${orderId}`;

export async function listTemplates(tenantId: string) {
  return db
    .select()
    .from(notificationTemplates)
    .where(eq(notificationTemplates.tenantId, tenantId))
    .orderBy(desc(notificationTemplates.createdAt));
}

export async function createTemplate(tenantId: string, input: CreateNotificationTemplateInput) {
  const [template] = await db
    .insert(notificationTemplates)
    .values({
      tenantId,
      trigger: input.trigger,
      channel: input.channel,
      subject: input.subject ?? null,
      bodyTemplate: input.bodyTemplate,
      isActive: input.isActive ?? true,
      // Must be persisted — drives who gets notified (recipient/sender/both) in
      // enqueueCustomerNotification. Omitting it forces the column default
      // ('recipient') and silently breaks sender/both templates (e.g. florist
      // gift senders never hear their delivery landed).
      recipientType: input.recipientType ?? 'recipient',
    })
    .returning();

  logActivity({ tenantId, action: 'notification_template_created', entityType: 'notification_template', entityId: template.id });

  return template;
}

export async function updateTemplate(
  tenantId: string,
  id: string,
  input: UpdateNotificationTemplateInput,
) {
  const [template] = await db
    .update(notificationTemplates)
    .set({
      ...input,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(notificationTemplates.id, id),
        eq(notificationTemplates.tenantId, tenantId),
      ),
    )
    .returning();

  if (!template) {
    throw new NotFoundError('Template not found');
  }

  logActivity({ tenantId, action: 'notification_template_updated', entityType: 'notification_template', entityId: id });

  return template;
}

export async function deleteTemplate(tenantId: string, id: string) {
  const result = await db
    .delete(notificationTemplates)
    .where(
      and(
        eq(notificationTemplates.id, id),
        eq(notificationTemplates.tenantId, tenantId),
      ),
    )
    .returning({ id: notificationTemplates.id });

  if (result.length === 0) {
    throw new NotFoundError('Template not found');
  }

  logActivity({ tenantId, action: 'notification_template_deleted', entityType: 'notification_template', entityId: id });
}

export async function sendTestNotification(tenantId: string, templateId: string) {
  const [template] = await db
    .select()
    .from(notificationTemplates)
    .where(
      and(
        eq(notificationTemplates.id, templateId),
        eq(notificationTemplates.tenantId, tenantId),
      ),
    )
    .limit(1);

  if (!template) {
    throw new NotFoundError('Template not found');
  }

  // Sample data for variable substitution
  const sampleData = {
    recipientName: 'Jane Doe',
    driverName: 'John Smith',
    eta: '2:30 PM',
    trackingUrl: trackingUrl('demo-abc123'),
    orderRef: 'ORD-00042',
  };

  let body = template.bodyTemplate;
  for (const [key, value] of Object.entries(sampleData)) {
    body = body.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), value);
  }

  logger.info(
    { channel: template.channel, subject: template.subject ?? null, body },
    '[test-notification] Rendered test notification (no send — provider may not be configured)',
  );

  return { success: true, message: 'Test sent', renderedBody: body };
}

export async function listNotificationLog(
  tenantId: string,
  pagination: { page: number; limit: number },
) {
  const { page, limit } = pagination;
  const offset = (page - 1) * limit;

  const [items, countResult] = await Promise.all([
    db
      .select()
      .from(customerNotificationsLog)
      .where(eq(customerNotificationsLog.tenantId, tenantId))
      .orderBy(desc(customerNotificationsLog.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(customerNotificationsLog)
      .where(eq(customerNotificationsLog.tenantId, tenantId)),
  ]);

  const total = countResult[0]?.count ?? 0;

  return {
    data: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
}

export function etaWords(minutes: number | null): string {
  if (minutes === null) return 'soon';
  const whole = Math.max(1, Math.round(minutes));
  return whole === 1 ? '1 minute' : `${whole} minutes`;
}

export async function enqueueCustomerNotification(
  tenantId: string,
  orderId: string,
  trigger: string,
) {
  // Find active templates matching this trigger
  const templates = await db
    .select()
    .from(notificationTemplates)
    .where(
      and(
        eq(notificationTemplates.tenantId, tenantId),
        eq(notificationTemplates.trigger, trigger as any),
        eq(notificationTemplates.isActive, true),
      ),
    );

  if (templates.length === 0) {
    logger.debug({ tenantId, trigger }, '[customer-notification] No active templates');
    return;
  }

  // Get order details for variable substitution — enforce tenant isolation
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.tenantId, tenantId)))
    .limit(1);

  if (!order) {
    logger.error({ tenantId, orderId }, '[customer-notification] Order not found');
    return;
  }

  // Try to get real ETA (shared across all templates for this order)
  let etaText = 'soon';
  if (order.routeId) {
    try {
      const { calculateRouteETAs } = await import('../eta/service.js');
      const etas = await calculateRouteETAs(order.routeId, tenantId);
      const stopEta = etas.stops.find(s => s.orderId === orderId);
      if (stopEta) {
        etaText = etaWords(stopEta.etaMinutes);
      }
    } catch { /* fallback to 'soon' */ }
  }

  // Try to get delivery photo URL (for {{deliveryPhotoUrl}} variable)
  let deliveryPhotoUrl = '';
  if (trigger === 'delivered') {
    try {
      const { proofOfDelivery } = await import('../../lib/db/schema/proof-of-delivery.js');
      const [pod] = await db.select({ photoUrls: proofOfDelivery.photoUrls })
        .from(proofOfDelivery)
        .where(eq(proofOfDelivery.orderId, orderId))
        .limit(1);
      const [photo] = (pod?.photoUrls ?? []) as string[];
      if (photo) {
        const { podLink } = await import('../pod/service.js');
        deliveryPhotoUrl = new URL(podLink(tenantId, photo, 30), config.app.apiUrl).href;
      }
    } catch { /* no POD yet */ }
  }

  // Determine recipients and send for each template
  for (const template of templates) {
    // Determine who to send to based on recipientType
    const recipientType = (template as Record<string, unknown>).recipientType as string || 'recipient';
    const targets: Array<{ contact: string; name: string }> = [];

    if (recipientType === 'recipient' || recipientType === 'both') {
      const contact = template.channel === 'sms' ? (order.recipientPhone || '') : (order.recipientEmail || '');
      if (contact) targets.push({ contact, name: order.recipientName || 'Customer' });
    }
    if (recipientType === 'sender' || recipientType === 'both') {
      const contact = template.channel === 'sms' ? (order.senderPhone || '') : (order.senderEmail || '');
      if (contact) targets.push({ contact, name: order.senderName || 'Sender' });
    }

    if (targets.length === 0) {
      logger.debug(
        { channel: template.channel, recipientType, orderId, templateId: template.id },
        '[customer-notification] No target contact, skipping template',
      );
      continue;
    }

    for (const target of targets) {
    const recipient = target.contact;

    // Render template variables
    const vars: Record<string, string> = {
      recipientName: order.recipientName || 'Customer',
      senderName: order.senderName || '',
      driverName: 'Your Driver',
      eta: etaText,
      trackingUrl: trackingUrl(orderId),
      orderRef: order.externalId || orderId.slice(0, 8),
      giftMessage: order.giftMessage || '',
      deliveryPhotoUrl,
    };

    let body = template.bodyTemplate;
    let subject = template.subject || '';
    for (const [key, value] of Object.entries(vars)) {
      body = body.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), value);
      subject = subject.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), value);
    }

    await queueMessage(tenantId, orderId, { trigger, channel: template.channel, to: recipient, subject, body });
    } // end for target of targets
  } // end for template of templates
}

interface Message { trigger: string; channel: 'sms' | 'email'; to: string; subject?: string; body: string }

/** Logs one message and gives it to the worker to send. False when the month's messages are used up. */
async function queueMessage(tenantId: string, orderId: string, { trigger, channel, to, subject, body }: Message): Promise<boolean> {
  try {
    const feature = channel === 'sms' ? 'smsSent' as const : 'emailsSent' as const;
    // The worker sends nothing for a demo workspace, so nothing is counted either.
    const { allowed } = await checkIsDemo(tenantId) ? { allowed: true } : await recordMeteredUsage(tenantId, feature);
    if (!allowed) {
      logger.info({ tenantId, feature }, '[customer-notification] Quota exceeded, skipping');
      return false;
    }
  } catch (err) {
    logger.error({ err, tenantId }, '[customer-notification] Metering failed, sending anyway');
  }

  const [entry] = await db.insert(customerNotificationsLog)
    .values({ tenantId, orderId, channel, trigger, recipient: to, subject: subject || null, body, status: 'queued' }).returning();
  await customerNotificationQueue.add(`customer-${trigger}`, { tenantId, orderId, trigger, logId: entry.id }, { attempts: 3, backoff: { type: 'exponential', delay: 5000 } });
  return true;
}

/** Who waits for a driver, with what each of them would read. */
export interface LateNews {
  driver: string;
  messages: (Message & { orderId: string; customer: string })[];
  /** They left neither a phone number nor an e-mail address. */
  cannotReach: string[];
}

/** A word to everybody a driver still has to visit: it gets later, and when it comes. */
export async function lateNews(tenantId: string, driverId: string): Promise<LateNews> {
  const today = await getToday(tenantId);
  const van = today.vans.find((v) => v.id === driverId);
  if (!van) throw new NotFoundError('Driver not found');
  const waiting = (van.round?.stops ?? []).filter((s) => s.state === 'open' || s.state === 'next');
  const contacts = waiting.length
    ? await db.select({ id: orders.id, phone: orders.recipientPhone, email: orders.recipientEmail }).from(orders).where(inArray(orders.id, waiting.map((s) => s.id)))
    : [];
  const about = (iso: string) => {
    const five = 5 * 60_000;
    return new Date(Math.ceil(Date.parse(iso) / five) * five).toLocaleTimeString('en-US', { timeZone: today.shop.timezone, hour: 'numeric', minute: '2-digit' });
  };
  const news: LateNews = { driver: van.name, messages: [], cannotReach: [] };
  for (const stop of waiting) {
    const { phone, email } = contacts.find((c) => c.id === stop.id)!;
    if (!phone && !email) { news.cannotReach.push(stop.name); continue; }
    const when = stop.arrives ? `, at about ${about(stop.arrives)}` : '';
    news.messages.push({
      orderId: stop.id, customer: stop.name, trigger: 'running_late',
      channel: phone ? 'sms' : 'email', to: (phone ?? email)!, subject: 'Your delivery comes a little later',
      body: `${today.shop.name}: your delivery comes a little later${when}. See where it is: ${trackingUrl(stop.id)}`,
    });
  }
  return news;
}

export async function sendLateNews(tenantId: string, driverId: string): Promise<LateNews & { sent: string[] }> {
  const news = await lateNews(tenantId, driverId);
  const sent: string[] = [];
  for (const message of news.messages) if (await queueMessage(tenantId, message.orderId, message)) sent.push(message.customer);
  return { ...news, sent };
}
