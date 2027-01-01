import { eq } from 'drizzle-orm';
import type { UpdateOrgSettingsInput } from '@homer-io/shared';
import { db } from '../../lib/db/index.js';
import { tenants } from '../../lib/db/schema/tenants.js';
import { orgSettings } from '../../lib/db/schema/settings.js';
import { logActivity } from '../../lib/activity.js';

export async function getOrgSettings(tenantId: string) {
  const [existing] = await db
    .select()
    .from(orgSettings)
    .where(eq(orgSettings.tenantId, tenantId))
    .limit(1);

  // Fetch industry + features from tenants table
  const [tenant] = await db
    .select({ name: tenants.name, industry: tenants.industry, tenantSettings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  const tenantSettingsObj = (tenant?.tenantSettings ?? {}) as Record<string, unknown>;
  const enabledFeatures = Array.isArray(tenantSettingsObj.enabledFeatures) ? tenantSettingsObj.enabledFeatures as string[] : [];

  // Two tabs opening the settings for the first time both insert; the update that changes nothing gives each the row.
  const settings = existing ?? (await db
    .insert(orgSettings)
    .values({ tenantId })
    .onConflictDoUpdate({ target: orgSettings.tenantId, set: { tenantId } })
    .returning()
  )[0];

  // Until the shop names itself, it is called what it was called when it signed up.
  const branding = { companyName: tenant?.name, ...(settings.branding as object | null) };
  return { ...settings, branding, industry: tenant?.industry ?? null, enabledFeatures };
}

export async function updateOrgSettings(
  tenantId: string,
  input: UpdateOrgSettingsInput,
  userId?: string,
) {
  // Extract industry + enabledFeatures — they live on tenants table, not org_settings
  const { industry, enabledFeatures, ...settingsInput } = input;

  if (industry) {
    await db.update(tenants).set({ industry, updatedAt: new Date() })
      .where(eq(tenants.id, tenantId));
  }

  if (enabledFeatures) {
    const [row] = await db.select({ settings: tenants.settings })
      .from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    const existing = (row?.settings ?? {}) as Record<string, unknown>;
    await db.update(tenants).set({
      settings: { ...existing, enabledFeatures },
      updatedAt: new Date(),
    }).where(eq(tenants.id, tenantId));
  }

  // Upsert: try update first, insert if not exists
  const [existing] = await db
    .select({ id: orgSettings.id })
    .from(orgSettings)
    .where(eq(orgSettings.tenantId, tenantId))
    .limit(1);

  let result;

  if (existing) {
    const [updated] = await db
      .update(orgSettings)
      .set({
        ...settingsInput,
        updatedAt: new Date(),
      })
      .where(eq(orgSettings.tenantId, tenantId))
      .returning();
    result = updated;
  } else {
    const [created] = await db
      .insert(orgSettings)
      .values({
        tenantId,
        ...settingsInput,
      })
      .returning();
    result = created;
  }

  await logActivity({
    tenantId,
    userId,
    action: 'update',
    entityType: 'org_settings',
    entityId: result.id,
    metadata: input as Record<string, unknown>,
  });

  // Re-fetch industry to include in response
  const [tenant] = await db
    .select({ industry: tenants.industry })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  return { ...result, industry: tenant?.industry ?? null };
}
