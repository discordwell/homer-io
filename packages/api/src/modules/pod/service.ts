import { createHash } from 'crypto';
import { eq, and, lte } from 'drizzle-orm';
import { db } from '../../lib/db/index.js';
import { proofOfDelivery } from '../../lib/db/schema/proof-of-delivery.js';
import { orders } from '../../lib/db/schema/orders.js';
import { fileLink, uploadFile } from '../../lib/storage/files.js';
import { findDriverByUserId } from '../tracking/service.js';
import { NotFoundError } from '../../lib/errors.js';
import { tapTime } from '../../lib/tap-time.js';
import type { CreatePodInput } from '@homer-io/shared';
import { logActivity } from '../../lib/activity.js';

const POD_BUCKET = 'homer-pod';

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic',
};

/**
 * Store photos and signatures and return their paths. A file is named after
 * its content, so a phone that sends the same picture twice stores it once.
 */
export async function uploadPodFiles(
  tenantId: string,
  orderId: string,
  files: Array<{ data: string; filename: string; contentType: string }>,
): Promise<string[]> {
  return Promise.all(files.map((file) => {
    const data = Buffer.from(file.data, 'base64');
    const name = createHash('sha256').update(data).digest('hex').slice(0, 32) + EXTENSIONS[file.contentType];
    return uploadFile(`${tenantId}/${orderId}/${name}`, data, file.contentType, POD_BUCKET);
  }));
}

/**
 * Create the Proof of Delivery of an order. There is one per order. A phone
 * that lost the answer sends the same again, which changes nothing; a second
 * attempt on another day takes the place of the first.
 */
export async function createPod(
  tenantId: string,
  userId: string,
  orderId: string,
  input: CreatePodInput,
) {
  const driverId = await findDriverByUserId(tenantId, userId);
  if (!driverId) throw new NotFoundError('No driver profile linked to this user');

  // Verify order belongs to tenant
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.tenantId, tenantId)))
    .limit(1);

  if (!order) throw new NotFoundError('Order not found');

  const proof = {
    tenantId,
    orderId,
    routeId: order.routeId,
    driverId,
    signatureUrl: input.signatureUrl ?? null,
    photoUrls: input.photoUrls ?? [],
    notes: input.notes ?? null,
    recipientNameSigned: input.recipientNameSigned ?? null,
    locationLat: input.locationLat?.toString() ?? null,
    locationLng: input.locationLng?.toString() ?? null,
    // ID verification (cannabis compliance)
    idPhotoUrl: input.idPhotoUrl ?? null,
    idNumber: input.idNumber ? input.idNumber.slice(-4) : null,
    idDob: input.idDob ?? null,
    idExpirationDate: input.idExpirationDate ?? null,
    idNameOnId: input.idNameOnId ?? null,
    idVerifiedAt: input.idVerifiedAt ? new Date(input.idVerifiedAt) : null,
    ageVerified: input.ageVerified ?? false,
    capturedAt: tapTime(input.capturedAt),
  };
  const [pod] = await db
    .insert(proofOfDelivery)
    .values(proof)
    .onConflictDoUpdate({
      target: proofOfDelivery.orderId,
      set: proof,
      setWhere: lte(proofOfDelivery.capturedAt, proof.capturedAt),
    })
    .returning();

  if (!pod) return findPod(tenantId, orderId);

  logActivity({ tenantId, action: 'pod_created', entityType: 'pod', entityId: pod.id, metadata: { orderId } });
  return pod;
}

/**
 * The Proof of Delivery of an order, with links under which its pictures open.
 */
export async function getPod(tenantId: string, orderId: string) {
  const pod = await findPod(tenantId, orderId);
  return {
    ...pod,
    signatureUrl: pod.signatureUrl && podLink(tenantId, pod.signatureUrl),
    photoUrls: (pod.photoUrls as string[]).map((path) => podLink(tenantId, path)),
  };
}

/** An address that opens a stored photo or signature. Paths of other tenants stay closed. */
export function podLink(tenantId: string, path: string, days?: number): string {
  return path.startsWith(`/${POD_BUCKET}/${tenantId}/`) ? fileLink(path, days) : path;
}

async function findPod(tenantId: string, orderId: string) {
  const [pod] = await db
    .select()
    .from(proofOfDelivery)
    .where(
      and(
        eq(proofOfDelivery.orderId, orderId),
        eq(proofOfDelivery.tenantId, tenantId),
      ),
    )
    .limit(1);

  if (!pod) throw new NotFoundError('Proof of delivery not found');
  return pod;
}
