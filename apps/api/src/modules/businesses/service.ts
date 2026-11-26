import { and, asc, eq, isNull, sql } from "drizzle-orm";
import {
  businessModuleConfig,
  businesses,
  clients,
  type TavelleDb,
} from "@tavelle/db";
import {
  BUSINESS_KIND_PRESETS,
  isAvailableModule,
  type BusinessesCreateInput,
  type BusinessesUpdateInput,
} from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";
import { slugify } from "../../lib/slug.js";

export async function listBusinessesForOrg(db: TavelleDb, orgId: string) {
  return db
    .select()
    .from(businesses)
    .where(and(eq(businesses.orgId, orgId), eq(businesses.status, "active")))
    .orderBy(asc(businesses.name))
    .all();
}

export async function getBusinessInOrg(
  db: TavelleDb,
  orgId: string,
  businessId: string,
) {
  return db
    .select()
    .from(businesses)
    .where(
      and(
        eq(businesses.id, businessId),
        eq(businesses.orgId, orgId),
        eq(businesses.status, "active"),
      ),
    )
    .get();
}

export async function listModuleConfigForBusiness(
  db: TavelleDb,
  orgId: string,
  businessId: string,
) {
  return db
    .select()
    .from(businessModuleConfig)
    .where(
      and(
        eq(businessModuleConfig.orgId, orgId),
        eq(businessModuleConfig.businessId, businessId),
      ),
    )
    .all();
}

export async function ensureBusiness(
  db: TavelleDb,
  orgId: string,
  input: { name: string; slug: string; kind?: string },
) {
  const existing = await db
    .select()
    .from(businesses)
    .where(
      and(eq(businesses.orgId, orgId), eq(businesses.slug, input.slug)),
    )
    .get();
  if (existing) return existing;

  const id = newId();
  const now = new Date();
  await db.insert(businesses).values({
    id,
    orgId,
    name: input.name,
    slug: input.slug,
    status: "active",
    kind: input.kind ?? "custom",
    createdAt: now,
    updatedAt: now,
  });
  return {
    id,
    orgId,
    name: input.name,
    slug: input.slug,
    status: "active" as const,
    kind: input.kind ?? "custom",
    createdAt: now,
    updatedAt: now,
  };
}

export async function ensureModuleEnabled(
  db: TavelleDb,
  orgId: string,
  businessId: string,
  moduleKey: string,
) {
  const existing = await db
    .select()
    .from(businessModuleConfig)
    .where(
      and(
        eq(businessModuleConfig.businessId, businessId),
        eq(businessModuleConfig.moduleKey, moduleKey),
      ),
    )
    .get();
  if (existing) {
    if (!existing.enabled) {
      await db
        .update(businessModuleConfig)
        .set({ enabled: true, updatedAt: new Date() })
        .where(eq(businessModuleConfig.id, existing.id));
    }
    return existing.id;
  }

  const id = newId();
  const now = new Date();
  await db.insert(businessModuleConfig).values({
    id,
    orgId,
    businessId,
    moduleKey,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

/** Every business in the org, archived included (organisation management). */
export async function listAllBusinessesForOrg(db: TavelleDb, orgId: string) {
  return db
    .select()
    .from(businesses)
    .where(eq(businesses.orgId, orgId))
    .orderBy(asc(businesses.name))
    .all();
}

/** Lookup regardless of status — needed to restore an archived business. */
export async function getBusinessInOrgAnyStatus(
  db: TavelleDb,
  orgId: string,
  businessId: string,
) {
  return db
    .select()
    .from(businesses)
    .where(and(eq(businesses.id, businessId), eq(businesses.orgId, orgId)))
    .get();
}

/** businessId → enabled module keys, for every business in the org. */
export async function enabledModulesByBusiness(db: TavelleDb, orgId: string) {
  const rows = await db
    .select({
      businessId: businessModuleConfig.businessId,
      moduleKey: businessModuleConfig.moduleKey,
    })
    .from(businessModuleConfig)
    .where(
      and(
        eq(businessModuleConfig.orgId, orgId),
        eq(businessModuleConfig.enabled, true),
      ),
    )
    .all();
  const map = new Map<string, string[]>();
  for (const r of rows) {
    const list = map.get(r.businessId) ?? [];
    list.push(r.moduleKey);
    map.set(r.businessId, list);
  }
  return map;
}

/** businessId → number of non-deleted customers. */
export async function customerCountsByBusiness(db: TavelleDb, orgId: string) {
  const rows = await db
    .select({
      businessId: clients.businessId,
      count: sql<number>`count(*)`,
    })
    .from(clients)
    .where(and(eq(clients.orgId, orgId), isNull(clients.deletedAt)))
    .groupBy(clients.businessId)
    .all();
  return new Map(rows.map((r) => [r.businessId, Number(r.count)]));
}

/** Pick a slug that is free within the org: name, name-2, name-3… */
export function nextFreeSlug(name: string, taken: ReadonlySet<string>): string {
  const base = slugify(name) || "business";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base.slice(0, 60)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Requested modules, limited to ones that exist today. Falls back to the kind preset. */
export function resolveInitialModules(input: BusinessesCreateInput): string[] {
  const requested = input.modules ?? BUSINESS_KIND_PRESETS[input.kind];
  return [...new Set(requested)].filter(isAvailableModule);
}

export async function setModuleEnabled(
  db: TavelleDb,
  orgId: string,
  businessId: string,
  moduleKey: string,
  enabled: boolean,
) {
  const existing = await db
    .select()
    .from(businessModuleConfig)
    .where(
      and(
        eq(businessModuleConfig.businessId, businessId),
        eq(businessModuleConfig.moduleKey, moduleKey),
      ),
    )
    .get();
  if (existing) {
    if (existing.enabled !== enabled) {
      await db
        .update(businessModuleConfig)
        .set({ enabled, updatedAt: new Date() })
        .where(eq(businessModuleConfig.id, existing.id));
    }
    return;
  }
  // Disabling keeps the row so the choice is explicit; records are never deleted.
  const now = new Date();
  await db.insert(businessModuleConfig).values({
    id: newId(),
    orgId,
    businessId,
    moduleKey,
    enabled,
    createdAt: now,
    updatedAt: now,
  });
}

export async function createBusiness(
  db: TavelleDb,
  orgId: string,
  input: BusinessesCreateInput,
) {
  const all = await listAllBusinessesForOrg(db, orgId);
  const slug = nextFreeSlug(input.name, new Set(all.map((b) => b.slug)));
  const row = await ensureBusiness(db, orgId, {
    name: input.name,
    slug,
    kind: input.kind,
  });
  const modules = resolveInitialModules(input);
  for (const key of modules) {
    await setModuleEnabled(db, orgId, row.id, key, true);
  }
  return { ...row, modules };
}

export async function updateBusiness(
  db: TavelleDb,
  orgId: string,
  businessId: string,
  input: BusinessesUpdateInput,
) {
  const existing = await getBusinessInOrgAnyStatus(db, orgId, businessId);
  if (!existing) return { error: "not_found" as const };

  if (input.status === "archived" && existing.status === "active") {
    const active = await listBusinessesForOrg(db, orgId);
    if (active.length <= 1) return { error: "last_active_business" as const };
  }

  const patch = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    updatedAt: new Date(),
  };
  await db.update(businesses).set(patch).where(eq(businesses.id, existing.id));
  return { business: { ...existing, ...patch } };
}
